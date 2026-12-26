/**
 * Pixel-art VFX engine: pooled sprite particles, ground decals, a night light map, weather and
 * signature effect sequences (anticipation -> impact -> aftermath), with view culling, caps and
 * adaptive quality.
 *
 * Pixel-art rules: the world uses 16-unit tiles with 32px art drawn at scale 0.5, so the crisp grid is
 * 0.5 world units and one sprite pixel is 0.5 units. Particles are pre-rendered pixel sprites
 * (js/vfx/pixelSprites.js: flame tongues, smoke puffs that grow and dither-fade, fireballs, debris that
 * tumbles, bounces and settles, droplets, splash crowns, leaves, glyph sparkles, soul wisps) drawn on
 * that grid; plain squares remain for embers and generic bursts.
 *
 * Purely cosmetic: everything here uses Math.random (never the simulation RNG, see js/simContext.js)
 * and only reads world / AI state. The only callbacks into game code (meteor onImpact, UFO onBeam)
 * fire whether or not the effect is on screen, and still fire when a cap drops the effect.
 *
 * Frame contract (engine / renderer):
 *   setView(l, t, r, b, viewW, viewH)            world-px view bounds + screen size, before the sim ticks
 *   update(dt) / updateAmbient(dt, world, ai, nightFactor, elapsed)
 *   renderGround(ctx)                            world transform, after terrain + roads: decals, fire beds
 *   collectFlames(pass, kind) / drawFlame(…)     fire flames as y-sorted items of the renderer's world pass
 *   render(ctx, nightFactor, true)               world transform, after entities: particles, weather
 *   resetWorld()                                 new / cleared / loaded world: drop every world-bound effect
 *   renderClouds(ctx)                            world transform: drifting cloud shadows, rain-cell clouds
 *   renderLight(ctx, nightFactor)                world transform: mist + light map (multiply); true if drawn
 *   renderGlow(ctx, nightFactor)                 world transform, after the light: additive light
 *   renderOverlay(ctx)                           world transform, last: popup texts (stay readable at night)
 *   renderScreen(ctx, w, h)                      screen space: colour grade, night vignette, flash overlay
 * render(ctx) alone still draws everything except the light map (glow and texts included) for older callers.
 */

import {
    PX, buildVfxAtlas, PUFF_TONE_IDS, PUFF_SIZES, PUFF_FADES, GLYPH_TINT_IDS, GLYPH_TINTS, hexRgb, makeCanvas, imgToCanvas, paintLight,
} from './vfx/pixelSprites.js';
import { getFootprint } from './building.js';
import { DecalLayer } from './vfx/decals.js';
import { LightMap } from './vfx/lightMap.js';
import { Weather } from './vfx/weather.js';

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
const MAX_UFOS = 16;
const UFO_BEAM_EVERY = 1.65; // s between tractor-beam shots
/** Effect sequences (smoke columns, nova cloud, fireworks, quake dust, light columns...). */
export const MAX_FX = 24;
export const MAX_DECALS = 140;
export const MAX_LIGHTS = 200;

/** Screenshake: offset = SHAKE_MAX_OFFSET × trauma². addShake(18) starts at the full offset. */
const SHAKE_MAX_OFFSET = 18;
const SCREEN_FLASH_MAX = 0.45; // peak full-screen flash alpha (photosensitivity)
const SCREEN_FLASH_GAP = 0.55; // s between large brightness pulses: at most 2 in any one second
const BIG_FLASH_RADIUS = 60; // world px: lights this large are paced like screen flashes
const BIG_FLASH_AREA = 0.08; // share of the screen: so are lights covering this much of it (small windows, phones)
const BIG_FLASH_SCREEN_PX = 120; // screen px: so are lights this large on screen (zoomed in, small lights fill it)
const PULSE_BOOK_MAX = 2; // s: a deferrable light pulse waits at most this long for a free slot
/** Trauma lost per second (linear, so decay is frame-rate independent). */
const TRAUMA_DECAY = 1.15;
/** Value-noise samples per second (smooth wobble, not per-frame white noise). */
const SHAKE_FREQ = 15;

/** Ambient emitters (fire, lava, chimneys, damaged buildings): particles per frame at quality 1. */
const AMBIENT_MAX_PER_FRAME = 8;
const AMBIENT_SCAN = 48;
/** Life feedback (work chips, wakes, giant footprints, miasma, completion sparkles): per frame at quality 1. */
export const LIFE_MAX_PER_FRAME = 4;
const MAX_HOUSES = 24;
const MAX_BLD_LIGHTS = 96;
const MAX_DAMAGED = 24;
const DSTR = 5; // damaged-building record: x, y (roof), hp ratio, width, y-sort depth of the building
const HOUSE_REFRESH = 0.5;
const HOUSE_SCAN_CAP = 4000;
/** BuildingType.HOUSE (js/building.js); compared as a string to keep this module import-free. */
const HOUSE_TYPE = 'house';
/** Building types that glow at night: [radius world px, r, g, b, intensity, flicker]. */
const BUILDING_LIGHTS = {
    campfire: [58, 255, 150, 60, 1.05, 1],
    smithy: [36, 255, 140, 60, 0.85, 1],
    foundry: [44, 255, 130, 50, 0.9, 1],
    kiln: [32, 255, 140, 60, 0.8, 1],
    bakery: [30, 255, 170, 90, 0.7, 1],
    beacon: [70, 255, 200, 120, 1.1, 1],
    power_plant: [48, 160, 230, 255, 0.85, 0],
    solar_spire: [52, 255, 240, 190, 0.9, 0],
    quantum_core: [52, 140, 255, 240, 0.95, 0],
    shield_dome: [60, 120, 220, 255, 0.8, 0],
    portal: [54, 190, 140, 255, 0.95, 0],
    wonder: [64, 255, 225, 150, 0.9, 0],
};
const WINDOW_LIGHT = [255, 196, 120];
/** Light-map ambient at full night (moonlit blue) and the warm dusk / dawn cap (r, g, b in 0..1). */
const NIGHT_AMBIENT = [0.27, 0.35, 0.58];
const DUSK_AMBIENT = [1.0, 0.78, 0.6];
const NO_WINDOWS = new Set(['wall', 'bridge', 'corral', 'well', 'totem', 'stone_cistern', 'prism_wall', 'herb_garden', 'storage_pit', 'farm']);

/** Unit circle table for pixel rings. */
const RING_N = 128;
const RING_COS = new Float32Array(RING_N);
const RING_SIN = new Float32Array(RING_N);
for (let i = 0; i < RING_N; i++) {
    RING_COS[i] = Math.cos((i / RING_N) * Math.PI * 2);
    RING_SIN[i] = Math.sin((i / RING_N) * Math.PI * 2);
}

const FIRE_COLORS = ['#ffd166', '#ff9f1c', '#ff6b00', '#e63946'];
const EMBER_COLORS = ['#ffb703', '#ff7b00', '#ffd166'];
const CONFETTI = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff8fab', '#ffffff'];

// particle animation modes
const A_SQUARE = -1;
const A_LIFE = 0; // frames run once over the life
const A_LOOP = 1; // frames loop at fps
const A_PUFF = 2; // smoke puff: size grows s0 -> s1, dither-fades in the second half
const A_FIXED = 3; // one frame for the whole life
const A_TUMBLE = 4; // loops while moving, freezes when settled
// particle flags
const F_GLOW = 1; // additive halo in the glow pass
const F_STREAK = 2; // motion streak behind it
const F_SPLAT = 4; // leaves a splat decal where it lands
const F_LIGHT = 8; // lights the light map
const F_SETTLE = 16; // lies on the ground after landing (debris)
const F_FADE = 32; // alpha fade over the last part of its life (sprites)
const F_SPLASH = 64; // splash crown where it lands

// effect sequence types
const FX_SMOKE = 1; // rising smoke column (meteor crater, ruins, big fires)
const FX_LIGHT = 2; // fading light (crater glow, nova afterglow)
const FX_NOVA = 3; // mushroom cloud: stem then spreading cap
const FX_QUAKE = 4; // dust bursting along cracks
const FX_FIREWORKS = 5; // era ascension rockets
const FX_COLUMN = 6; // rising glyph column (heal, blessing, coronation)
const FX_BANNER = 7; // war declared: red pulses
const FX_TREMOR = 8; // meteor anticipation: pebbles and dust at the target
const FX_MIASMA = 9; // plague cloud drifting low

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Splat decal family (SPLAT_KINDS index) left by each droplet palette; water leaves none. */
const SPLAT_KINDS = ['blood', 'ichor', 'ember', 'mana', 'bone', 'acid', 'soot'];
const SPLAT_OF_DROP = { blood: 0, ichor: 1, magma: 2, mana: 3, bone: 4, green: 5, acid: 5, water: -1 };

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

function parseHex(color) {
    if (typeof color !== 'string' || color[0] !== '#') return null;
    let h = color.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length < 6) return null;
    const n = parseInt(h.slice(0, 6), 16);
    if (Number.isNaN(n)) return null;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Nearest glyph tint (pixelSprites GLYPH_TINTS) for an arbitrary hex colour. */
function nearestTint(color) {
    const c = parseHex(color);
    if (!c) return 'white';
    let best = 'white';
    let bd = Infinity;
    for (const id of GLYPH_TINT_IDS) {
        const t = hexRgb(GLYPH_TINTS[id][1]);
        const d = (t[0] - c[0]) ** 2 + (t[1] - c[1]) ** 2 + (t[2] - c[2]) ** 2;
        if (d < bd) {
            bd = d;
            best = id;
        }
    }
    return best;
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

/** Shared sprite atlas (built once per page). */
let ATLAS = null;
function atlas() {
    if (!ATLAS) ATLAS = buildVfxAtlas();
    return ATLAS;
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
                // sprite particles
                spr: -1, // atlas frame start, -1 = plain square
                nfr: 1,
                anim: A_SQUARE,
                fps: 10,
                ph: 0,
                drag: 0,
                fl: 0,
                s0: 0,
                s1: 0,
                tone: 0,
                splat: 0,
            };
        }
        this._cursor = 0;

        this.bolts = []; // Active lightning bolt visuals (branching, with afterglow)
        this.shockwaves = []; // Expanding pixel rings
        this.meteors = []; // Falling meteor projectiles with onImpact callback
        this.ufos = []; // Roaming flying UFO saucers with tractor beams (standalone VFX callers)
        this._simUfos = []; // Read-only view of simulation-owned UFOs synced from AISystem
        this.projectiles = []; // Turret/Watchtower stones, cannonballs, arrows & plasma bolts
        this.pillars = []; // Divine vertical light beams (ascension, coronation, phoenix, nova)
        this.texts = []; // Floating outlined damage/gold/era popups
        this.slashes = []; // Pixel melee slash arcs
        this.flashes = []; // Additive radial light flashes (explosions, lightning, nukes)

        /** Effect sequences: preallocated slots. */
        this.fx = new Array(MAX_FX);
        for (let i = 0; i < MAX_FX; i++) this.fx[i] = { active: false, type: 0, x: 0, y: 0, t: 0, dur: 1, a: 0, b: 0, c: 0, acc: 0, r: 0, g: 0, bl: 0 };
        this.fxCount = 0;

        this.decals = new DecalLayer(MAX_DECALS);
        this.lightMap = new LightMap(MAX_LIGHTS);
        /** Torch bearers in view this frame, [x, y, ...] in world px (set by the renderer). */
        this.torches = null;
        this.weather = new Weather();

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
        this._bldLights = new Float32Array(MAX_BLD_LIGHTS * 6); // x, y, radius, light idx, intensity, flicker
        this._bldLightKinds = new Array(MAX_BLD_LIGHTS).fill(null);
        this._bldLightCount = 0;
        this._damaged = new Float32Array(MAX_DAMAGED * DSTR); // x, y (roof), hp ratio, width, sort depth
        this._damagedCount = 0;
        this._seenBuilt = new Map(); // building id -> 1 constructed / 0 under construction (completion sparkle)
        this._seenRuin = new Map(); // building id -> time it was first seen ruined (smoulder)
        this._bldPass = 0;
        this.ambientEmitted = 0;
        this.lifeEmitted = 0;
        this._lifeCursor = 0;
        this._vesselX = new Map(); // vessel id -> last seen tile position (wakes follow motion)
        this._vesselY = new Map();

        this._world = null;
        this._ai = null;
        this._elapsed = 0;
        this._lastSlash = { x: 0, y: 0, angle: 0, t: -1 };

        this._lightCache = new Map();
        this._projCursor = 0;
        this._ambient = [1, 1, 1];
        this._vignette = null;
        this._vignetteKey = '';
        this._gradeCss = '';
        this._gradeKey = -1;

        const A = atlas();
        this.atlas = A;
        this.weather.setAtlas(A);
        // frame-start lookups resolved once (no string keys in hot paths)
        const s = (name) => (A.seq[name] ? A.seq[name].start : -1);
        this._seq = {
            flameL: s('flameL'), flameM: s('flameM'), flameS: s('flameS'),
            fb16: s('fireball16'), fb24: s('fireball24'), fb32: s('fireball32'), fb48: s('fireball48'),
            splash: s('splash:water'), splashAcid: s('splash:acid'), splashBlood: s('splash:blood'), ripple: s('ripple'),
            wisp: s('wisp'), dove: s('dove'), rocket: s('rocket'), snow: s('snow'),
            scorch16: s('scorch16'), scorch24: s('scorch24'), scorch32: s('scorch32'), scorch48: s('scorch48'), scorch64: s('scorch64'),
            crater32: s('crater32'), crater48: s('crater48'), crater64: s('crater64'), crater96: s('crater96'),
            cracks: s('cracks'), claw: s('claw'),
            circleGold: s('circle:gold'), circleCyan: s('circle:cyan'), circleRed: s('circle:red'),
        };
        this._chunk = {};
        this._chip = {};
        for (const m of ['rock', 'wood', 'brick', 'dirt', 'ice', 'bone', 'gold', 'crystal', 'leaf', 'grain', 'metal', 'sand']) {
            this._chunk[m] = s(`chunk:${m}`);
            this._chip[m] = s(`chip:${m}`);
        }
        this._drop = {};
        this._droplet = {};
        for (const d of ['water', 'blood', 'acid', 'ichor', 'magma', 'bone', 'mana', 'green']) {
            this._drop[d] = s(`drop:${d}`);
            this._droplet[d] = s(`droplet:${d}`);
        }
        this._leaf = {};
        for (const l of ['amber', 'red', 'gold', 'green', 'petal', 'white']) this._leaf[l] = s(`leaf:${l}`);
        this._splat = {};
        for (const t of ['blood', 'ichor', 'ember', 'mana', 'bone', 'acid', 'soot']) this._splat[t] = s(`splat:${t}`);
        this._glyph = {};
        for (const t of GLYPH_TINT_IDS) {
            this._glyph[t] = {
                star: s(`glyph:star:${t}`), spark: s(`glyph:spark:${t}`), heart: s(`glyph:heart:${t}`),
                cross: s(`glyph:cross:${t}`), rune: s(`glyph:rune:${t}`), note: s(`glyph:note:${t}`),
            };
        }
        // puff frame table: [tone][size][fade]
        this._puffTone = {};
        PUFF_TONE_IDS.forEach((t, i) => { this._puffTone[t] = i; });
        const NS = PUFF_SIZES.length;
        this._puff = new Int16Array(PUFF_TONE_IDS.length * NS * PUFF_FADES).fill(-1);
        for (let ti = 0; ti < PUFF_TONE_IDS.length; ti++) {
            for (let si = 0; si < NS; si++) {
                const st = s(`puff:${PUFF_TONE_IDS[ti]}:${si}`);
                for (let f = 0; f < PUFF_FADES; f++) this._puff[(ti * NS + si) * PUFF_FADES + f] = st < 0 ? -1 : st + f;
            }
        }
        this._puffColor = PUFF_TONE_IDS.map((t) => ({ charcoal: '#4f4a55', smoke: '#8c8890', steam: '#e8eff5', dust: '#c9ad84', miasma: '#8e5ea8', holy: '#ffe8a3', acid: '#a3dd6a', frost: '#e1edf8' })[t]);
        this._tintCache = new Map();
    }

    /** Backwards-compatible count of active particles. */
    get particles() {
        return { length: this.activeCount };
    }

    /** Alias of resetWorld (the name the engine used first). */
    reset() {
        this.resetWorld();
    }

    /** Mirrors simulation-owned UFOs (AISystem.ufos) for cosmetic rendering without driving sim state. */
    syncUfos(simUfos) {
        this._simUfos = Array.isArray(simUfos) ? simUfos : [];
    }

    // ------------------------------------------------------------------ view, quality, motion

    /**
     * Sets the visible world-pixel bounds used for spawn and render culling (call once per frame). The
     * optional screen size gives the zoom: flash pacing and the light-map margin work in screen px.
     */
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

    /**
     * Forgets everything tied to the current world, for a new, cleared or loaded world: live particles,
     * effect sequences, decals, lights, weather fronts and rain cells, bolts, meteors and UFOs (their
     * callbacks are dropped, not fired: the world they would hit is gone), building caches and the
     * seen-sets keyed by building / vessel ids (ids restart at 1), shake and flash.
     */
    resetWorld() {
        for (let i = 0; i < this.maxParticles; i++) this.pool[i].active = false;
        this.activeCount = 0;
        this._cursor = 0;
        this.bolts.length = 0;
        this.shockwaves.length = 0;
        this.meteors.length = 0;
        this.ufos.length = 0;
        this.projectiles.length = 0;
        this.pillars.length = 0;
        this.texts.length = 0;
        this.slashes.length = 0;
        this.flashes.length = 0;
        this._simUfos = [];
        for (let i = 0; i < MAX_FX; i++) this.fx[i].active = false;
        this.fxCount = 0;
        this.decals.clear();
        this.lightMap.count = 0;
        this.lightMap.dropped = 0;
        this.weather.reset();
        this._iters.burn = null;
        this._iters.lava = null;
        this._iterSets.burn = null;
        this._iterSets.lava = null;
        this._houseCount = 0;
        this._houseTimer = 0;
        this._bldLightCount = 0;
        this._damagedCount = 0;
        this._seenBuilt.clear();
        this._seenRuin.clear();
        this._vesselX.clear();
        this._vesselY.clear();
        this._lifeCursor = 0;
        this._projCursor = 0;
        this.ambientEmitted = 0;
        this.lifeEmitted = 0;
        this._lastSlash.t = -1;
        this.trauma = 0;
        this.shakeIntensity = 0;
        this.shakeX = 0;
        this.shakeY = 0;
        this.screenFlash.alpha = 0;
        this.screenFlash.decay = 0;
        this._flashBurstAt = -Infinity;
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

    /** Overrides prefers-reduced-motion (no shake, dimmed flashes, no flicker, half the weather). */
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

    /** Tile under a world point (read-only), or null. */
    _tileAt(wx, wy) {
        const w = this._world;
        if (!w || typeof w.getTile !== 'function') return null;
        const ts = w.tileSize || 16;
        return w.getTile(Math.floor(wx / ts), Math.floor(wy / ts));
    }

    _isWaterAt(wx, wy) {
        const t = this._tileAt(wx, wy);
        return !!t && (t.type === 'deep_water' || t.type === 'shallow_water' || (typeof t.isWater === 'function' && t.isWater()));
    }

    /** Debris material for the ground at a point. */
    _materialAt(wx, wy) {
        const t = this._tileAt(wx, wy);
        if (!t) return 'dirt';
        if (t.zoneOwner !== null && t.zoneOwner !== undefined && Math.random() < 0.5) return Math.random() < 0.5 ? 'brick' : 'wood';
        switch (t.type) {
            case 'mountain': return 'rock';
            case 'snow': return 'ice';
            case 'sand': return 'sand';
            case 'forest': return Math.random() < 0.5 ? 'wood' : 'leaf';
            case 'ash': return 'rock';
            default: return 'dirt';
        }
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
     * Photosensitivity guard: peak alpha is capped at SCREEN_FLASH_MAX and the flash shares the pulse pace
     * of every large light (_takePulse: one pulse per SCREEN_FLASH_GAP, under 3 a second, WCAG 2.3.1). Any
     * rise of the overlay counts as a new flash, so re-triggering a flash that is still fading cannot make
     * it pulse faster.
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
        if (!this._takePulse()) return;
        f.startedAt = this._shakeTime;
        f.color = color;
        f.alpha = a;
        f.decay = f.alpha / Math.max(0.05, life);
    }

    /**
     * Additive radial light (hex colour) at a world point; stronger at night (it also lights the night
     * light map). Large lights (radius >= 60, lightning, meteor, nuke) share the pulse pace (_takePulse):
     * lights asked in the same frame count as one flash, a later one waits SCREEN_FLASH_GAP. Small ones are
     * not paced and stay small in the light map too.
     */
    spawnFlash(wx, wy, radius = 48, color = '#ffd28a', life = 0.3) {
        if (!this.isVisible(wx, wy, radius + CULL_MARGIN)) return;
        const big = this._isBigLight(radius);
        if (big && !this._takePulse()) return;
        capPush(this.flashes, { x: wx, y: wy, radius, color, rgb: parseHex(color) || [255, 210, 140], life, maxLife: life, paced: big }, MAX_FLASHES);
    }

    /**
     * Pulse pace shared by everything that brightens a large area at once: the screen flash, big local
     * lights, the lightning light, light pulses (fireworks, blessings, banners, nova). A pulse may start
     * in the same frame as the last one (they read as one flash) or SCREEN_FLASH_GAP after it; returns
     * whether it may start now (and records it).
     */
    /** A light this large (world px) brightens enough of the screen to count as a flash. */
    _isBigLight(radius) {
        const sr = radius * this._viewZoom;
        if (radius >= BIG_FLASH_RADIUS || sr >= BIG_FLASH_SCREEN_PX) return true;
        return this._viewW > 0 && this._viewH > 0 && Math.PI * sr * sr >= BIG_FLASH_AREA * this._viewW * this._viewH;
    }

    _takePulse() {
        const since = this._shakeTime - this._flashBurstAt;
        if (since > -1e-9 && since < 1e-9) return true;
        if (since < SCREEN_FLASH_GAP) return false; // also while a booked slot lies ahead (since < 0)
        this._flashBurstAt = this._shakeTime;
        return true;
    }

    /**
     * Like _takePulse, for pulses that may wait: books the next free slot and returns the delay in seconds
     * (0 = now), or -1 when the queue is longer than PULSE_BOOK_MAX.
     */
    _bookPulse() {
        if (this._takePulse()) return 0;
        const at = Math.max(this._flashBurstAt, this._shakeTime - SCREEN_FLASH_GAP) + SCREEN_FLASH_GAP;
        const delay = at - this._shakeTime;
        if (delay > PULSE_BOOK_MAX) return -1;
        this._flashBurstAt = at;
        return delay;
    }

    /**
     * Fading light in the light map (FX_LIGHT slot). Large lights (_isBigLight) are pulses and
     * follow the pulse pace: dropped when the pace is full, or, with `defer`, started at the next free slot
     * (the slot's `b` holds the delay). Small lights flicker; big ones never do.
     */
    _lightPulse(x, y, dur, radius, r, g, b, defer = false) {
        let delay = 0;
        if (this._isBigLight(radius)) {
            if (defer) {
                delay = this._bookPulse();
                if (delay < 0) return null;
            } else if (!this._takePulse()) return null;
        }
        return this._fxStart(FX_LIGHT, x, y, dur + delay, radius, delay, r, g, b);
    }

    // ------------------------------------------------------------------ emitters

    /** Reuses a pooled particle slot in world pixel coordinates (plain square). Returns the particle. */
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
        p.spr = -1;
        p.nfr = 1;
        p.anim = A_SQUARE;
        p.drag = 0;
        p.fl = glow ? F_GLOW : 0;
        p.ph = 0;
        p.splat = -1;
        return p;
    }

    /** Pooled sprite particle: frames start..start+nfr-1 of the atlas. `color` is its square fallback / light tint. */
    _spr(wx, wy, vx, vy, start, nfr, anim, life, color, gravity = 0, fl = 0, drag = 0) {
        const p = this.emit(wx, wy, vx, vy, 2, color, life, gravity, false, (fl & F_GLOW) !== 0);
        p.spr = start;
        p.nfr = nfr;
        p.anim = start < 0 ? A_SQUARE : anim;
        p.fl = fl;
        p.drag = drag;
        p.fps = 12;
        p.ph = Math.random() * nfr;
        p.size = 2;
        return p;
    }

    /** Smoke / dust puff that grows from size index s0 to s1 and dither-fades. */
    _puffP(wx, wy, vx, vy, tone, s0, s1, life, gravity = -6, drag = 0.8) {
        const ti = this._puffTone[tone] ?? 1;
        const p = this._spr(wx, wy, vx, vy, this._puff[(ti * PUFF_SIZES.length + s0) * PUFF_FADES], PUFF_FADES, A_PUFF, life, this._puffColor[ti], gravity, 0, drag);
        p.tone = ti;
        p.s0 = s0;
        p.s1 = s1;
        p.size = PUFF_SIZES[s0] * PX;
        return p;
    }

    _glyphStart(tint, shape) {
        const g = this._glyph[tint] || this._glyph.white;
        return g[shape] ?? -1;
    }

    /** Twinkling glyph sparkle (star, heart, cross, rune, note) in a tint id. */
    _glyphP(wx, wy, vx, vy, tint, shape, life, gravity = -10, drag = 0.6) {
        const nfr = shape === 'star' ? 6 : shape === 'spark' ? 4 : shape === 'rune' ? 3 : 2;
        const anim = shape === 'star' ? A_LIFE : shape === 'spark' ? A_LIFE : shape === 'rune' ? A_FIXED : A_LOOP;
        const p = this._spr(wx, wy, vx, vy, this._glyphStart(tint, shape), nfr, anim, life, GLYPH_TINTS[tint]?.[1] ?? '#ffffff', gravity, F_GLOW | F_FADE | F_LIGHT, drag);
        if (anim === A_FIXED) p.ph = (Math.random() * 3) | 0;
        p.fps = 6;
        return p;
    }

    /** Spawns an expanding pixel shockwave ring. */
    spawnRing(wx, wy, maxRadius = 36, color = '#ffd166', life = 0.55) {
        if (!this.isVisible(wx, wy, maxRadius + CULL_MARGIN)) return;
        capPush(this.shockwaves, { x: wx, y: wy, radius: 2, maxRadius, color, life, maxLife: life, dust: false }, MAX_SHOCKWAVES);
    }

    /** Spawns a vertical divine light pillar (coronation, era ascension, coup, phoenix rebirth). */
    spawnPillar(wx, wy, color = '#ffe8a3', width = 18, life = 1.1) {
        if (!this._rectVisible(wx - width - CULL_MARGIN, wy - 264 - CULL_MARGIN, wx + width + CULL_MARGIN, wy + CULL_MARGIN)) return;
        capPush(this.pillars, { x: wx, y: wy, color, rgb: parseHex(color) || [255, 232, 163], width, life, maxLife: life }, MAX_PILLARS);
        this.spawnFlash(wx, wy, width * 2.4 + 12, parseHex(color) ? color : '#ffe8a3', life * 0.6);
        // motes rising up the shaft
        const tint = nearestTint(color);
        const n = this._n(Math.min(10, 3 + width * 0.2));
        for (let i = 0; i < n; i++) {
            this._glyphP(wx + (Math.random() - 0.5) * width * 0.8, wy - Math.random() * 30, (Math.random() - 0.5) * 4, -40 - Math.random() * 50, tint, 'star', 0.7 + Math.random() * 0.6, 0, 0.2);
        }
    }

    /** Spawns a crisp pixel melee slash arc (thick, with a white core and a smear). */
    spawnSlash(wx, wy, angle = 0, color = '#fff3b0', size = 11, life = 0.16) {
        const ls = this._lastSlash;
        ls.x = wx;
        ls.y = wy;
        ls.angle = angle;
        ls.t = this._shakeTime;
        if (!this.isVisible(wx, wy)) return;
        capPush(this.slashes, { x: wx, y: wy, angle, color, size, life: life * 1.5, maxLife: life * 1.5 }, MAX_SLASHES);
    }

    /**
     * Hit impact: a star-shaped spark burst, directional spark streaks and a puff of dust. Uses the
     * direction of a slash spawned at the same spot this frame (melee), or `angle` when given.
     */
    spawnImpact(wx, wy, color = '#ffe066', angle) {
        if (!this.isVisible(wx, wy)) return;
        const ls = this._lastSlash;
        let dir = angle;
        if (dir === undefined && ls.t === this._shakeTime && Math.abs(ls.x - wx) < 1 && Math.abs(ls.y - wy) < 1) dir = ls.angle;
        const tint = nearestTint(color);
        const spark = this._spr(wx, wy, 0, 0, this._glyphStart(tint, 'spark'), 4, A_LIFE, 0.16, color, 0, F_GLOW | F_LIGHT);
        spark.ph = 0;
        const n = this._n(5);
        for (let i = 0; i < n; i++) {
            const a = dir === undefined ? Math.random() * Math.PI * 2 : dir + (Math.random() - 0.5) * 1.6;
            const s = 45 + Math.random() * 55;
            const p = this.emit(wx, wy, Math.cos(a) * s, Math.sin(a) * s - 10, 1, i % 2 ? color : '#ffffff', 0.14 + Math.random() * 0.1, 160, true, true);
            p.fl |= F_STREAK;
            p.drag = 3;
        }
        if (Math.random() < 0.6 * this.quality) {
            const a = dir === undefined ? -Math.PI / 2 : dir;
            this._puffP(wx + Math.cos(a) * 2, wy + 2, Math.cos(a) * 10, -6, 'dust', 0, 2, 0.45, -4, 2);
        }
    }

    /** Spawns a crisp floating pixel-outlined popup label (-24, +2g, T2!, LV UP!). */
    spawnText(wx, wy, text, color = '#fff3b0', life = 1.0) {
        if (!this.isVisible(wx, wy)) return;
        if (this.texts.length >= MAX_TEXTS) this.texts.shift();
        this.texts.push({ x: wx, y: wy, vy: -22, text: String(text), color, life, maxLife: life });
    }

    /** Spawns a visual projectile fired from a tower, archer or cannon toward a target (impact on arrival). */
    spawnProjectile(x1, y1, x2, y2, kind = 'stone') {
        const m = CULL_MARGIN;
        if (!this._rectVisible(Math.min(x1, x2) - m, Math.min(y1, y2) - m, Math.max(x1, x2) + m, Math.max(y1, y2) + m)) return;
        const life = kind === 'plasma' ? 0.16 : 0.34;
        const p = { x1, y1, x2, y2, kind, life, maxLife: life, trail: 0 };
        if (this.projectiles.length < MAX_PROJECTILES) {
            this.projectiles.push(p);
        } else {
            this.projectiles[this._projCursor % MAX_PROJECTILES] = p;
            this._projCursor++;
        }
    }

    /**
     * Generic pooled radial particle burst (blood splatters, rising souls, sparkles, chips). opts: color,
     * minSpeed, maxSpeed, size, life, gravity, shrink, glow, kind. Without a kind the look follows the
     * motion: falling blood-like bursts become droplets that splash, rising bursts become twinkling
     * glyph sparkles (hearts for pink), plain bursts stay squares.
     */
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
        let kind = opts.kind ?? null;
        if (!kind && this.atlas.canvas) {
            if (gravity > 30) kind = 'drop';
            else if (gravity < -5) kind = color === '#ff8fab' ? 'heart' : 'star';
        }
        const n = this._n(count);
        const tint = kind && kind !== 'drop' ? nearestTint(color) : null;
        const drop = kind === 'drop' ? this._dropFor(color) : null;
        for (let i = 0; i < n; i++) {
            const angle = kind === 'drop' ? -Math.PI * (0.15 + Math.random() * 0.7) : Math.random() * Math.PI * 2;
            const speed = minSpeed + Math.random() * Math.max(0, maxSpeed - minSpeed);
            const vx = Math.cos(angle) * speed;
            const vy = Math.sin(angle) * speed;
            const l = life * (0.75 + Math.random() * 0.45);
            if (kind === 'drop') {
                // droplets fly out, fall and land as small splats (directional blood); the first one splashes
                const p = this._spr(wx, wy, vx, vy, i % 2 ? this._drop[drop] : this._droplet[drop], 1, A_FIXED, l + 0.25, color, gravity * 1.6,
                    F_FADE | F_SPLAT | (i === 0 ? F_SPLASH : 0));
                p.ph = 0;
                p.splat = SPLAT_OF_DROP[drop] ?? -1;
                p.floor = wy + 3 + Math.random() * 5;
            } else if (kind) {
                this._glyphP(wx, wy, vx, vy, tint, kind === 'heart' ? 'heart' : kind === 'note' ? 'note' : 'star', l + 0.2, gravity, 0.6);
            } else {
                this.emit(wx, wy, vx, vy, size, color, l, gravity, shrink, glow);
            }
        }
    }

    _dropFor(color) {
        const c = parseHex(color);
        if (!c) return 'blood';
        const [r, g, b] = c;
        if (b > 180 && g > 180 && r < 160) return 'mana';
        if (b > 200 && g > 200 && b >= r + 30) return 'water';
        if (r > 200 && g > 200 && b > 200) return 'bone';
        if (r > 200 && g > 80 && b < 60) return 'magma';
        if (b > r && b > g) return 'ichor';
        if (g > r) return 'green';
        return 'blood';
    }

    /** Debris chunk material + tumble + bounce + settle. */
    _debris(wx, wy, vx, vy, mat, chip, life, floorY) {
        const start = chip ? this._chip[mat] : this._chunk[mat];
        const p = this._spr(wx, wy, vx, vy, start ?? -1, 4, A_TUMBLE, life, '#7a6a58', 320, F_SETTLE | F_FADE);
        p.floor = floorY;
        p.fps = 14;
        return p;
    }

    /**
     * Dramatic multi-stage layered pixel explosion: fireball sprite(s), spark streaks, debris chunks of the
     * local ground that tumble, bounce and settle, rising embers, growing smoke puffs, a dust ring, heat
     * light and capped shockwaves; a scorch decal stays behind. Over water: a splash crown, droplets, steam
     * and ripples instead. light = false (a lightning strike inside the pulse gap) skips the heat light and
     * the fireballs' light-map glow.
     */
    spawnExplosion(wx, wy, scale = 1.0, light = true) {
        if (!this.isVisible(wx, wy, 52 * scale + CULL_MARGIN)) return;
        const S = this._seq;
        const water = this._isWaterAt(wx, wy);

        // 1. fireball core (sprite frames break up into smoke)
        const fb = scale < 0.85 ? S.fb24 : scale < 1.3 ? S.fb32 : S.fb48;
        // the heat light (flash + fireball glow) is one pulse: dropped inside the pulse gap when it is large
        const lit = light && (!this._isBigLight(26 + 34 * scale) || this._takePulse());
        const lightFl = lit ? F_LIGHT : 0;
        const core = this._spr(wx, wy - 2 * scale, 0, -10 * scale, fb, 6, A_LIFE, 0.42 + 0.12 * scale, '#ffb020', -6, F_GLOW | lightFl);
        core.ph = 0;
        core.size = 6 * scale;
        const extra = this._n(Math.max(0, Math.round(scale * 2.5) - 1));
        for (let i = 0; i < extra; i++) {
            const a = Math.random() * Math.PI * 2;
            const d = (6 + Math.random() * 8) * scale;
            const p = this._spr(wx + Math.cos(a) * d, wy + Math.sin(a) * d * 0.7 - 3, Math.cos(a) * 14, Math.sin(a) * 8 - 12, scale > 1.2 ? S.fb24 : S.fb16, 6, A_LIFE, 0.36 + Math.random() * 0.2, '#ff9f1c', -8, F_GLOW | lightFl);
            p.ph = 0;
            p.size = 3 * scale;
        }

        // 2. spark streaks arcing out
        const sparkCount = this._n(16 * scale);
        for (let i = 0; i < sparkCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = (50 + Math.random() * 110) * scale;
            const p = this.emit(wx, wy, Math.cos(angle) * speed, Math.sin(angle) * speed - 30, 1 + (i % 3 === 0 ? 0.5 : 0),
                FIRE_COLORS[(Math.random() * FIRE_COLORS.length) | 0], 0.3 + Math.random() * 0.4, 170, true, true);
            p.fl |= F_STREAK;
            p.drag = 1.2;
        }

        if (water) {
            // splash crown, droplets, steam and rings
            const sp = this._spr(wx, wy, 0, 0, S.splash, 5, A_LIFE, 0.5, '#86d6f2');
            sp.ph = 0;
            const dn = this._n(14 * scale);
            for (let i = 0; i < dn; i++) {
                const a = -Math.PI * (0.1 + Math.random() * 0.8);
                const s = (40 + Math.random() * 70) * scale;
                const p = this._spr(wx, wy, Math.cos(a) * s, Math.sin(a) * s, i % 2 ? this._drop.water : this._droplet.water, 1, A_FIXED, 0.9, '#86d6f2', 260, F_SPLASH | F_FADE);
                p.ph = 0;
                p.floor = wy + (Math.random() - 0.3) * 14 * scale;
            }
            const st = this._n(8 * scale);
            for (let i = 0; i < st; i++) this._puffP(wx + (Math.random() - 0.5) * 16 * scale, wy - Math.random() * 6, (Math.random() - 0.5) * 16, -18 - Math.random() * 16, 'steam', 1, 4, 1 + Math.random() * 0.7);
            for (let k = 0; k < 2; k++) capPush(this.shockwaves, { x: wx, y: wy, radius: 2, maxRadius: (30 + k * 18) * scale, color: 'rgba(230, 248, 255, 0.85)', life: 0.6 + k * 0.25, maxLife: 0.6 + k * 0.25, dust: false }, MAX_SHOCKWAVES);
        } else {
            // 3. debris chunks of the local ground: thrown up, tumbling, bouncing, settling
            const debrisCount = this._n(9 * scale);
            for (let i = 0; i < debrisCount; i++) {
                const mat = this._materialAt(wx, wy);
                const a = Math.random() * Math.PI * 2;
                const s = (30 + Math.random() * 70) * scale;
                this._debris(wx + (Math.random() - 0.5) * 6, wy - 2, Math.cos(a) * s, -60 - Math.random() * 80 * scale, mat, i % 3 !== 0, 1.1 + Math.random() * 0.6,
                    wy + Math.sin(a) * s * 0.18 + (Math.random() - 0.3) * 8 * scale);
            }
            // 4. dust ring rolling outwards along the ground
            const dustCount = this._n(10 * scale);
            for (let i = 0; i < dustCount; i++) {
                const a = (i / Math.max(1, dustCount)) * Math.PI * 2 + Math.random() * 0.3;
                const s = (36 + Math.random() * 24) * scale;
                this._puffP(wx + Math.cos(a) * 4, wy + Math.sin(a) * 3, Math.cos(a) * s, Math.sin(a) * s * 0.55, 'dust', 1, 3, 0.7 + Math.random() * 0.4, -3, 2.6);
            }
            this.decals.add(scale >= 1.6 ? S.scorch48 : scale >= 1.1 ? S.scorch32 : S.scorch24, wx, wy + 1, 26 + scale * 14, 0.95, scale >= 1.6 ? 48 : 32);
        }

        // 5. embers drifting up
        const emberCount = this._n(6 * scale);
        for (let i = 0; i < emberCount; i++) {
            this.emit(wx + (Math.random() - 0.5) * 14 * scale, wy - Math.random() * 6, (Math.random() - 0.5) * 24,
                -20 - Math.random() * 26, 1, EMBER_COLORS[i % EMBER_COLORS.length], 0.9 + Math.random() * 0.7, -8, true, true);
        }

        // 6. smoke puffs billowing up (grow + dither fade)
        const smokeCount = this._n(10 * scale);
        for (let i = 0; i < smokeCount; i++) {
            this._puffP(wx + (Math.random() - 0.5) * 16 * scale, wy - 4 + (Math.random() - 0.5) * 8 * scale,
                (Math.random() - 0.5) * 20, -18 - Math.random() * 26, i % 3 === 0 ? 'charcoal' : 'smoke',
                2 + ((Math.random() * 2) | 0), Math.min(6, 4 + Math.round(scale * 1.5)), 1.3 + Math.random() * 0.8, -6, 0.9);
        }

        // 7. heat light and capped shockwaves
        if (lit) this.spawnFlash(wx, wy, 26 + 34 * scale, '#ffc46b', 0.22 + 0.12 * scale);
        capPush(this.shockwaves, { x: wx, y: wy, radius: 4, maxRadius: 52 * scale, color: 'rgba(255, 228, 140, 0.90)', life: 0.38, maxLife: 0.38, dust: false }, MAX_SHOCKWAVES);
        capPush(this.shockwaves, { x: wx, y: wy, radius: 2, maxRadius: 34 * scale, color: 'rgba(214, 196, 168, 0.75)', life: 0.5, maxLife: 0.5, dust: true }, MAX_SHOCKWAVES);
    }

    /**
     * Rain or acid over a brush: opens a local rain cell (dark cloud, dense streaks, splashes, ripples on
     * water, acid hiss) in the weather layer, plus a few immediate drops.
     */
    spawnRainDrops(wx, wy, spreadPx = 28, isAcid = false) {
        if (!this.isVisible(wx, wy, spreadPx + CULL_MARGIN)) return;
        this.weather.addCell(wx, wy, spreadPx + 6, isAcid);
        if (isAcid && Math.random() < 0.5 * this.quality) {
            this._puffP(wx + (Math.random() - 0.5) * spreadPx * 1.6, wy + (Math.random() - 0.5) * spreadPx, (Math.random() - 0.5) * 6, -10, 'acid', 0, 3, 0.9, -4, 1);
        }
    }

    /** Called by the weather layer where a drop lands (rate-limited there). */
    _weatherSplash(x, y, onWater, acid) {
        if (!this.isVisible(x, y, 8)) return;
        if (onWater) {
            const p = this._spr(x, y, 0, 0, this._seq.ripple, 2, A_LIFE, 0.45, '#e6f8ff');
            p.ph = 0;
        } else {
            const p = this._spr(x, y, 0, 0, acid ? this._seq.splashAcid : this._seq.splash, 5, A_LIFE, 0.28, acid ? '#9be15d' : '#86d6f2');
            p.ph = 0;
            if (acid && Math.random() < 0.25) this._puffP(x, y - 1, 0, -8, 'acid', 0, 2, 0.6, -3, 1);
        }
    }

    /** Spawns rising healing / divine light sparkles (crosses and stars). */
    spawnHealSparkles(wx, wy, spreadPx = 22) {
        if (!this.isVisible(wx, wy, spreadPx + CULL_MARGIN)) return;
        const n = this._n(5);
        for (let i = 0; i < n; i++) {
            const tint = i % 3 === 2 ? 'gold' : 'cyan';
            this._glyphP(wx + (Math.random() - 0.5) * spreadPx * 2, wy + (Math.random() - 0.5) * spreadPx,
                (Math.random() - 0.5) * 10, -22 - Math.random() * 22, tint, i % 2 ? 'cross' : 'star', 0.7 + Math.random() * 0.5, -6, 0.4);
        }
        if (Math.random() < 0.5 * this.quality) {
            this._puffP(wx + (Math.random() - 0.5) * spreadPx, wy + (Math.random() - 0.5) * spreadPx * 0.6, 0, -10, 'holy', 1, 4, 1.0, -4, 1);
        }
    }

    /** Spawns low miasma puffs and spores (plague). */
    spawnPlagueSpores(wx, wy, spreadPx = 20) {
        if (!this.isVisible(wx, wy, spreadPx + CULL_MARGIN)) return;
        const n = this._n(4);
        for (let i = 0; i < n; i++) {
            this._puffP(wx + (Math.random() - 0.5) * spreadPx * 2, wy + (Math.random() - 0.5) * spreadPx,
                (Math.random() - 0.5) * 10, -4 - Math.random() * 6, 'miasma', 1, 4, 1.2 + Math.random() * 0.6, -2, 1.2);
        }
        const g = this._n(3);
        for (let i = 0; i < g; i++) {
            this._glyphP(wx + (Math.random() - 0.5) * spreadPx * 2, wy + (Math.random() - 0.5) * spreadPx, (Math.random() - 0.5) * 12, -12 - Math.random() * 12, i % 2 ? 'green' : 'purple', 'star', 0.8, -4, 0.8);
        }
        // one drifting cloud per brushed area (drag tools call this every frame)
        const near = this._fxNear(FX_MIASMA, wx, wy, spreadPx);
        if (near) {
            near.x = wx;
            near.y = wy;
            near.t = Math.min(near.t, 0.4);
        } else {
            this._fxStart(FX_MIASMA, wx, wy, 2.2, spreadPx);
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

    /**
     * Branching sky-to-ground lightning: leader, flickering strike with a thick core and halo, sky and
     * ground light, a star-shaped scorch decal, scorch sparks, a smoke wisp and an afterglow.
     */
    spawnLightningBolt(wx, wy) {
        this.addShake(9, wx, wy);
        // one pace decision for every light of this strike: a strike inside the gap of the last one still
        // draws its bolt, sparks and scorch but adds no light (no flash, no light-map pulse)
        const lit = this.isVisible(wx, wy, 160) && this._takePulse();
        if (!this._rectVisible(wx - 60 - CULL_MARGIN, wy - 190 - CULL_MARGIN, wx + 60 + CULL_MARGIN, wy + CULL_MARGIN)) return;

        const steps = 11;
        const main = this._boltPath(wx + (Math.random() - 0.5) * 40, wy - 200, wx, wy, steps, 28);
        const branches = [];
        const forks = 2 + ((Math.random() * 3) | 0);
        for (let f = 0; f < forks; f++) {
            const k = 2 + ((Math.random() * (steps - 4)) | 0);
            const sx = main[k * 2];
            const sy = main[k * 2 + 1];
            const dir = Math.random() < 0.5 ? -1 : 1;
            const ex = sx + dir * (16 + Math.random() * 30);
            const ey = Math.min(wy - 4, sy + 22 + Math.random() * 34);
            branches.push(this._boltPath(sx, sy, ex, ey, 5, 10));
        }
        const bolt = { main, branches, x: wx, y: wy, age: 0, life: 0.6, maxLife: 0.6, lit };
        if (this.bolts.length >= MAX_BOLTS) {
            let k = 0;
            for (let i = 1; i < this.bolts.length; i++) if (this.bolts[i].life < this.bolts[k].life) k = i;
            this.bolts[k] = bolt;
        } else {
            this.bolts.push(bolt);
        }

        this.spawnExplosion(wx, wy, 0.75, lit);
        if (lit) {
            this.spawnFlash(wx, wy, 78, '#bde0fe', 0.5);
            this.spawnFlash(wx, wy - 120, 110, '#caf0f8', 0.18);
            this.flashScreen('#e8f4ff', 0.32, 0.2, wx, wy);
        }
        this.decals.add(this._seq.scorch32 + 2, wx, wy + 1, 40, 1, 32);
        this.decals.add(this._seq.scorch16 + 1, wx + (Math.random() - 0.5) * 10, wy + 4, 30, 0.9, 16);
        // ground scorch sparks
        const n = this._n(12);
        for (let i = 0; i < n; i++) {
            const a = -Math.PI * (0.1 + Math.random() * 0.8);
            const s = 50 + Math.random() * 80;
            const p = this.emit(wx, wy, Math.cos(a) * s, Math.sin(a) * s, 1, i % 3 === 0 ? '#ffffff' : '#bde0fe', 0.25 + Math.random() * 0.25, 220, true, true);
            p.fl |= F_STREAK;
        }
        // electric glyph crackle and a thin smoke wisp
        const g = this._n(4);
        for (let i = 0; i < g; i++) this._glyphP(wx + (Math.random() - 0.5) * 14, wy - Math.random() * 10, (Math.random() - 0.5) * 20, -10 - Math.random() * 20, 'cyan', 'spark', 0.3, 0, 1);
        this._fxStart(FX_SMOKE, wx, wy, 1.6, 0.35);
        if (lit) this._lightPulse(wx, wy, 1.2, 60, 190, 220, 255);
    }

    /**
     * Launches a falling meteor that triggers onImpact on landing (even off-screen). Anticipation: a growing
     * target shadow, a pulsing warning ring, tremor pebbles and a heat light; trail of flames, smoke and
     * sparks; impact: fireball, debris, dust ring, molten crater decal; aftermath: smoke column, glow.
     */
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
            age: 0,
            onImpact,
        });
        if (this.isVisible(targetWx, targetWy, 40)) this._fxStart(FX_TREMOR, targetWx, targetWy, 0.9, 1);
    }

    _meteorImpact(m) {
        const S = this._seq;
        this.spawnExplosion(m.tx, m.ty, 1.8);
        this.addShake(14, m.tx, m.ty);
        this.spawnFlash(m.tx, m.ty, 120, '#ffc46b', 0.6);
        this.flashScreen('#fff0d6', 0.3, 0.28, m.tx, m.ty);
        // crater and scorched ground stay behind (also off-screen: seen when the camera pans there)
        if (!this._isWaterAt(m.tx, m.ty)) {
            this.decals.add(S.scorch64, m.tx, m.ty + 2, 60, 1, 64);
            this.decals.add(S.crater48 + 1, m.tx, m.ty + 1, 70, 1, 48);
        }
        if (this.isVisible(m.tx, m.ty, 80)) {
            const n = this._n(6);
            for (let i = 0; i < n; i++) {
                const a = Math.random() * Math.PI * 2;
                this._debris(m.tx, m.ty - 4, Math.cos(a) * (60 + Math.random() * 60), -110 - Math.random() * 60, 'rock', false, 1.6, m.ty + Math.sin(a) * 22);
            }
            this._fxStart(FX_SMOKE, m.tx, m.ty, 6, 1);
            this._lightPulse(m.tx, m.ty, 8, 46, 255, 120, 40);
        }
        m.onImpact?.();
    }

    /** Launches a hovering metallic UFO saucer that fires cyan plasma beams across the map. */
    spawnUfo(startWx, startWy, onBeam) {
        const angle = Math.random() * Math.PI * 2;
        const u = {
            x: startWx,
            y: startWy,
            vx: Math.cos(angle) * 52,
            vy: Math.sin(angle) * 52,
            life: 11.0,
            maxLife: 11.0,
            beamTimer: 0.9,
            beamActive: 0,
            onBeam,
        };
        if (this.ufos.length >= MAX_UFOS) {
            // the oldest leaves the screen at once, but its remaining beams still land (its onBeam is gameplay:
            // the VFX cap must not change what the power does), like an overflowing meteor
            let k = 0;
            for (let i = 1; i < this.ufos.length; i++) if (this.ufos[i].life < this.ufos[k].life) k = i;
            const old = this.ufos[k];
            this.ufos[k] = u;
            this._resolveUfo(old);
        } else {
            this.ufos.push(u);
        }
    }

    /**
     * Fires every beam a saucer still had in its life, at the points its flight would have reached
     * (same straight course and wobble as the update loop), without visuals.
     */
    _resolveUfo(u) {
        if (!u.onBeam) return;
        const life0 = u.life;
        for (let t = u.beamTimer; t < life0; t += UFO_BEAM_EVERY) {
            const tt = Math.max(0, t);
            const x = u.x + u.vx * tt;
            const y = u.y + u.vy * tt + 3.5 * (Math.cos(4 * (life0 - tt)) - Math.cos(4 * life0));
            u.onBeam(x, y);
        }
        u.onBeam = null;
    }

    /** Arrival effect where a projectile lands. */
    _projectileImpact(p) {
        const x = p.x2;
        const y = p.y2;
        if (!this.isVisible(x, y)) return;
        if (p.kind === 'arrow') {
            const n = this._n(2);
            for (let i = 0; i < n; i++) this._debris(x, y, (Math.random() - 0.5) * 30, -20 - Math.random() * 20, 'wood', true, 0.5, y + 2);
            this._puffP(x, y + 1, 0, -4, 'dust', 0, 1, 0.35, -2, 2);
        } else if (p.kind === 'plasma') {
            const n = this._n(6);
            for (let i = 0; i < n; i++) {
                const a = Math.random() * Math.PI * 2;
                const q = this.emit(x, y, Math.cos(a) * 46, Math.sin(a) * 46, 1, i % 2 ? '#72efdd' : '#ffffff', 0.22, 0, true, true);
                q.fl |= F_STREAK;
            }
            const sp = this._spr(x, y, 0, 0, this._glyphStart('cyan', 'spark'), 4, A_LIFE, 0.2, '#72efdd', 0, F_GLOW | F_LIGHT);
            sp.ph = 0;
            this.spawnFlash(x, y, 16, '#72efdd', 0.14);
            this.decals.add(this._seq.scorch16, x, y + 1, 12, 0.7, 16);
        } else {
            const cannon = p.kind === 'cannon';
            const mat = this._materialAt(x, y);
            const n = this._n(cannon ? 4 : 3);
            for (let i = 0; i < n; i++) {
                this._debris(x + (Math.random() - 0.5) * 4, y, (Math.random() - 0.5) * 50, -30 - Math.random() * 40, cannon ? mat : 'rock', true, 0.7, y + 2 + Math.random() * 4);
            }
            this._puffP(x, y, (Math.random() - 0.5) * 6, -6, 'dust', 1, cannon ? 4 : 3, 0.6, -3, 1.6);
            if (cannon) {
                const core = this._spr(x, y - 1, 0, -4, this._seq.fb16, 6, A_LIFE, 0.3, '#ff9f1c', 0, F_GLOW | F_LIGHT);
                core.ph = 0;
                const s = this._n(4);
                for (let i = 0; i < s; i++) {
                    const a = Math.random() * Math.PI * 2;
                    const q = this.emit(x, y, Math.cos(a) * 50, Math.sin(a) * 50 - 14, 1, '#ff9f1c', 0.24, 140, true, true);
                    q.fl |= F_STREAK;
                }
                this.spawnFlash(x, y, 18, '#ffb35c', 0.16);
                this.decals.add(this._seq.scorch16, x, y + 1, 16, 0.85, 16);
            }
        }
    }

    // ------------------------------------------------------------------ new event APIs

    /**
     * Death: blood (or ichor, bone dust, embers, mana) droplets and a stylised splat when blood is on, a
     * dust poof, and a soul wisp rising for civilised folk (golden for leaders).
     */
    spawnDeath(wx, wy, race = 'human', leader = false, civilized = true, blood = true) {
        if (!this.isVisible(wx, wy)) return;
        const kind = race === 'zombie' ? 'ichor' : race === 'skeleton' ? 'bone' : race === 'demon' ? 'ember' : race === 'golem' ? 'mana' : 'blood';
        if (blood && this._splat[kind] !== undefined && !this._isWaterAt(wx, wy)) {
            this.decals.add(this._splat[kind] + (leader ? 2 : (Math.random() * 2) | 0), wx + (Math.random() - 0.5) * 3, wy + 2, 18, 0.9, 14);
        }
        const n = this._n(5);
        for (let i = 0; i < n; i++) {
            const a = Math.random() * Math.PI * 2;
            this._puffP(wx + Math.cos(a) * 2, wy + 1, Math.cos(a) * 18, Math.sin(a) * 8 - 4, kind === 'bone' ? 'frost' : 'dust', 0, 2, 0.55 + Math.random() * 0.25, -3, 2.4);
        }
        if (civilized) {
            const w = this._spr(wx, wy - 4, (Math.random() - 0.5) * 4, -16, this._seq.wisp, 4, A_LOOP, leader ? 2.2 : 1.6, leader ? '#ffd166' : '#bdf4ff', -4, F_GLOW | F_LIGHT | F_FADE, 0.4);
            w.fps = 8;
            if (leader) this.spawnPillar(wx, wy, '#ffd166', 10, 0.9);
        }
    }

    /**
     * Blessing column for divine powers: kind 'heal' | 'inspire' | 'crown' | 'peace' | 'paint'. A rising
     * glyph column, a magic circle on the ground and a soft light; crown adds a light shaft and confetti,
     * peace releases doves and petals.
     */
    spawnBlessing(wx, wy, radiusPx = 30, kind = 'heal') {
        if (!this.isVisible(wx, wy, radiusPx + CULL_MARGIN)) return;
        const S = this._seq;
        const tint = kind === 'heal' ? 'cyan' : kind === 'peace' ? 'white' : 'gold';
        const circle = kind === 'heal' ? S.circleCyan : S.circleGold;
        if (kind !== 'paint') this.decals.add(circle, wx, wy + 2, 3.2, 0.9, 40);
        // drag tools (heal, paint) call this every frame: keep one column and one light following the brush
        const col = this._fxNear(FX_COLUMN, wx, wy, radiusPx + 8);
        if (col) {
            col.x = wx;
            col.y = wy;
            col.t = Math.min(col.t, 0.3);
            const li = this._fxNear(FX_LIGHT, wx, wy, radiusPx + 8);
            if (li) {
                // the light trails the brush (eased), so sweeping a drag tool back and forth does not pulse it
                li.x += (wx - li.x) * 0.08;
                li.y += (wy - li.y) * 0.08;
                li.t = Math.min(li.t, li.b + 0.3);
            }
            return;
        }
        const f = this._fxStart(FX_COLUMN, wx, wy, kind === 'crown' ? 1.6 : 1.2, GLYPH_TINT_IDS.indexOf(tint),
            kind === 'heal' ? 1 : kind === 'inspire' ? 2 : kind === 'peace' ? 3 : 0);
        f.c = radiusPx;
        const rgb = parseHex(GLYPH_TINTS[tint][1]);
        this._lightPulse(wx, wy, 1.4, radiusPx * 1.6 + 20, rgb[0], rgb[1], rgb[2], true);
        this.spawnFlash(wx, wy, Math.min(56, radiusPx + 20), GLYPH_TINTS[tint][1], 0.45);
        if (kind === 'crown' || kind === 'inspire') this.spawnPillar(wx, wy, '#ffe8a3', kind === 'crown' ? 16 : 12, 1.3);
        if (kind === 'crown') this._confetti(wx, wy - 10, 18);
        if (kind === 'peace') {
            const n = this._n(6);
            for (let i = 0; i < n; i++) {
                const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
                const d = this._spr(wx, wy - 6, Math.cos(a) * 40, Math.sin(a) * 30 - 12, S.dove, 2, A_LOOP, 2 + Math.random(), '#ffffff', -3, F_FADE);
                d.fps = 9;
            }
            for (let i = 0; i < this._n(10); i++) {
                const p = this._spr(wx + (Math.random() - 0.5) * radiusPx * 2, wy - 20 - Math.random() * 20, (Math.random() - 0.5) * 20, 6 + Math.random() * 6, this._leaf.petal, 4, A_LOOP, 2.4, '#ffb3c6', 4, F_FADE, 0.5);
                p.fps = 7;
            }
        }
    }

    _confetti(wx, wy, count) {
        const n = this._n(count);
        for (let i = 0; i < n; i++) {
            const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
            const s = 50 + Math.random() * 60;
            const p = this.emit(wx, wy, Math.cos(a) * s, Math.sin(a) * s, 1, CONFETTI[i % CONFETTI.length], 1.6 + Math.random() * 0.8, 70, false, false);
            p.drag = 2.2;
            p.fl |= F_FADE;
        }
    }

    /** Era ascension over a village: rocket fireworks bursting into glyph sparkles, a golden aura and a shaft. */
    spawnEraUp(wx, wy) {
        if (!this.isVisible(wx, wy, 160)) return;
        this._fxStart(FX_FIREWORKS, wx, wy, 2.6, 0);
        this.spawnPillar(wx, wy, '#ffe8a3', 22, 1.6);
        this.decals.add(this._seq.circleGold, wx, wy + 2, 3, 1, 40);
        this.spawnRing(wx, wy, 70, '#ffd166', 0.9);
        this._lightPulse(wx, wy, 2.6, 110, 255, 214, 130, true);
    }

    /** Coronation / reform: a golden shaft, a crown of stars and confetti. */
    spawnCoronation(wx, wy) {
        this.spawnBlessing(wx, wy, 26, 'crown');
    }

    /** War declared at a capital: red banner pulses (rings), embers and a red glow. */
    spawnWarDeclared(wx, wy) {
        if (!this.isVisible(wx, wy, 120)) return;
        this._fxStart(FX_BANNER, wx, wy, 1.8, 0);
        this.decals.add(this._seq.circleRed, wx, wy + 2, 2.6, 0.9, 40);
        this._lightPulse(wx, wy, 1.8, 90, 255, 70, 60, true);
    }

    /**
     * Earthquake: branching crack decals, dust bursting along them, rocks popping, a rolling ground ring.
     * radiusPx = quake radius in world px.
     */
    spawnQuake(wx, wy, radiusPx = 40) {
        if (!this.isVisible(wx, wy, radiusPx + CULL_MARGIN)) return;
        const S = this._seq;
        this.decals.add(S.cracks + ((Math.random() * 4) | 0), wx, wy, 24, 1, 112);
        const k = Math.min(4, 1 + Math.floor(radiusPx / 30));
        for (let i = 0; i < k; i++) {
            const a = (i / k) * Math.PI * 2 + Math.random() * 0.8;
            const d = radiusPx * (0.55 + Math.random() * 0.4);
            this.decals.add(S.cracks + ((Math.random() * 4) | 0), wx + Math.cos(a) * d, wy + Math.sin(a) * d * 0.8, 20, 0.9, 112);
        }
        capPush(this.shockwaves, { x: wx, y: wy, radius: 2, maxRadius: radiusPx * 1.3, color: 'rgba(196, 170, 130, 0.85)', life: 0.8, maxLife: 0.8, dust: true }, MAX_SHOCKWAVES);
        this._fxStart(FX_QUAKE, wx, wy, 1.4, radiusPx);
    }

    /**
     * Solar nova (nuke): blinding flash (capped), a white fireball, three shock rings with a dust wall,
     * a mushroom cloud that rises and spreads for seconds, raining embers, a molten crater and a wide
     * burn ring, and a long fading glow.
     */
    spawnNova(wx, wy, radiusPx = 100) {
        const S = this._seq;
        this.addShake(18, wx, wy);
        this.flashScreen('#fff6e0', 0.6, 0.8, wx, wy);
        this.decals.add(S.crater96 + 1, wx, wy, 90, 1, 96);
        for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2 + Math.random() * 0.5;
            this.decals.add(S.scorch64 + (i % 3), wx + Math.cos(a) * radiusPx * 0.55, wy + Math.sin(a) * radiusPx * 0.45, 70, 0.95, 64);
        }
        if (!this.isVisible(wx, wy, radiusPx * 2 + CULL_MARGIN)) return;
        this.spawnFlash(wx, wy, 230, '#fff1c1', 1.1);
        this.spawnExplosion(wx, wy, 2.2);
        const core = this._spr(wx, wy - 6, 0, -14, S.fb48, 6, A_LIFE, 0.9, '#fff1c1', 0, F_GLOW | F_LIGHT);
        core.ph = 0;
        for (let k = 0; k < 3; k++) {
            capPush(this.shockwaves, { x: wx, y: wy, radius: 4, maxRadius: radiusPx * (0.9 + k * 0.55), color: k === 0 ? 'rgba(255, 246, 214, 0.95)' : 'rgba(214, 190, 150, 0.8)', life: 0.7 + k * 0.35, maxLife: 0.7 + k * 0.35, dust: k > 0 }, MAX_SHOCKWAVES);
        }
        const dn = this._n(26);
        for (let i = 0; i < dn; i++) {
            const a = (i / Math.max(1, dn)) * Math.PI * 2;
            const s = 110 + Math.random() * 50;
            this._puffP(wx + Math.cos(a) * 8, wy + Math.sin(a) * 6, Math.cos(a) * s, Math.sin(a) * s * 0.55, 'dust', 2, 5, 1.1 + Math.random() * 0.5, -2, 1.6);
        }
        this.spawnPillar(wx, wy, '#ffe8a3', 40, 1.2);
        this._fxStart(FX_NOVA, wx, wy, 6, radiusPx);
        this._lightPulse(wx, wy, 7, 150, 255, 150, 60, true);
        this._fxStart(FX_SMOKE, wx - radiusPx * 0.35, wy + 8, 7, 0.6);
        this._fxStart(FX_SMOKE, wx + radiusPx * 0.4, wy - 4, 7, 0.6);
    }

    /** World chronicle hook (engine): civ events get their visuals. Never touches the simulation. */
    onWorldEvent(entry, tileSize = 16) {
        if (!entry || !entry.textKey) return false;
        const k = entry.textKey;
        const hasPos = Number.isFinite(entry.x) && Number.isFinite(entry.y);
        const wx = hasPos ? (entry.x + 0.5) * tileSize : 0;
        const wy = hasPos ? (entry.y + 0.5) * tileSize : 0;
        if (k === 'event.tech' && hasPos) { this.spawnEraUp(wx, wy); return true; }
        if ((k === 'event.government' || k === 'event.reform' || k === 'event.dynasticClaim') && hasPos) { this.spawnCoronation(wx, wy); return true; }
        if (k === 'event.war') {
            const names = String(entry.payload || '').split(' vs ');
            let any = false;
            for (const nm of names) {
                const v = this._villageByKingdom(nm.trim());
                if (v) { this.spawnWarDeclared((v.centerX + 0.5) * tileSize, (v.centerY + 0.5) * tileSize); any = true; }
            }
            return any;
        }
        if (k === 'event.festival' || k === 'event.marketDay') {
            const name = String(entry.payload || '').split(' (')[0];
            const v = this._villageByName(name);
            if (v) {
                const x = (v.centerX + 0.5) * tileSize;
                const y = (v.centerY + 0.5) * tileSize;
                if (this.isVisible(x, y, 80)) {
                    this._confetti(x, y - 8, 22);
                    for (let i = 0; i < this._n(4); i++) this._glyphP(x + (Math.random() - 0.5) * 30, y - 8, (Math.random() - 0.5) * 10, -18, 'gold', 'note', 1.4, -4, 0.5);
                }
                return true;
            }
        }
        return false;
    }

    _villageByName(name) {
        const vs = this._ai?.villages;
        if (!vs || !name) return null;
        for (let i = 0; i < vs.length; i++) if (vs[i].name === name) return vs[i];
        return null;
    }

    _villageByKingdom(name) {
        const vs = this._ai?.villages;
        if (!vs || !name) return null;
        let best = null;
        for (let i = 0; i < vs.length; i++) {
            const v = vs[i];
            if (v.kingdomName !== name && v.name !== name) continue;
            if (!best || (v.population ?? 0) > (best.population ?? 0)) best = v;
        }
        return best;
    }

    // ------------------------------------------------------------------ effect sequences

    /** An active effect sequence of a type within d world px of (x, y), or null. */
    _fxNear(type, x, y, d) {
        if (this.fxCount === 0) return null;
        for (let i = 0; i < MAX_FX; i++) {
            const f = this.fx[i];
            if (f.active && f.type === type && Math.abs(f.x - x) < d && Math.abs(f.y - y) < d) return f;
        }
        return null;
    }

    _fxStart(type, x, y, dur, a = 0, b = 0, c0 = 0, c1 = 0, c2 = 0) {
        let slot = null;
        let oldest = null;
        for (let i = 0; i < MAX_FX; i++) {
            const f = this.fx[i];
            if (!f.active) { slot = f; break; }
            if (!oldest || f.dur - f.t < oldest.dur - oldest.t) oldest = f;
        }
        if (!slot) slot = oldest;
        else this.fxCount++;
        slot.active = true;
        slot.type = type;
        slot.x = x;
        slot.y = y;
        slot.t = 0;
        slot.dur = dur;
        slot.a = a;
        slot.b = b;
        slot.acc = 0;
        slot.c = 0;
        slot.r = c0;
        slot.g = c1;
        slot.bl = c2;
        return slot;
    }

    _updateFx(dt) {
        if (this.fxCount === 0) return;
        for (let i = 0; i < MAX_FX; i++) {
            const f = this.fx[i];
            if (!f.active) continue;
            f.t += dt;
            if (f.t >= f.dur) {
                f.active = false;
                this.fxCount--;
                continue;
            }
            const vis = this.isVisible(f.x, f.y, 120);
            if (!vis) continue;
            const k = f.t / f.dur;
            f.acc += dt;
            switch (f.type) {
                case FX_SMOKE: {
                    // rising smoke column, thinning out
                    const rate = (0.06 + k * 0.16) / Math.max(0.2, f.a * this.quality);
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const wind = this.weather.windX;
                        this._puffP(f.x + (Math.random() - 0.5) * 10 * f.a, f.y - 4, wind * 6 + (Math.random() - 0.5) * 6, -16 - Math.random() * 12,
                            k < 0.4 ? 'charcoal' : 'smoke', f.a >= 1 ? 3 : 2, f.a >= 1 ? 6 : 4, f.a >= 1 ? 2.4 + Math.random() * 1.0 : 1 + Math.random() * 0.8, -2, 0.25);
                        if (Math.random() < 0.3) this.emit(f.x + (Math.random() - 0.5) * 12, f.y - 4, (Math.random() - 0.5) * 10, -24, 1, EMBER_COLORS[(Math.random() * 3) | 0], 1.2, -6, true, true);
                    }
                    break;
                }
                case FX_NOVA: {
                    // stem (first second), then a spreading, rising cap
                    const rate = 0.02 / this.quality;
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const capY = f.y - 30 - Math.min(1, f.t / 1.4) * 70 - f.t * 4;
                        if (f.t < 1.6) {
                            const h = Math.random();
                            this._puffP(f.x + (Math.random() - 0.5) * 12, f.y - h * (f.y - capY), (Math.random() - 0.5) * 6, -30 - Math.random() * 10, h > 0.6 ? 'charcoal' : 'smoke', 2, 4, 1.2 + Math.random() * 0.5, 0, 0.6);
                        }
                        if (f.t > 0.4 && f.t < 4.5) {
                            // the cap: a compact rolling cloud, dark underside, light top
                            const a = Math.random() * Math.PI * 2;
                            const r = Math.sqrt(Math.random()) * (16 + f.t * 6);
                            const under = Math.sin(a) > 0.2;
                            this._puffP(f.x + Math.cos(a) * r, capY + Math.sin(a) * r * 0.45, Math.cos(a) * 6, -4 + Math.sin(a) * 2, under ? 'charcoal' : 'smoke', 4, 6, 1.6 + Math.random() * 1.0, -1, 0.6);
                            if (Math.random() < 0.35) {
                                const p = this._spr(f.x + Math.cos(a) * r * 0.6, capY + 6, Math.cos(a) * 10, -4, this._seq.fb16, 6, A_LIFE, 0.5, '#ff9f1c', 0, F_GLOW | F_LIGHT);
                                p.ph = 2;
                            }
                        }
                        if (Math.random() < 0.25) this.emit(f.x + (Math.random() - 0.5) * f.a * 1.6, capY + Math.random() * 30, (Math.random() - 0.5) * 20, 10 + Math.random() * 16, 1, EMBER_COLORS[(Math.random() * 3) | 0], 1.6, 10, true, true);
                    }
                    break;
                }
                case FX_QUAKE: {
                    const rate = 0.022 / this.quality;
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const a = Math.random() * Math.PI * 2;
                        const r = Math.random() * f.a;
                        const x = f.x + Math.cos(a) * r;
                        const y = f.y + Math.sin(a) * r * 0.8;
                        this._puffP(x, y, (Math.random() - 0.5) * 18, -10 - Math.random() * 14, 'dust', 2, 5, 1.0 + Math.random() * 0.5, -3, 1.4);
                        if (Math.random() < 0.4) this._debris(x, y, (Math.random() - 0.5) * 40, -60 - Math.random() * 50, 'rock', Math.random() < 0.6, 0.9, y + 2);
                    }
                    break;
                }
                case FX_TREMOR: {
                    const rate = 0.08 / this.quality;
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const a = Math.random() * Math.PI * 2;
                        const r = 6 + Math.random() * 22;
                        const x = f.x + Math.cos(a) * r;
                        const y = f.y + Math.sin(a) * r * 0.7;
                        this._debris(x, y, (Math.random() - 0.5) * 10, -16 - Math.random() * 14 * k, 'rock', true, 0.5, y);
                        if (Math.random() < 0.4) this._puffP(x, y, 0, -4, 'dust', 0, 2, 0.5, -2, 1);
                    }
                    break;
                }
                case FX_FIREWORKS: {
                    const rate = 0.24 / this.quality;
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const r = this._spr(f.x + (Math.random() - 0.5) * 40, f.y - 6, (Math.random() - 0.5) * 20, -130 - Math.random() * 40, this._seq.rocket, 2, A_LOOP, 0.55 + Math.random() * 0.2, '#ffd166', 60, F_GLOW | F_LIGHT);
                        r.fps = 16;
                        r.splat = 100 + ((Math.random() * GLYPH_TINT_IDS.length) | 0); // bursts when it expires
                    }
                    break;
                }
                case FX_COLUMN: {
                    const tint = GLYPH_TINT_IDS[f.a < 0 ? 0 : f.a | 0] || 'gold';
                    const shape = f.b === 1 ? 'cross' : f.b === 2 ? 'rune' : f.b === 3 ? 'heart' : 'star';
                    const rate = 0.05 / this.quality;
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const a = Math.random() * Math.PI * 2;
                        const rr = Math.random() * Math.max(10, f.c);
                        this._glyphP(f.x + Math.cos(a) * rr, f.y + Math.sin(a) * rr * 0.5, 0, -26 - Math.random() * 30, tint, Math.random() < 0.6 ? shape : 'star', 0.8 + Math.random() * 0.5, -10, 0.3);
                    }
                    break;
                }
                case FX_BANNER: {
                    if (f.c < 3 && f.t > f.c * 0.5) {
                        f.c++;
                        capPush(this.shockwaves, { x: f.x, y: f.y, radius: 4, maxRadius: 56, color: 'rgba(230, 57, 70, 0.9)', life: 0.6, maxLife: 0.6, dust: false }, MAX_SHOCKWAVES);
                        for (let j = 0; j < this._n(6); j++) {
                            const a = Math.random() * Math.PI * 2;
                            this.emit(f.x + Math.cos(a) * 8, f.y + Math.sin(a) * 6, Math.cos(a) * 30, -30 - Math.random() * 30, 1.5, j % 2 ? '#ff595e' : '#ffb703', 0.9, 30, true, true);
                        }
                        for (let j = 0; j < this._n(3); j++) this._glyphP(f.x + (Math.random() - 0.5) * 24, f.y - 6, 0, -30, 'red', 'rune', 0.9, -6, 0.5);
                    }
                    break;
                }
                case FX_MIASMA: {
                    const rate = 0.12 / this.quality;
                    while (f.acc >= rate) {
                        f.acc -= rate;
                        const a = Math.random() * Math.PI * 2;
                        const r = Math.random() * (f.a + 6);
                        this._puffP(f.x + Math.cos(a) * r, f.y + Math.sin(a) * r * 0.6, (Math.random() - 0.5) * 8, -3, 'miasma', 2, 4, 1.4, -1, 0.8);
                    }
                    break;
                }
                default:
                    break;
            }
        }
    }

    // ------------------------------------------------------------------ update

    /** Updates particles, decals, effect sequences, bolts, shockwaves, meteors, UFOs, flashes and shake. */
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

        this._updateFx(dt);
        this.decals.update(dt);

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
                    if (p.splat >= 100) this._rocketBurst(p);
                    continue;
                }
                p.vy += p.gravity * dt;
                if (p.drag > 0) {
                    const k = Math.max(0, 1 - p.drag * dt);
                    p.vx *= k;
                    p.vy *= k;
                }
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                if (p.y > p.floor && p.vy > 0) {
                    if (p.fl & (F_SPLAT | F_SPLASH)) {
                        this._landSplash(p);
                        p.active = false;
                        this.activeCount--;
                        continue;
                    }
                    // debris bounce on the ground
                    p.y = p.floor;
                    p.vy *= -0.32;
                    p.vx *= 0.55;
                    if (p.vy > -8) {
                        p.vy = 0;
                        p.vx *= 0.5;
                        p.gravity = 0;
                        if (p.fl & F_SETTLE) {
                            p.vx = 0;
                            p.fl &= ~F_SETTLE; // lies still; fades out with the rest of its life
                        }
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
            const k = 1 - s.life / s.maxLife;
            s.radius = s.maxRadius * (1 - (1 - k) * (1 - k)); // ease out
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
            m.age += dt;

            m.trailTimer += dt;
            const interval = 0.02 / this.quality;
            if (m.trailTimer >= interval) {
                m.trailTimer = 0;
                if (this.isVisible(m.x, m.y)) {
                    const fl = this._spr(m.x + (Math.random() - 0.5) * 4, m.y + (Math.random() - 0.5) * 4, -dx / dist * 30 + (Math.random() - 0.5) * 16,
                        -dy / dist * 30 + (Math.random() - 0.5) * 16, Math.random() < 0.5 ? this._seq.flameM : this._seq.flameS, 6, A_LOOP, 0.28 + Math.random() * 0.12, '#ff9f1c', -10, F_GLOW | F_LIGHT | F_FADE);
                    fl.fps = 16;
                    this._puffP(m.x - dx / dist * 6, m.y - dy / dist * 6, (Math.random() - 0.5) * 10, -8, Math.random() < 0.5 ? 'charcoal' : 'smoke', 1, 4, 0.9 + Math.random() * 0.4, -4, 0.8);
                    if (Math.random() < 0.6) {
                        const q = this.emit(m.x, m.y, (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 1, EMBER_COLORS[(Math.random() * 3) | 0], 0.3, 60, true, true);
                        q.fl |= F_STREAK;
                    }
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
            if (u.beamActive > 0 && this.isVisible(u.x, u.y + 30, 10) && Math.random() < dt * 40 * this.quality) {
                // abduction sparkles rising up the beam
                this._glyphP(u.x + (Math.random() - 0.5) * 12, u.y + 30, 0, -70, 'cyan', 'star', 0.4, 0, 0);
            }
            if (u.beamTimer <= 0) {
                u.beamTimer = UFO_BEAM_EVERY;
                u.beamActive = 0.45;
                if (this.isVisible(u.x, u.y)) {
                    this.spawnFlash(u.x, u.y + 30, 30, '#72efdd', 0.4);
                    this.decals.add(this._seq.scorch24 + 2, u.x, u.y + 30, 18, 0.85, 24);
                    for (let k = 0; k < this._n(6); k++) {
                        const a = Math.random() * Math.PI * 2;
                        const q = this.emit(u.x, u.y + 30, Math.cos(a) * 50, Math.sin(a) * 30 - 10, 1, k % 2 ? '#72efdd' : '#ffffff', 0.3, 60, true, true);
                        q.fl |= F_STREAK;
                    }
                }
                this.addShake(4, u.x, u.y);
                u.onBeam?.(u.x, u.y);
            }
        }

        // Projectiles: trails in flight, swap-pop, impact on arrival
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const p = this.projectiles[i];
            p.life -= dt;
            if (p.kind === 'cannon' && p.life > 0) {
                p.trail += dt;
                if (p.trail > 0.05 / this.quality) {
                    p.trail = 0;
                    const prog = 1 - p.life / p.maxLife;
                    const x = p.x1 + (p.x2 - p.x1) * prog;
                    const y = p.y1 + (p.y2 - p.y1) * prog - Math.sin(prog * Math.PI) * 6;
                    if (this.isVisible(x, y, 8)) this._puffP(x, y, 0, -4, 'smoke', 0, 2, 0.5, -2, 1.5);
                }
            }
            if (p.life <= 0) {
                this._projectileImpact(p);
                this.projectiles[i] = this.projectiles[this.projectiles.length - 1];
                this.projectiles.pop();
            }
        }
    }

    _landSplash(p) {
        if (!this.isVisible(p.x, p.y, 8)) return;
        const water = this._isWaterAt(p.x, p.y);
        if ((p.fl & F_SPLAT) && p.splat >= 0 && p.splat < 100 && !water) {
            // small stylised splat on the ground (the blood law is checked by the caller of the burst)
            const s = this._splat[SPLAT_KINDS[p.splat]];
            if (s !== undefined) this.decals.add(s, snap(p.x), snap(p.y), 12, 0.8, 6);
        }
        if (p.fl & F_SPLASH) {
            const blood = p.splat === 0;
            const q = this._spr(p.x, p.y, 0, 0, water ? this._seq.ripple : blood ? this._seq.splashBlood : this._seq.splash, water ? 2 : 5, A_LIFE, 0.3, '#86d6f2');
            q.ph = 0;
        }
    }

    _rocketBurst(p) {
        if (!this.isVisible(p.x, p.y, 20)) return;
        const tint = GLYPH_TINT_IDS[(p.splat - 100) % GLYPH_TINT_IDS.length];
        const col = GLYPH_TINTS[tint][1];
        // a sphere of glowing streaks with twinkling stars at the tips, then a soft light
        const n = this._n(16);
        for (let i = 0; i < n; i++) {
            const a = (i / Math.max(1, n)) * Math.PI * 2 + Math.random() * 0.2;
            const s = 55 + Math.random() * 25;
            const q = this.emit(p.x, p.y, Math.cos(a) * s, Math.sin(a) * s, 1.5, i % 4 === 0 ? '#ffffff' : col, 0.9 + Math.random() * 0.4, 26, true, true);
            q.fl |= F_STREAK;
            q.drag = 1.6;
        }
        const g = this._n(8);
        for (let i = 0; i < g; i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 20 + Math.random() * 30;
            this._glyphP(p.x, p.y, Math.cos(a) * s, Math.sin(a) * s, tint, i % 2 ? 'spark' : 'star', 1.0 + Math.random() * 0.4, 20, 1.4);
        }
        const rgb = hexRgb(GLYPH_TINTS[tint][1]);
        this._lightPulse(p.x, p.y, 0.6, 70, rgb[0], rgb[1], rgb[2]);
    }

    // ------------------------------------------------------------------ ambient emitters

    /**
     * View-only, rate-limited ambient life: embers + smoke from burning tiles, sparks from lava, chimney
     * smoke from houses (more in winter and at night), smoke and flames from damaged buildings. Never
     * iterates the map: tile sets are walked with a persistent iterator, AMBIENT_SCAN tiles per frame;
     * buildings come from a small cache refreshed twice a second. Emits at most AMBIENT_MAX_PER_FRAME ×
     * quality particles. Also advances the weather and the life feedback (work chips, wakes, footprints,
     * miasma; its own LIFE_MAX_PER_FRAME budget, see lifeEmitted). Returns the ambient count.
     */
    updateAmbient(dt, world, ai = null, nightFactor = 0, elapsed = undefined) {
        this.nightFactor = nightFactor || 0;
        this.ambientEmitted = 0;
        this.lifeEmitted = 0;
        if (world) this._world = world;
        if (ai) this._ai = ai;
        if (elapsed !== undefined) this._elapsed = elapsed;
        else this._elapsed += dt > 0 ? dt : 0;
        if (!world || !(dt > 0) || !this._hasView) return 0;

        this.weather.update(dt, world, this.viewL, this.viewT, this.viewR, this.viewB, this, this.quality, this.reducedMotion, this.nightFactor);

        if (this.activeCount > this.maxParticles * 0.7) return 0;
        const ts = world.tileSize || 16;
        let budget = Math.max(1, Math.round(AMBIENT_MAX_PER_FRAME * this.quality));
        const windX = world.wind?.x ?? 0.5;
        const night = this.nightFactor;
        let emitted = 0;

        if (ai && ai.villages) {
            this._houseTimer -= dt;
            if (this._houseTimer <= 0) {
                this._houseTimer = HOUSE_REFRESH;
                this._refreshHouses(world, ai, ts);
            }
        }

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
            const H = this._houses;
            for (let i = 0; i < this._houseCount && budget > 0; i++) {
                const rate = 0.9 * H[i * 3 + 2] * (1 + night * 0.8);
                if (Math.random() >= rate * dt) continue;
                const hx = H[i * 3];
                const hy = H[i * 3 + 1];
                if (!this.isVisible(hx, hy, 8)) continue;
                this._puffP(hx + (Math.random() - 0.5) * 1.5, hy, windX * (3 + Math.random() * 5), -9 - Math.random() * 7, night > 0.4 ? 'smoke' : 'steam', 0, 3, 1.6 + Math.random() * 0.9, -3, 0.3);
                budget--;
                emitted++;
            }
            // damaged buildings: smoke, and flames + embers when badly hit
            const D = this._damaged;
            for (let i = 0; i < this._damagedCount && budget > 0; i++) {
                const hp = D[i * DSTR + 2];
                if (Math.random() >= (hp < 0.3 ? 5 : 2) * dt) continue;
                const x = D[i * DSTR] + (Math.random() - 0.5) * D[i * DSTR + 3];
                const y = D[i * DSTR + 1];
                if (!this.isVisible(x, y, 8)) continue;
                this._puffP(x, y, windX * 5, -12 - Math.random() * 8, hp < 0.3 ? 'charcoal' : 'smoke', 1, 4, 1.6 + Math.random() * 0.8, -3, 0.3);
                if (hp < 0.3 && Math.random() < 0.5) this.emit(x, y, (Math.random() - 0.5) * 10, -22, 1, EMBER_COLORS[(Math.random() * 3) | 0], 1, -6, true, true);
                budget--;
                emitted++;
            }
        }

        this.ambientEmitted = emitted;
        if (ai) this._updateLife(dt, world, ai, ts);
        return emitted;
    }

    /**
     * Life feedback from what is on screen (budgeted, view-only, read-only): wood / stone / grain chips
     * on the impact frame of a worker's swing (synced with the work animation), construction dust,
     * fishing splashes, wakes behind moving boats, footprints and dust under giants, plague miasma
     * around the infected.
     */
    _updateLife(dt, world, ai, ts) {
        const ents = ai.entities;
        if (!ents || !ents.length) return;
        let budget = Math.max(1, Math.round(LIFE_MAX_PER_FRAME * this.quality));
        const t = this._elapsed;
        const L = this.viewL - 16;
        const R = this.viewR + 16;
        const T = this.viewT - 16;
        const B = this.viewB + 16;
        let emitted = 0;
        // rotate the start so a busy view shares the budget among everyone on screen
        const n = ents.length;
        const start = this._lifeCursor % n;
        let k = 0;
        for (; k < n && budget > 0; k++) {
            const e = ents[(start + k) % n];
            if (!e || e.dead || e.hp <= 0 || e.onVesselId != null) continue;
            const wx = e.x * ts;
            const wy = e.y * ts;
            if (wx < L || wx > R || wy < T || wy > B) continue;
            const st = e.state;
            if ((st === 'gather' || st === 'build') && !(e.path && e.path.length > 0)) {
                const tg = e.target;
                if (tg && typeof tg.x === 'number' && Math.abs(tg.x - e.x) + Math.abs(tg.y - e.y) >= 1.8) continue;
                // same phase as js/render/characterSprites.js selectPose: impact on work frame 2
                const ph = ((e.id || 0) * 0.6180339) % 1;
                const k1 = Math.floor(t * 6 + ph * 4);
                const k0 = Math.floor((t - dt) * 6 + ph * 4);
                if (k1 === k0 || (k1 & 3) !== 2) continue;
                const fx = tg && typeof tg.x === 'number' ? tg.x * ts : wx + (e.facing < 0 ? -4 : 4);
                const fy = tg && typeof tg.y === 'number' ? tg.y * ts : wy;
                const hx = (wx + fx) * 0.5;
                const hy = (wy + fy) * 0.5 - 2;
                if (st === 'build') {
                    this._puffP(hx, hy + 2, (Math.random() - 0.5) * 8, -6, 'dust', 0, 2, 0.6, -2, 1.5);
                    this._debris(hx, hy, (Math.random() - 0.5) * 30, -30 - Math.random() * 20, Math.random() < 0.5 ? 'wood' : 'rock', true, 0.6, hy + 3);
                    if (Math.random() < 0.3) this._glyphP(hx, hy - 2, 0, -6, 'white', 'spark', 0.16, 0, 0);
                } else {
                    const tile = world.getTile?.(Math.floor(fx / ts), Math.floor(fy / ts));
                    const res = tg?.resourceType;
                    if (tile && ((typeof tile.isWater === 'function' && tile.isWater()) || tile.resource === 'fish')) {
                        const p = this._spr(fx, fy, 0, 0, this._seq.ripple, 3, A_LIFE, 0.5, '#e6f8ff');
                        p.ph = 0;
                        this._spr(fx, fy, (Math.random() - 0.5) * 20, -26, this._droplet.water, 1, A_FIXED, 0.5, '#86d6f2', 120, F_FADE).ph = 0;
                    } else if (res === 'wood' || (!res && tile && tile.type === 'forest')) {
                        for (let k = 0; k < 2; k++) this._debris(hx, hy, (Math.random() - 0.5) * 36, -30 - Math.random() * 24, 'wood', true, 0.7, hy + 4);
                        if (Math.random() < 0.35) {
                            const lf = this._spr(fx, fy - 6, (Math.random() - 0.5) * 12, 4, this._leaf.green, 4, A_LOOP, 1.2, '#6ab04c', 6, F_FADE, 0.6);
                            lf.fps = 6;
                        }
                    } else if (res === 'stone' || res === 'iron' || res === 'gold' || res === 'crystal') {
                        for (let k = 0; k < 2; k++) this._debris(hx, hy, (Math.random() - 0.5) * 36, -30 - Math.random() * 24, res === 'gold' ? 'gold' : res === 'crystal' ? 'crystal' : 'rock', true, 0.7, hy + 4);
                        if (res !== 'stone' || Math.random() < 0.4) this._glyphP(hx, hy - 2, 0, -4, res === 'gold' ? 'gold' : res === 'crystal' ? 'cyan' : 'orange', 'spark', 0.18, 0, 0);
                    } else {
                        for (let k = 0; k < 2; k++) this._debris(hx, hy, (Math.random() - 0.5) * 30, -24 - Math.random() * 18, Math.random() < 0.6 ? 'grain' : 'leaf', true, 0.7, hy + 4);
                    }
                }
                budget--;
                emitted++;
                continue;
            }
            const race = e.race;
            if (race === 'crabzilla' || race === 'golem' || race === 'yeti' || race === 'ent' || race === 'hydra') {
                // giants: claw prints and dust at their steps
                const k1 = Math.floor(t * 3 + (e.id || 0) * 0.37);
                const k0 = Math.floor((t - dt) * 3 + (e.id || 0) * 0.37);
                if (k1 !== k0 && e.path && e.path.length > 0) {
                    const side = (k1 & 1) ? 4 : -4;
                    if (!this._isWaterAt(wx, wy)) this.decals.add(this._seq.claw, wx + side, wy + 3, 9, 0.8, 5);
                    this._puffP(wx + side, wy + 3, (Math.random() - 0.5) * 14, -6, 'dust', 1, 3, 0.7, -2, 1.6);
                    budget--;
                    emitted++;
                }
                continue;
            }
            if (e.infected && Math.random() < dt * 0.8) {
                this._puffP(wx + (Math.random() - 0.5) * 4, wy - 4, (Math.random() - 0.5) * 4, -6, 'miasma', 0, 2, 0.9, -2, 1);
                budget--;
                emitted++;
            }
        }
        this._lifeCursor = (start + k) % n;
        // wakes behind moving boats (motion from the last seen position: vessels have no path list)
        const vessels = ai.vessels;
        if (vessels && vessels.length) {
            const PX_ = this._vesselX;
            const PY_ = this._vesselY;
            if (PX_.size > 256) {
                PX_.clear();
                PY_.clear();
            }
            for (let i = 0; i < vessels.length; i++) {
                const v = vessels[i];
                if (!v) continue;
                const wx = v.x * ts;
                const wy = v.y * ts;
                if (wx < L || wx > R || wy < T || wy > B) continue;
                const px = PX_.get(v.id);
                const py = PY_.get(v.id);
                PX_.set(v.id, v.x);
                PY_.set(v.id, v.y);
                if (px === undefined || budget <= 0) continue;
                const speed = (Math.abs(v.x - px) + Math.abs(v.y - py)) / dt; // tiles per second
                if (speed < 0.05 || Math.random() >= dt * Math.min(10, 4 + speed * 6)) continue;
                const back = (v.facing ?? 1) < 0 ? 7 : -7;
                const p = this._spr(wx + back, wy + 2, 0, 0, this._seq.ripple, 4, A_LIFE, 1.1, '#e6f8ff');
                p.ph = 0;
                this.emit(wx + back, wy + 1 + (Math.random() - 0.5) * 3, back * 1.5, (Math.random() - 0.5) * 6, 1, '#f1fbff', 0.6, 0, true, false);
                budget--;
                emitted++;
            }
        }
        this.lifeEmitted = emitted;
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
                const p = this.emit(wx + (Math.random() - 0.5) * 10, wy - 2, (Math.random() - 0.5) * 16, -30 - Math.random() * 24,
                    1, Math.random() < 0.5 ? '#ffd166' : '#ff9f1c', 0.4 + Math.random() * 0.3, 90, true, true);
                p.fl |= F_STREAK;
            } else if (Math.random() < 0.55) {
                this.emit(wx + (Math.random() - 0.5) * 10, wy - 6, windX * 6 + (Math.random() - 0.5) * 10, -18 - Math.random() * 18,
                    1, EMBER_COLORS[(Math.random() * EMBER_COLORS.length) | 0], 0.8 + Math.random() * 0.6, -6, true, true);
            } else {
                this._puffP(wx + (Math.random() - 0.5) * 8, wy - 9, windX * 8 + (Math.random() - 0.5) * 6, -14 - Math.random() * 10,
                    Math.random() < 0.5 ? 'charcoal' : 'smoke', 2, 6, 1.8 + Math.random() * 1.0, -4, 0.4);
            }
        }
        this._iters[key] = it;
        return emitted;
    }

    /**
     * Building cache (twice a second, view-near villages only): chimney tops of houses, night lights of
     * windows / fires / forges / reactors, damaged buildings, completion sparkles and smouldering ruins.
     */
    _refreshHouses(world, ai, ts) {
        const H = this._houses;
        const BL = this._bldLights;
        const D = this._damaged;
        let n = 0;
        let nl = 0;
        let nd = 0;
        let checked = 0;
        const far = 32 * ts;
        const villages = ai.villages;
        const pass = ++this._bldPass;
        outer: for (let i = 0; i < villages.length; i++) {
            const v = villages[i];
            if (!v || !v.buildings) continue;
            if (Number.isFinite(v.centerX) && !this.isVisible((v.centerX + 0.5) * ts, (v.centerY + 0.5) * ts, far)) continue;
            const list = v.buildings;
            for (let j = 0; j < list.length; j++) {
                if (++checked > HOUSE_SCAN_CAP) break outer;
                const b = list[j];
                const w = b.legacy1x1 ? 1 : (b.w ?? b.width ?? 2);
                const fw = typeof b.footprintW === 'number' ? b.footprintW : w;
                const cx = (b.x + fw * 0.5) * ts;
                const cy = (b.y + fw * 0.5) * ts;
                if (!this.isVisible(cx, cy, 24 + fw * ts)) continue;
                const id = b.id;
                // completion sparkle: under construction last time, standing now
                if (id !== undefined) {
                    const prev = this._seenBuilt.get(id);
                    const now = b.constructed && !b.ruined ? 1 : 0;
                    if (prev === 0 && now === 1) this._completeSparkle(cx, cy, fw * ts);
                    this._seenBuilt.set(id, now);
                    if (b.ruined) {
                        if (!this._seenRuin.has(id)) this._seenRuin.set(id, this._elapsed);
                    } else if (this._seenRuin.size) this._seenRuin.delete(id);
                }
                // y-sort depth of the building in the renderer's world pass (footprintSortY)
                const depth = (b.y + getFootprint(b).h) * ts - ts * 0.5;
                if (b.ruined) {
                    const since = id !== undefined ? this._elapsed - (this._seenRuin.get(id) ?? -99) : 99;
                    if (since < 25 && nd < MAX_DAMAGED) {
                        D[nd * DSTR] = cx;
                        D[nd * DSTR + 1] = b.y * ts + 6;
                        D[nd * DSTR + 2] = 0.5;
                        D[nd * DSTR + 3] = fw * ts * 0.7;
                        D[nd * DSTR + 4] = depth;
                        nd++;
                    }
                    continue;
                }
                if (!b.constructed) continue;
                const hpR = b.maxHp > 0 && typeof b.hp === 'number' ? b.hp / b.maxHp : 1;
                if (hpR < 0.7 && nd < MAX_DAMAGED) {
                    D[nd * DSTR] = cx;
                    D[nd * DSTR + 1] = b.y * ts + 4;
                    D[nd * DSTR + 2] = hpR;
                    D[nd * DSTR + 3] = fw * ts * 0.6;
                    D[nd * DSTR + 4] = depth;
                    nd++;
                }
                // lights
                if (nl < MAX_BLD_LIGHTS) {
                    const spec = BUILDING_LIGHTS[b.type];
                    if (spec) {
                        BL[nl * 6] = cx;
                        BL[nl * 6 + 1] = cy;
                        BL[nl * 6 + 2] = spec[0];
                        BL[nl * 6 + 3] = 0;
                        BL[nl * 6 + 4] = spec[4];
                        BL[nl * 6 + 5] = spec[5];
                        this._bldLightKinds[nl] = spec;
                        nl++;
                    } else if (!NO_WINDOWS.has(b.type) && (v.race !== 'elf' || b.type !== 'farm')) {
                        BL[nl * 6] = cx;
                        BL[nl * 6 + 1] = cy + 2;
                        BL[nl * 6 + 2] = 14 + fw * 9;
                        BL[nl * 6 + 3] = 1;
                        BL[nl * 6 + 4] = 0.5;
                        BL[nl * 6 + 5] = 0;
                        this._bldLightKinds[nl] = null;
                        nl++;
                    }
                }
                if (b.type !== HOUSE_TYPE || v.race === 'elf' || n >= MAX_HOUSES) continue;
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
                n++;
            }
        }
        this._houseCount = n;
        this._bldLightCount = nl;
        this._damagedCount = nd;
        // forget buildings that are long gone (bounded maps)
        if (this._seenBuilt.size > 2000) this._seenBuilt.clear();
        if (this._seenRuin.size > 400) this._seenRuin.clear();
        void pass;
    }

    _completeSparkle(cx, cy, w) {
        if (!this.isVisible(cx, cy, 20)) return;
        for (let i = 0; i < this._n(8); i++) {
            this._glyphP(cx + (Math.random() - 0.5) * w, cy - Math.random() * w * 0.6, 0, -18 - Math.random() * 12, 'gold', 'star', 0.8 + Math.random() * 0.4, -4, 0.5);
        }
        for (let i = 0; i < this._n(6); i++) {
            const a = (i / 6) * Math.PI * 2;
            this._puffP(cx + Math.cos(a) * w * 0.4, cy + w * 0.3, Math.cos(a) * 18, -2, 'dust', 0, 2, 0.6, -2, 2);
        }
    }

    // ------------------------------------------------------------------ render helpers

    _lightSprite(color) {
        let s = this._lightCache.get(color);
        if (s !== undefined) return s;
        if (this._lightCache.size > 32) this._lightCache.clear();
        s = null;
        const rgb = parseHex(color);
        const base = imgToCanvas(paintLight(32, 5));
        if (base && rgb) {
            s = makeCanvas(32, 32);
            if (s) {
                const g = s.getContext('2d');
                g.drawImage(base, 0, 0);
                g.globalCompositeOperation = 'source-in';
                g.fillStyle = color;
                g.fillRect(0, 0, 32, 32);
            }
        }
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

    /** Atlas frame for a sprite particle now. */
    _frameOf(p) {
        const ratio = p.life / p.maxLife;
        switch (p.anim) {
            case A_LIFE:
                return p.spr + Math.min(p.nfr - 1, Math.floor((1 - ratio) * p.nfr + (p.ph % 1 === 0 ? p.ph : 0)));
            case A_LOOP:
                return p.spr + (Math.floor((p.maxLife - p.life) * p.fps + p.ph) % p.nfr);
            case A_PUFF: {
                const k = 1 - ratio;
                const si = Math.min(p.s1, p.s0 + Math.floor(k * (p.s1 - p.s0 + 1)));
                const fade = k < 0.55 ? 0 : Math.min(PUFF_FADES - 1, 1 + Math.floor(((k - 0.55) / 0.45) * (PUFF_FADES - 1)));
                const f = this._puff[(p.tone * PUFF_SIZES.length + si) * PUFF_FADES + fade];
                return f < 0 ? p.spr : f;
            }
            case A_TUMBLE:
                if (p.vx === 0 && p.vy === 0) return p.spr + (Math.floor(p.ph) % p.nfr);
                return p.spr + (Math.floor((p.maxLife - p.life) * p.fps + p.ph) % p.nfr);
            default:
                return p.spr + (Math.floor(p.ph) % p.nfr);
        }
    }

    _drawParticles(ctx, glowPass, haloAlpha) {
        const pool = this.pool;
        const L = this.viewL - 12;
        const R = this.viewR + 12;
        const T = this.viewT - 12;
        const B = this.viewB + 12;
        const A = this.atlas;
        const img = A.canvas;
        const fr = A.frames;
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
            const sprite = p.anim !== A_SQUARE && img;
            if (glowPass) {
                // sprite glow: a soft halo light; squares: a larger additive square
                let a = Math.ceil(ratio * ALPHA_STEPS) / ALPHA_STEPS * haloAlpha;
                if (sprite) {
                    const ls = this._lightSprite(p.color);
                    if (!ls) continue;
                    const r = p.anim === A_LIFE && p.size > 2 ? p.size * 2.2 : 5;
                    a = Math.min(1, a * 1.4);
                    if (a !== lastAlpha) { ctx.globalAlpha = a; lastAlpha = a; }
                    ctx.drawImage(ls, snap(x - r), snap(y - r), r * 2, r * 2);
                    continue;
                }
                let sz = p.shrink ? p.size * ratio : p.size;
                sz = sz * 2 + 1;
                sz = Math.round(sz * 2) * 0.5;
                if (a !== lastAlpha) { ctx.globalAlpha = a; lastAlpha = a; }
                if (p.color !== lastColor) { ctx.fillStyle = p.color; lastColor = p.color; }
                ctx.fillRect(snap(x - sz * 0.5), snap(y - sz * 0.5), sz, sz);
                continue;
            }
            if (sprite) {
                const f = this._frameOf(p) * 4;
                const w = fr[f + 2];
                const h = fr[f + 3];
                let a = 1;
                if (p.fl & F_FADE) a = ratio > 0.4 ? 1 : Math.ceil((ratio / 0.4) * ALPHA_STEPS) / ALPHA_STEPS;
                if (a !== lastAlpha) { ctx.globalAlpha = a; lastAlpha = a; }
                ctx.drawImage(img, fr[f], fr[f + 1], w, h, snap(x - w * 0.25), snap(y - h * 0.25), w * PX, h * PX);
                continue;
            }
            const a = Math.ceil(ratio * ALPHA_STEPS) / ALPHA_STEPS;
            let sz = p.shrink ? p.size * ratio : p.size;
            sz = sz < 0.5 ? 0.5 : Math.round(sz * 2) * 0.5;
            if (a !== lastAlpha) { ctx.globalAlpha = a; lastAlpha = a; }
            if (p.color !== lastColor) { ctx.fillStyle = p.color; lastColor = p.color; }
            if ((p.fl & F_STREAK) && (p.vx !== 0 || p.vy !== 0)) {
                // motion streak: head plus two trailing steps
                const sp = Math.hypot(p.vx, p.vy) || 1;
                const ux = p.vx / sp;
                const uy = p.vy / sp;
                const len = Math.min(3, sp * 0.02);
                ctx.fillRect(snap(x - sz * 0.5), snap(y - sz * 0.5), sz, sz);
                ctx.fillRect(snap(x - ux * len - 0.25), snap(y - uy * len - 0.25), 0.5, 0.5);
                ctx.fillRect(snap(x - ux * len * 2 - 0.25), snap(y - uy * len * 2 - 0.25), 0.5, 0.5);
                continue;
            }
            ctx.fillRect(snap(x - sz * 0.5), snap(y - sz * 0.5), sz, sz);
        }
    }

    /** True when the flame sprites can be drawn (atlas canvas built); otherwise the renderer keeps its own fire. */
    get canDrawFlames() {
        return !!(this.atlas && this.atlas.canvas);
    }

    /**
     * Queues the flames of visible burning tiles and burning roofs into the renderer's y-sorted world pass
     * (WorldPass.add with the drawer `kind`, which calls drawFlame), so a unit or building standing in front
     * of a fire covers it. Tile flames sort near the tile's bottom edge (in front of what stands on the
     * tile, behind the next row); roof flames just in front of their building. Returns the items queued.
     */
    collectFlames(pass, kind) {
        if (!this.canDrawFlames) return 0;
        const w = this._world;
        let n = 0;
        if (w && w.burningTiles && w.burningTiles.size > 0) {
            const ts = w.tileSize || 16;
            const L = this.viewL - ts;
            const R = this.viewR + ts;
            const T = this.viewT - ts;
            const B = this.viewB + 2 * ts;
            for (const tile of w.burningTiles) {
                const px = tile.x * ts;
                const py = tile.y * ts;
                if (px < L || px > R || py < T || py > B) continue;
                pass.add(kind, py + ts * 0.9, null, px, py, Math.min(1, (tile.fireDuration ?? 40) / 30));
                n++;
            }
        }
        const D = this._damaged;
        for (let i = 0; i < this._damagedCount; i++) {
            if (D[i * DSTR + 2] >= 0.3) continue;
            const x = D[i * DSTR];
            const y = D[i * DSTR + 1];
            if (!this.isVisible(x, y, 16)) continue;
            pass.add(kind, D[i * DSTR + 4] + 0.01, null, x, y, -1 - i);
            n++;
        }
        return n;
    }

    /**
     * Draws one flame item of the world pass. a >= 0: the tongues of the burning tile whose top-left is
     * (x, y), a = remaining fuel 0..1 (back-left medium, front-centre large or small when dying, front-right
     * small); a < 0: roof flames of damaged building -a-1 at (x, y).
     */
    drawFlame(ctx, x, y, a) {
        const A = this.atlas;
        if (!A || !A.canvas) return;
        const fr = A.frames;
        const img = A.canvas;
        const S = this._seq;
        const base = Math.floor(this._elapsed * 12);
        ctx.globalAlpha = 1;
        if (a < 0) {
            const i = -1 - a;
            for (let k = 0; k < 2; k++) {
                const seq = k === 0 ? S.flameL : S.flameM;
                const f = (seq + ((base + i * 3 + k * 2) % 6)) * 4;
                const fw = fr[f + 2];
                const fh = fr[f + 3];
                ctx.drawImage(img, fr[f], fr[f + 1], fw, fh, snap(x + (k ? 5 : -3) - fw * 0.25), snap(y + 4 - fh * PX), fw * PX, fh * PX);
            }
            return;
        }
        const ts = this._world?.tileSize || 16;
        const h = hash1(Math.round(x / ts) * 131 + Math.round(y / ts), 7);
        const tongues = a > 0.4 ? 3 : 2;
        for (let k = 0; k < tongues; k++) {
            const seq = k === 1 ? (a > 0.4 ? S.flameL : S.flameM) : k === 0 ? S.flameM : S.flameS;
            const f = (seq + ((base + ((h * 6) | 0) + k * 2) % 6)) * 4;
            const fw = fr[f + 2];
            const fh = fr[f + 3];
            const ox = k === 0 ? 3.5 + h * 2 : k === 1 ? 6 + h * 2 : 10 + h;
            const oy = k === 0 ? 10 : k === 1 ? 14 : 13;
            ctx.drawImage(img, fr[f], fr[f + 1], fw, fh, snap(x + ox - fw * 0.25), snap(y + oy - fh * PX), fw * PX, fh * PX);
        }
    }

    // ------------------------------------------------------------------ render

    /**
     * Ground pass (world transform, after terrain and roads, before anything that stands up): decals,
     * glowing ember beds under burning tiles, meteor target shadows and warning rings.
     */
    renderGround(ctx) {
        const A = this.atlas;
        const l = this.viewL;
        const t = this.viewT;
        const r = this.viewR;
        const b = this.viewB;
        this.decals.render(ctx, A, l, t, r, b);
        const w = this._world;
        if (w && w.burningTiles && w.burningTiles.size > 0 && A.canvas) {
            const ts = w.tileSize || 16;
            const fr = A.frames;
            const f = (this._seq.scorch16 + 2) * 4;
            for (const tile of w.burningTiles) {
                const px = tile.x * ts;
                const py = tile.y * ts;
                if (px > r || py > b || px + ts < l || py + ts < t) continue;
                ctx.drawImage(A.canvas, fr[f], fr[f + 1], 16, 16, px + 4, py + 6, 8, 8);
            }
        }
        // meteor target: growing shadow and a pulsing warning ring (anticipation)
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            const rem = Math.hypot(m.tx - m.x, m.ty - m.y);
            const rad = snap(Math.max(6, Math.min(26, 26 - rem * 0.08)));
            if (!this.isVisible(m.tx, m.ty, rad + 20)) continue;
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
            ctx.fillRect(snap(m.tx - rad), snap(m.ty - rad * 0.3), rad * 2, snap(rad * 0.6));
            ctx.fillRect(snap(m.tx - rad * 0.75), snap(m.ty - rad * 0.5), snap(rad * 1.5), snap(rad));
            const pulse = this.reducedMotion ? 0.6 : 0.45 + 0.35 * Math.sin(m.age * 18);
            ctx.globalAlpha = pulse;
            const rr = rad + 6;
            const n = Math.max(12, Math.min(RING_N, Math.ceil(rr * 2)));
            const stride = RING_N / n;
            ctx.fillStyle = '#ff6b35';
            for (let k = 0; k < n; k++) {
                if ((k & 3) === 3) continue; // dashed
                const idx = (k * stride) | 0;
                ctx.fillRect(snap(m.tx + RING_COS[idx] * rr - 0.5), snap(m.ty + RING_SIN[idx] * rr * 0.6 - 0.5), 1, 1);
            }
        }
        ctx.globalAlpha = 1;
    }

    /**
     * Base pass inside the world transform. Pass deferGlow = true when the caller draws renderGlow (and
     * renderOverlay) itself; otherwise the glow pass and popup texts are drawn here too.
     */
    render(ctx, nightFactor = this.nightFactor, deferGlow = false) {
        const L = this.viewL;
        const R = this.viewR;
        const T = this.viewT;
        const B = this.viewB;

        // Shockwave pixel rings (stepped dots, count from circumference); dust rings are two-tone and squashed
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
            const sy = s.dust ? 0.62 : 1;
            for (let k = 0; k < n; k++) {
                const idx = (k * stride) | 0;
                ctx.fillRect(snap(s.x + RING_COS[idx] * r - h), snap(s.y + RING_SIN[idx] * r * sy - h), dot, dot);
            }
            if (s.dust && ratio > 0.3) {
                ctx.fillStyle = 'rgba(120, 100, 80, 0.6)';
                const r2 = r * 0.9;
                for (let k = 0; k < n; k += 2) {
                    const idx = (k * stride) | 0;
                    ctx.fillRect(snap(s.x + RING_COS[idx] * r2 - 0.5), snap(s.y + RING_SIN[idx] * r2 * sy), 1, 0.5);
                }
            }
        }
        ctx.globalAlpha = 1;

        // Flames over burning tiles and damaged roofs

        // Pooled particles (batched: quantised alpha, state set only on change)
        if (this.activeCount > 0) this._drawParticles(ctx, false, 1);
        ctx.globalAlpha = 1;

        // Falling meteors: rocky core in a fiery coma
        const A = this.atlas;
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
            if (A.canvas) {
                const f = (this._seq.fb16 + (Math.floor(m.age * 20) % 2)) * 4;
                ctx.drawImage(A.canvas, A.frames[f], A.frames[f + 1], 16, 16, snap(m.x - 4 + ux), snap(m.y - 4 + uy), 8, 8);
            }
            const mx = snap(m.x);
            const my = snap(m.y);
            ctx.fillStyle = '#5c3a2e';
            ctx.fillRect(mx - 3, my - 3, 6, 6);
            ctx.fillStyle = '#8d5a44';
            ctx.fillRect(mx - 3, my - 3, 4, 4);
            ctx.fillStyle = '#ffd43b';
            ctx.fillRect(snap(mx + 1 + ux), snap(my + 1 + uy), 2, 2);
            ctx.fillStyle = '#fff8dc';
            ctx.fillRect(snap(mx + 1.5 + ux * 2), snap(my + 1.5 + uy * 2), 1, 1);
        }

        // Pixel melee slash arcs: a white core, a coloured edge and a fading smear behind the sweep
        for (let i = 0; i < this.slashes.length; i++) {
            const s = this.slashes[i];
            if (!this.isVisible(s.x, s.y, s.size + 2)) continue;
            const ratio = Math.max(0, s.life / s.maxLife);
            const sweep = 1.9;
            const prog = 1 - ratio;
            const start = s.angle - sweep * 0.5;
            const span = sweep * Math.min(1, prog * 2.2);
            ctx.globalAlpha = Math.ceil(Math.min(1, ratio * 1.6) * ALPHA_STEPS) / ALPHA_STEPS;
            this._arcDots(ctx, s.x, s.y, s.size + 0.5, start, span, 1, s.color);
            this._arcDots(ctx, s.x, s.y, s.size - 0.5, start + 0.08, span - 0.12, 1, '#ffffff');
            ctx.globalAlpha *= 0.5;
            this._arcDots(ctx, s.x, s.y, s.size - 2, start + 0.2, span * 0.7, 0.5, s.color);
        }
        ctx.globalAlpha = 1;

        // Lightning bolt cores (white pixel steps; halo + afterglow in the glow pass)
        for (let i = 0; i < this.bolts.length; i++) {
            const b = this.bolts[i];
            const a = this._boltAlpha(b);
            if (a <= 0) continue;
            ctx.globalAlpha = a;
            ctx.fillStyle = '#ffffff';
            this._pixelLine(ctx, b.main, b.age < 0.05 ? 0.5 : 1.5, b.age < 0.05 ? 1 : 0.75);
            if (b.age >= 0.05) {
                ctx.fillStyle = '#e0f4ff';
                for (let k = 0; k < b.branches.length; k++) this._pixelLine(ctx, b.branches[k], 1, 0.5);
            }
        }
        ctx.globalAlpha = 1;

        // Hovering metallic UFO saucers with a scanline tractor beam
        const drawUfo = (u) => {
            if (!this.isVisible(u.x, u.y, 40)) return;
            const x = snap(u.x);
            const y = snap(u.y);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
            ctx.fillRect(x - 14, y + 26, 28, 8);
            if (u.beamActive > 0) {
                const k = u.beamActive / 0.45;
                ctx.globalAlpha = 0.35 + 0.3 * k;
                for (let row = 0; row < 28; row += 1) {
                    const wdt = 6 + row * 0.45;
                    ctx.fillStyle = ((row + Math.floor(this._shakeTime * 30)) % 4) < 2 ? '#72efdd' : '#b8fff5';
                    ctx.fillRect(snap(x - wdt), y + 4 + row, snap(wdt * 2), 1);
                }
                ctx.globalAlpha = 0.85 * k;
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(x - 1.5, y + 4, 3, 28);
                ctx.globalAlpha = 1;
            }
            ctx.fillStyle = '#2b2d42';
            ctx.fillRect(x - 16, y - 3, 32, 8);
            ctx.fillStyle = '#adb5bd';
            ctx.fillRect(x - 14, y - 2, 28, 5);
            ctx.fillStyle = '#dee2e6';
            ctx.fillRect(x - 12, y - 2, 20, 1.5);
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

        // Projectiles: arrows with a fletching streak, tumbling stones, smoking cannonballs, plasma bolts
        for (let i = 0; i < this.projectiles.length; i++) {
            const p = this.projectiles[i];
            const prog = 1 - Math.max(0, p.life / p.maxLife);
            if (p.kind === 'plasma') {
                // a fast glowing bolt with a fading trail
                const hx = p.x1 + (p.x2 - p.x1) * prog;
                const hy = p.y1 + (p.y2 - p.y1) * prog;
                const dx = p.x2 - p.x1;
                const dy = p.y2 - p.y1;
                const d = Math.hypot(dx, dy) || 1;
                ctx.fillStyle = '#72efdd';
                for (let k = 1; k <= 6; k++) {
                    ctx.globalAlpha = 1 - k * 0.14;
                    ctx.fillRect(snap(hx - (dx / d) * k * 2 - 0.5), snap(hy - (dy / d) * k * 2 - 0.5), 1, 1);
                }
                ctx.globalAlpha = 1;
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(snap(hx - 1), snap(hy - 1), 2, 2);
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
                ctx.fillStyle = '#ffffff';
                ctx.globalAlpha = 0.35;
                for (let k = 6; k <= 10; k++) ctx.fillRect(snap(px - ux * k - 0.25), snap(py - uy * k - 0.25), 0.5, 0.5);
                ctx.globalAlpha = 1;
                ctx.fillStyle = '#c9a27a';
                for (let k = 1; k <= 5; k++) ctx.fillRect(snap(px - ux * k - 0.25), snap(py - uy * k - 0.25), 1, 1);
                ctx.fillStyle = '#e9ecef';
                ctx.fillRect(snap(px - 0.75), snap(py - 0.75), 1.5, 1.5);
                ctx.fillStyle = '#ff595e';
                ctx.fillRect(snap(px - ux * 6 - 0.5), snap(py - uy * 6 - 0.5), 1, 1);
            } else {
                const arc = p.kind === 'stone' ? Math.sin(prog * Math.PI) * 18 : Math.sin(prog * Math.PI) * 6;
                const py = p.y1 + (p.y2 - p.y1) * prog - arc;
                const x = snap(px);
                const y = snap(py);
                if (p.kind === 'stone' && A.canvas) {
                    const f = (this._chunk.rock + (Math.floor(prog * 8) & 3)) * 4;
                    ctx.drawImage(A.canvas, A.frames[f], A.frames[f + 1], 4, 4, x - 1, y - 1, 2, 2);
                    // ground shadow of the lob
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
                    ctx.fillRect(x - 1, snap(p.y1 + (p.y2 - p.y1) * prog), 2, 0.5);
                    continue;
                }
                ctx.fillStyle = p.kind === 'cannon' ? '#2b2b33' : '#ced4da';
                ctx.fillRect(x - 2, y - 1.5, 4, 3);
                ctx.fillRect(x - 1.5, y - 2, 3, 4);
                ctx.fillStyle = p.kind === 'cannon' ? '#6c6c78' : '#f8f9fa';
                ctx.fillRect(x - 1, y - 1.5, 1, 1);
            }
        }

        // Divine vertical light pillars: banded coloured column with a bright core (glow in the glow pass)
        for (let i = 0; i < this.pillars.length; i++) {
            const pl = this.pillars[i];
            if (pl.x < L - pl.width || pl.x > R + pl.width || pl.y < T || pl.y - 264 > B) continue;
            const a = Math.max(0, pl.life / pl.maxLife);
            const grow = Math.min(1, (1 - a) * 6); // shoots down from the sky first
            const hw = snap(pl.width * (0.4 + 0.6 * a) * 0.5);
            const top = snap(pl.y - 260);
            const hgt = snap(264 * grow);
            ctx.globalAlpha = (Math.ceil(a * ALPHA_STEPS) / ALPHA_STEPS) * 0.3;
            ctx.fillStyle = pl.color;
            ctx.fillRect(snap(pl.x) - hw - 1, top, hw * 2 + 2, hgt);
            ctx.globalAlpha = (Math.ceil(a * ALPHA_STEPS) / ALPHA_STEPS) * 0.42;
            ctx.fillRect(snap(pl.x) - hw, top, hw * 2, hgt);
            ctx.globalAlpha = a * 0.6;
            ctx.fillStyle = '#ffffff';
            const cw = snap(hw * 0.35) || 0.5;
            ctx.fillRect(snap(pl.x) - cw, top, cw * 2, hgt - 2);
            // ground splash of light
            ctx.globalAlpha = a * 0.5;
            ctx.fillStyle = pl.color;
            ctx.fillRect(snap(pl.x) - hw * 1.6, snap(pl.y - 1), hw * 3.2, 2);
        }
        ctx.globalAlpha = 1;

        // Weather over everything that stands (rain streaks, snow, wind-blown leaves)
        this.weather.render(ctx, A, L, T, R, B);

        if (!deferGlow) {
            this.renderGlow(ctx, nightFactor);
            this.renderOverlay(ctx);
        }
    }

    /** Drifting cloud shadows and rain-cell clouds (world transform, after the entities). */
    renderClouds(ctx) {
        this.weather.renderClouds(ctx, this.viewL, this.viewT, this.viewR, this.viewB);
    }

    /** Light-map ambient for a night factor and the weather (r, g, b in 0..1). */
    ambientLight(nightFactor = this.nightFactor) {
        const n = clamp01(nightFactor);
        const amb = this._ambient;
        // night: deep blue; dusk / dawn (low n): warm amber
        const nightC = NIGHT_AMBIENT;
        const duskC = DUSK_AMBIENT;
        const dusk = n > 0 && n < 0.5 ? Math.sin((n / 0.5) * Math.PI) * 0.6 : 0;
        for (let k = 0; k < 3; k++) {
            let v = 1 + (nightC[k] - 1) * n;
            v = v * (1 - dusk) + Math.min(v, duskC[k]) * dusk;
            amb[k] = v;
        }
        const oc = this.weather.overcast;
        if (oc > 0.01) {
            amb[0] *= 1 - 0.3 * oc;
            amb[1] *= 1 - 0.27 * oc;
            amb[2] *= 1 - 0.2 * oc;
        }
        return amb;
    }

    /** Collects this frame's lights into the light map. */
    _collectLights(nightFactor) {
        const LM = this.lightMap;
        const night = clamp01(nightFactor);
        const w = this._world;
        const ts = w?.tileSize || 16;
        // big transient lights first (they matter most), then buildings, fires, lava, glowing particles:
        // when the cap is reached the many small particle lights are the ones dropped
        for (let i = 0; i < this.flashes.length; i++) {
            const f = this.flashes[i];
            const k = Math.max(0, f.life / f.maxLife);
            LM.add(f.x, f.y, f.paced ? f.radius * 1.5 : f.radius, f.rgb[0], f.rgb[1], f.rgb[2], k * 1.6);
        }
        // lightning: one light for all paced strikes (the brightest, not the sum), decaying smoothly
        let boltI = 0;
        let boltX = 0;
        let boltY = 0;
        for (let i = 0; i < this.bolts.length; i++) {
            const b = this.bolts[i];
            if (!b.lit) continue;
            const k = Math.max(0, b.life / b.maxLife);
            const I = 1.8 * k * k;
            if (I > boltI) {
                boltI = I;
                boltX = b.x;
                boltY = b.y;
            }
        }
        if (boltI > 0.01) LM.add(boltX, boltY - 40, 150, 190, 220, 255, boltI);
        for (let i = 0; i < MAX_FX; i++) {
            const f = this.fx[i];
            if (!f.active) continue;
            const k = 1 - f.t / f.dur;
            if (f.type === FX_LIGHT) {
                const tt = f.t - f.b; // b = start delay of a booked pulse
                if (tt < 0) continue;
                const kl = 1 - tt / Math.max(1e-3, f.dur - f.b);
                LM.add(f.x, f.y, f.a, f.r, f.g, f.bl, this._isBigLight(f.a) ? kl * (f.a > 100 ? 1.4 : 1) : kl * this._flick(i));
            }
            else if (f.type === FX_NOVA) LM.add(f.x, f.y - 40, 120, 255, 140, 60, k);
            else if (f.type === FX_SMOKE && f.a >= 1) LM.add(f.x, f.y, 34, 255, 110, 40, k * 0.9 * this._flick(i * 3));
        }
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            LM.add(m.x, m.y, 70, 255, 150, 60, 1.2);
            LM.add(m.tx, m.ty, 30, 255, 90, 40, Math.min(1, m.age * 1.2));
        }
        const ufoLight = (u) => {
            LM.add(u.x, u.y, 30, 120, 240, 220, 0.6);
            if (u.beamActive > 0) LM.add(u.x, u.y + 26, 44, 114, 239, 221, u.beamActive / 0.45 * 1.2);
        };
        for (let i = 0; i < this.ufos.length; i++) ufoLight(this.ufos[i]);
        for (let i = 0; i < this._simUfos.length; i++) ufoLight(this._simUfos[i]);
        for (let i = 0; i < this.pillars.length; i++) {
            const p = this.pillars[i];
            LM.add(p.x, p.y - 10, p.width * 3 + 20, p.rgb[0], p.rgb[1], p.rgb[2], Math.max(0, p.life / p.maxLife) * 1.3);
        }
        for (let i = 0; i < this.projectiles.length; i++) {
            const p = this.projectiles[i];
            if (p.kind !== 'plasma' && p.kind !== 'cannon') continue;
            const prog = 1 - Math.max(0, p.life / p.maxLife);
            LM.add(p.x1 + (p.x2 - p.x1) * prog, p.y1 + (p.y2 - p.y1) * prog, 16, p.kind === 'plasma' ? 114 : 255, p.kind === 'plasma' ? 239 : 150, p.kind === 'plasma' ? 221 : 60, 0.8);
        }
        // buildings at night: windows, campfires, forges, reactors
        if (night > 0.05) {
            const BL = this._bldLights;
            for (let i = 0; i < this._bldLightCount; i++) {
                const o = i * 6;
                const spec = this._bldLightKinds[i];
                const f = BL[o + 5] ? this._flick(i * 13) : 1;
                if (spec) LM.add(BL[o], BL[o + 1], BL[o + 2], spec[1], spec[2], spec[3], BL[o + 4] * night * f);
                else LM.add(BL[o], BL[o + 1], BL[o + 2], WINDOW_LIGHT[0], WINDOW_LIGHT[1], WINDOW_LIGHT[2], BL[o + 4] * night);
            }
        }
        // torches carried by people out after dark (the renderer lists them)
        if (night > 0.2 && this.torches) {
            for (let i = 0; i < this.torches.length; i += 2) LM.add(this.torches[i], this.torches[i + 1] - 7, 27, 255, 176, 92, 0.8 * night * this._flick(i * 5 + 3));
        }
        // burning tiles and lava (stride when there are many on screen)
        if (w && w.burningTiles && w.burningTiles.size > 0) {
            const many = w.burningTiles.size > 90;
            for (const tile of w.burningTiles) {
                if (many && ((tile.x + tile.y) & 1)) continue;
                LM.add((tile.x + 0.5) * ts, (tile.y + 0.4) * ts, many ? 44 : 36, 255, 130, 45, (many ? 0.7 : 0.6) * this._flick(tile.x * 7 + tile.y));
            }
        }
        if (w && w.lavaTiles && w.lavaTiles.size > 0) {
            const many = w.lavaTiles.size > 90;
            for (const tile of w.lavaTiles) {
                if (many && ((tile.x + tile.y) & 1)) continue;
                LM.add((tile.x + 0.5) * ts, (tile.y + 0.5) * ts, many ? 34 : 26, 255, 100, 30, 0.75);
            }
        }
        // glowing particles (fireballs, flames, magic): only the brighter sprite ones
        if (this.activeCount > 0) {
            const pool = this.pool;
            for (let i = 0; i < this.maxParticles; i++) {
                const p = pool[i];
                if (!p.active || !(p.fl & F_LIGHT)) continue;
                const k = p.life / p.maxLife;
                const big = p.anim === A_LIFE && p.size > 2;
                const c = this._rgbOf(p.color);
                LM.add(p.x, p.y, big ? p.size * 6 : 12, c[0], c[1], c[2], (big ? 1.2 : 0.55) * k);
            }
        }
    }

    /** Light flicker factor (1 under reduced motion). */
    _flick(seed) {
        return this.reducedMotion ? 1 : 0.86 + 0.14 * valueNoise(this._elapsed * 9 + seed, 5);
    }

    _rgbOf(color) {
        let c = this._tintCache.get(color);
        if (!c) {
            c = parseHex(color) || [255, 220, 160];
            if (this._tintCache.size > 64) this._tintCache.clear();
            this._tintCache.set(color, c);
        }
        return c;
    }

    /**
     * Night light map + mist (world transform, after everything that the night should darken). The
     * ambient follows the night factor (blue night, amber dusk) and storms (grey). Returns true when the
     * light map was drawn (the caller then skips its flat night tint).
     */
    renderLight(ctx, nightFactor = this.nightFactor) {
        const L = this.viewL;
        const T = this.viewT;
        const R = this.viewR;
        const B = this.viewB;
        this.weather.renderFog(ctx, L, T, R, B);
        const amb = this.ambientLight(nightFactor);
        const active = nightFactor > 0.02 || this.weather.overcast > 0.05;
        // margin: covers the edges while the screen shakes (shake is in screen px, the light map in world px)
        const m = 32 + Math.ceil(Math.max(Math.abs(this.shakeX), Math.abs(this.shakeY), this.shakeIntensity) / this._viewZoom);
        this.lightMap.begin(L - m, T - m, R + m, B + m, amb, active, this.quality);
        if (!active) return false;
        this._collectLights(nightFactor);
        return this.lightMap.render(ctx);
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
        const n = Math.max(3, Math.ceil(span * r * 1.4));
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
     * flame and fire-tile glow, meteor heat, lightning halo + afterglow, plasma, UFO beams and pillar
     * cores. Brighter at night.
     */
    renderGlow(ctx, nightFactor = this.nightFactor) {
        const w = this._world;
        const hasFire = !!(w && w.burningTiles && w.burningTiles.size > 0);
        const hasWork = this.flashes.length > 0 || this.activeCount > 0 || this.bolts.length > 0 || this.meteors.length > 0
            || this.pillars.length > 0 || this.ufos.length > 0 || this._simUfos.length > 0 || this.projectiles.length > 0 || hasFire;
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

        // Fire tiles: a warm halo above each visible burning tile
        if (hasFire) {
            const sprite = this._lightSprite('#ff8a2a');
            if (sprite) {
                const ts = w.tileSize || 16;
                ctx.globalAlpha = (0.08 + 0.17 * night) * dim;
                for (const tile of w.burningTiles) {
                    const x = (tile.x + 0.5) * ts;
                    const y = (tile.y + 0.3) * ts;
                    if (!this.isVisible(x, y, 16)) continue;
                    ctx.drawImage(sprite, snap(x - 14), snap(y - 14), 28, 28);
                }
            }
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
            this._pixelLine(ctx, b.main, 3.5, 2);
            for (let k = 0; k < b.branches.length; k++) this._pixelLine(ctx, b.branches[k], 2, 2);
        }

        // Plasma bolts and cannon fuse glow
        for (let i = 0; i < this.projectiles.length; i++) {
            const p = this.projectiles[i];
            const prog = 1 - Math.max(0, p.life / p.maxLife);
            if (p.kind === 'plasma') {
                ctx.globalAlpha = (0.7 + 0.3 * night) * dim;
                ctx.fillStyle = '#72efdd';
                const hx = p.x1 + (p.x2 - p.x1) * prog;
                const hy = p.y1 + (p.y2 - p.y1) * prog;
                ctx.fillRect(snap(hx - 2.5), snap(hy - 2.5), 5, 5);
            } else if (p.kind === 'cannon') {
                const px = p.x1 + (p.x2 - p.x1) * prog;
                const py = p.y1 + (p.y2 - p.y1) * prog - Math.sin(prog * Math.PI) * 6;
                ctx.globalAlpha = 0.35 + 0.3 * night;
                ctx.fillStyle = '#ff7b00';
                ctx.fillRect(snap(px - 3), snap(py - 3), 6, 6);
            }
        }

        // UFO beams
        const drawUfoBeam = (u) => {
            if (u.beamActive <= 0 || !this.isVisible(u.x, u.y, 40)) return;
            ctx.globalAlpha = (u.beamActive / 0.45) * (0.35 + 0.35 * night);
            ctx.fillStyle = '#72efdd';
            ctx.fillRect(snap(u.x) - 6, snap(u.y) + 4, 12, 30);
            ctx.fillRect(snap(u.x) - 10, snap(u.y) + 28, 20, 4);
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

    /** Floating popup texts (world transform, after the light map so they stay readable at night). */
    renderOverlay(ctx) {
        if (this.texts.length === 0) return;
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
            // nudged clear of the village labels
            if (avoid) {
                for (let j = 0; j < avoid.length; j++) {
                    const r = avoid[j];
                    if (x >= r.x0 - 14 && x <= r.x1 + 14 && y >= r.y0 && y <= r.y1 + 10) y = snap(r.y0 - 3);
                }
            }
            ctx.globalAlpha = Math.max(0, Math.min(1, (t.life / t.maxLife) * 1.4));
            ctx.strokeText(t.text, x, y);
            ctx.fillStyle = t.color;
            ctx.fillText(t.text, x, y);
        }
        ctx.globalAlpha = 1;
    }

    _vignetteFor(w, h) {
        const key = `${w | 0}x${h | 0}`;
        if (this._vignetteKey === key) return this._vignette;
        this._vignetteKey = key;
        this._vignette = null;
        const c = makeCanvas(Math.max(1, w | 0), Math.max(1, h | 0));
        if (!c) return null;
        try {
            const g = c.getContext('2d');
            const r = Math.hypot(w, h) * 0.5;
            const grad = g.createRadialGradient(w / 2, h / 2, r * 0.45, w / 2, h / 2, r);
            grad.addColorStop(0, 'rgba(5, 8, 20, 0)');
            grad.addColorStop(1, 'rgba(5, 8, 20, 1)');
            g.fillStyle = grad;
            g.fillRect(0, 0, w, h);
            this._vignette = c;
        } catch {
            this._vignette = null;
        }
        return this._vignette;
    }

    /**
     * Screen-space pass after the world: a subtle season grade (cool winter, warm autumn, soft spring),
     * a storm dim, the night vignette and the full-screen flash overlay.
     */
    renderScreen(ctx, width, height) {
        const sh = this.weather.share;
        const night = this.nightFactor;
        // season grade: blended tint, cached css (no string per frame unless it changes)
        const gr = 255 * (sh.winter * 0.72 + sh.autumn * 1 + sh.spring * 1 + sh.summer * 1);
        const gg = 255 * (sh.winter * 0.84 + sh.autumn * 0.66 + sh.spring * 0.8 + sh.summer * 0.93);
        const gb = 255 * (sh.winter * 1 + sh.autumn * 0.36 + sh.spring * 0.88 + sh.summer * 0.66);
        const ga = 0.035 + 0.025 * sh.winter + 0.015 * sh.autumn + 0.06 * this.weather.overcast;
        const key = ((gr >> 3) << 20) | ((gg >> 3) << 12) | ((gb >> 3) << 4) | Math.min(15, Math.round(ga * 100));
        if (key !== this._gradeKey) {
            this._gradeKey = key;
            this._gradeCss = `rgb(${gr | 0},${gg | 0},${gb | 0})`;
        }
        ctx.globalAlpha = ga;
        ctx.fillStyle = this._gradeCss;
        ctx.fillRect(0, 0, width, height);
        const vig = 0.42 * night + 0.18 * this.weather.overcast;
        if (vig > 0.02) {
            const v = this._vignetteFor(width, height);
            if (v) {
                ctx.globalAlpha = Math.min(0.6, vig);
                ctx.drawImage(v, 0, 0, width, height);
            }
        }
        ctx.globalAlpha = 1;
        const f = this.screenFlash;
        if (!(f.alpha > 0.004)) return;
        ctx.globalAlpha = f.alpha;
        ctx.fillStyle = f.color;
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = 1;
    }
}
