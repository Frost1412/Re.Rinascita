// VFX overhaul (js/vfx.js + js/vfx/*): sprite atlas, pools and caps of the new sequences, ground decals
// (fade + cap), night light map (culling + cap), weather (quality / reduced-motion scaling, season and
// biome), life emitters budget, no allocation growth, photosensitivity caps, and the rule that VFX never
// touches the simulation RNG. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { ParticleSystem, MAX_FX, MAX_DECALS, MAX_LIGHTS, LIFE_MAX_PER_FRAME } from '../js/vfx.js';
import { buildVfxAtlas, PUFF_TONE_IDS, PUFF_SIZES } from '../js/vfx/pixelSprites.js';
import { DecalLayer } from '../js/vfx/decals.js';
import { LightMap, lightFalloff, srgbToLinear } from '../js/vfx/lightMap.js';
import { Weather, MAX_DROPS, DROP_SNOW, DROP_RAIN } from '../js/vfx/weather.js';
import { setSimRandomOverride } from '../js/simContext.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { GodPowers } from '../js/godPowers.js';
import { SaveManager } from '../js/saveManager.js';
import { Engine } from '../js/engine.js';
import { WorldPass } from '../js/render/worldPass.js';

const VIEW = [0, 0, 640, 360];

function viewed(max = 1200) {
    const vfx = new ParticleSystem(max);
    vfx.setView(...VIEW);
    return vfx;
}

function drain(vfx, seconds = 5, dt = 0.05) {
    for (let t = 0; t < seconds; t += dt) vfx.update(dt);
}

/** Seeded Math.random for the duration of fn (VFX code uses Math.random only). */
function withSeed(seed, fn) {
    const orig = Math.random;
    let a = seed >>> 0;
    Math.random = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    try {
        return fn();
    } finally {
        Math.random = orig;
    }
}

function stubCtx() {
    const calls = { fillRect: 0, drawImage: 0, text: 0 };
    return {
        calls,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        imageSmoothingEnabled: false,
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        lineJoin: 'miter',
        fillRect() { calls.fillRect++; },
        drawImage() { calls.drawImage++; },
        strokeText() { calls.text++; },
        fillText() { calls.text++; },
    };
}

/** Minimal read-only world: a grass plain (season and tile type configurable). */
function fakeWorld({ season = 'summer', type = 'grass', burning = 0 } = {}) {
    const tiles = new Map();
    const tile = (x, y) => {
        const k = x * 4096 + y;
        let t = tiles.get(k);
        if (!t) {
            t = { x, y, type, zoneOwner: null, resource: null, isWater: () => type === 'shallow_water' || type === 'deep_water' };
            tiles.set(k, t);
        }
        return t;
    };
    const burningTiles = new Set();
    for (let i = 0; i < burning; i++) burningTiles.add(Object.assign(tile(5 + (i % 10), 5 + Math.floor(i / 10)), { fireDuration: 40 }));
    return {
        tileSize: 16,
        pixelWidth: 1920,
        pixelHeight: 1920,
        wind: { x: 0.6, y: 0.2 },
        burningTiles,
        lavaTiles: new Set(),
        getTile: tile,
        getEffectiveSeason: () => season,
    };
}

/** Fake AI: a village of houses and a crowd of workers swinging at a tree. */
/**
 * Mean relative luminance (WCAG, linear) of a 10-degree field of view centred on (cx, cy), as the night
 * frame would show a white world: the light map (ambient + lights, clamped), the additive flash glow, then
 * the full-screen flash overlay. field = world px of the field (341 x 256 CSS px / zoom).
 */
function fieldLuma(vfx, cx, cy, fw, fh, night = 1) {
    const LM = vfx.lightMap;
    LM.begin(vfx.viewL, vfx.viewT, vfx.viewR, vfx.viewB, vfx.ambientLight(night), true, 1);
    vfx._collectLights(night);
    const gain = (0.5 + 0.7 * night) * (vfx.reducedMotion ? 0.6 : 1);
    const sfa = vfx.screenFlash.alpha > 0.004 ? vfx.screenFlash.alpha : 0;
    const px = [0, 0, 0];
    const NX = 16;
    const NY = 12;
    let sum = 0;
    for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
            const x = cx - fw / 2 + ((i + 0.5) * fw) / NX;
            const y = cy - fh / 2 + ((j + 0.5) * fh) / NY;
            LM.sample(x, y, px);
            for (const f of vfx.flashes) {
                const d = Math.hypot(x - f.x, y - f.y) / f.radius;
                if (d >= 1) continue;
                const ratio = Math.max(0, f.life / f.maxLife);
                const a = Math.min(1, ratio * ratio * gain) * lightFalloff(d, 5);
                px[0] += (a * f.rgb[0]) / 255;
                px[1] += (a * f.rgb[1]) / 255;
                px[2] += (a * f.rgb[2]) / 255;
            }
            const c = px.map((v) => Math.min(1, v) * (1 - sfa) + sfa);
            sum += 0.2126 * srgbToLinear(c[0]) + 0.7152 * srgbToLinear(c[1]) + 0.0722 * srgbToLinear(c[2]);
        }
    }
    return sum / (NX * NY);
}

/** Flashes in a luminance series: rises of >= 0.1 from the last low (each followed by a fall); max per 1 s. */
function flashRate(series, dt) {
    const rises = [];
    let lo = series[0];
    let hi = series[0];
    let dir = 0;
    for (let i = 1; i < series.length; i++) {
        const v = series[i];
        if (dir >= 0) {
            hi = Math.max(hi, v);
            if (hi - v >= 0.1) {
                dir = -1;
                lo = v;
            }
        }
        if (dir <= 0) {
            lo = Math.min(lo, v);
            if (v - lo >= 0.1) {
                rises.push(i * dt);
                dir = 1;
                hi = v;
            }
        }
    }
    let maxIn1s = 0;
    for (let a = 0; a < rises.length; a++) {
        let n = 0;
        for (let b = a; b < rises.length && rises[b] - rises[a] < 1; b++) n++;
        maxIn1s = Math.max(maxIn1s, n);
    }
    return { flashes: rises.length, maxIn1s };
}

function fakeAi(workers = 40) {
    const buildings = [];
    for (let i = 0; i < 12; i++) {
        buildings.push({ id: i + 1, type: i % 4 === 0 ? 'campfire' : 'house', x: 4 + (i % 6) * 3, y: 4 + Math.floor(i / 6) * 3, w: 2, constructed: true, ruined: false, hp: i === 3 ? 10 : 100, maxHp: 100 });
    }
    const village = { id: 1, name: 'Testvale', kingdomName: 'Testland', race: 'human', centerX: 10, centerY: 8, population: 30, buildings };
    const entities = [];
    for (let i = 0; i < workers; i++) {
        entities.push({ id: i + 1, x: 3 + (i % 20), y: 12 + Math.floor(i / 20), state: i % 2 ? 'gather' : 'build', path: null, facing: 1, race: 'human', target: { x: 3.6 + (i % 20), y: 12 + Math.floor(i / 20), resourceType: i % 3 ? 'wood' : 'stone' } });
    }
    return { villages: [village], entities, vessels: [] };
}

export default (test) => {
    console.log('\n=== VFX OVERHAUL ===');

    test('VFX atlas: procedural pixel sprites build headless and every sequence the engine uses resolves', () => {
        const a = buildVfxAtlas();
        assert.ok(a.count > 300, `frames ${a.count}`);
        assert.equal(a.frames.length, a.count * 4);
        for (let i = 0; i < a.count; i++) {
            assert.ok(a.frames[i * 4 + 2] > 0 && a.frames[i * 4 + 3] > 0, `frame ${i} has a size`);
            assert.ok(a.frames[i * 4] + a.frames[i * 4 + 2] <= a.width, 'inside the sheet');
        }
        const vfx = new ParticleSystem(50);
        for (const [k, v] of Object.entries(vfx._seq)) assert.ok(v >= 0, `sequence ${k} resolves`);
        for (const group of [vfx._chunk, vfx._chip, vfx._drop, vfx._droplet, vfx._leaf, vfx._splat]) {
            for (const [k, v] of Object.entries(group)) assert.ok(v >= 0, `sequence ${k} resolves`);
        }
        for (const t of Object.values(vfx._glyph)) for (const [k, v] of Object.entries(t)) assert.ok(v >= 0, `glyph ${k}`);
        assert.equal(vfx._puff.length, PUFF_TONE_IDS.length * PUFF_SIZES.length * 4);
        assert.ok(vfx._puff.every((f) => f >= 0), 'every puff tone, size and fade has a frame');
    });

    test('VFX new sequences: caps hold under spam and everything drains (fx, decals, particles)', () => {
        const vfx = viewed(1200);
        withSeed(7, () => {
            for (let i = 0; i < 60; i++) {
                const x = 100 + (i % 12) * 30;
                vfx.spawnDeath(x, 120, i % 3 ? 'human' : 'zombie', i % 7 === 0, true, true);
                vfx.spawnBlessing(x, 200, 30, ['heal', 'inspire', 'crown', 'peace', 'paint'][i % 5]);
                vfx.spawnQuake(x, 150, 60);
                vfx.spawnEraUp(x, 220);
                vfx.spawnWarDeclared(x, 180);
                vfx.spawnPlagueSpores(x, 260, 20);
                vfx.spawnRainDrops(x, 100, 30, i % 2 === 0);
                if (i % 10 === 0) vfx.spawnNova(320, 180, 96);
                if (i % 6 === 0) vfx.spawnMeteor(200 + i, 150, () => {});
                vfx.update(0.016);
                assert.ok(vfx.fxCount <= MAX_FX, `fx ${vfx.fxCount}`);
                assert.ok(vfx.decals.count <= MAX_DECALS, `decals ${vfx.decals.count}`);
                assert.ok(vfx.activeCount <= vfx.maxParticles);
                assert.ok(vfx.shockwaves.length <= 24 && vfx.pillars.length <= 12 && vfx.flashes.length <= 24);
            }
            drain(vfx, 14);
        });
        assert.equal(vfx.fxCount, 0, 'sequences end');
        assert.equal(vfx.activeCount, 0, 'particles end');
        assert.equal(vfx.meteors.length, 0);
        drain(vfx, 100, 0.5);
        assert.equal(vfx.decals.count, 0, 'decals fade out');
    });

    test('VFX new sequences are culled off-view (nothing spawned, only persistent ground marks)', () => {
        const vfx = viewed(600);
        vfx.spawnDeath(5000, 5000, 'human', true, true, true);
        vfx.spawnBlessing(5000, 5000, 30, 'crown');
        vfx.spawnQuake(5000, 5000, 60);
        vfx.spawnEraUp(5000, 5000);
        vfx.spawnWarDeclared(5000, 5000);
        vfx.spawnCoronation(5000, 5000);
        vfx.spawnNova(5000, 5000, 96);
        assert.equal(vfx.activeCount, 0);
        assert.equal(vfx.fxCount, 0);
        assert.equal(vfx.pillars.length + vfx.shockwaves.length + vfx.flashes.length, 0);
        // the nova's crater stays on the ground for when the camera pans there
        assert.ok(vfx.decals.count > 0);
    });

    test('VFX drag tools keep one effect sequence per brushed area (no fx churn while dragging)', () => {
        const vfx = viewed(1200);
        for (let i = 0; i < 40; i++) {
            vfx.spawnBlessing(200 + i * 0.5, 200, 40, 'heal');
            vfx.spawnPlagueSpores(300, 120 + i * 0.5, 30);
            vfx.update(1 / 60);
        }
        // heal: one column + one light; plague: one miasma cloud
        assert.ok(vfx.fxCount <= 3, `fx ${vfx.fxCount}`);
    });

    test('VFX decal layer: refreshes in place, caps, fades with quantised alpha, culls', () => {
        const d = new DecalLayer(8);
        d.add(1, 10, 10, 5);
        d.add(1, 10.5, 10, 5);
        assert.equal(d.count, 1, 'same frame at the same spot refreshes');
        for (let i = 0; i < 30; i++) d.add(2, i * 40, 0, 1 + i);
        assert.equal(d.count, 8, 'capped');
        assert.ok(d.slots.every((s) => s.life >= 1), 'the entries closest to expiring were replaced');

        const atlas = { canvas: {}, frames: new Int16Array([0, 0, 16, 16, 0, 0, 16, 16, 0, 0, 16, 16]) };
        const e = new DecalLayer(4);
        e.add(1, 100, 100, 10);
        const ctx = stubCtx();
        assert.equal(e.render(ctx, atlas, 0, 0, 640, 360), 1);
        assert.equal(e.render(ctx, atlas, 1000, 1000, 1640, 1360), 0, 'off-view decals are not drawn');
        const alphas = [];
        const spy = { ...stubCtx(), set globalAlpha(v) { alphas.push(v); }, get globalAlpha() { return 1; } };
        for (let t = 0; t < 10; t += 0.5) {
            e.render(spy, atlas, 0, 0, 640, 360);
            e.update(0.5);
        }
        const drawn = alphas.filter((a) => a !== 1);
        assert.ok(drawn.length > 0, 'fades in its last part');
        for (let i = 1; i < drawn.length; i++) assert.ok(drawn[i] <= drawn[i - 1] + 1e-9, 'alpha only falls');
        assert.ok(drawn.every((a) => Math.abs(a * 5 - Math.round(a * 5)) < 1e-9), 'quantised steps');
        assert.equal(e.count, 0, 'expired');
        assert.equal(e.render(ctx, { frames: atlas.frames, canvas: null }, 0, 0, 640, 360), 0, 'headless draws nothing');
    });

    test('VFX light map: culls to the view, caps with a drop counter, skips the pass by day', () => {
        const lm = new LightMap(5);
        lm.begin(0, 0, 640, 360, [0.4, 0.45, 0.7], true, 1);
        assert.equal(lm.add(100, 100, 30, 255, 200, 100, 1), true);
        assert.equal(lm.add(-200, 100, 30, 255, 200, 100, 1), false, 'outside the view');
        assert.equal(lm.add(660, 100, 30, 255, 200, 100, 1), true, 'its radius reaches into the view');
        assert.equal(lm.add(100, 100, 30, 255, 200, 100, 0), false, 'zero intensity');
        for (let i = 0; i < 10; i++) lm.add(200, 200, 20, 255, 255, 255, 1);
        assert.equal(lm.count, 5);
        assert.equal(lm.dropped, 7);
        const ref = lm.data;
        lm.begin(0, 0, 640, 360, [1, 1, 1], false, 1);
        assert.equal(lm.count, 0, 'reset per frame');
        assert.equal(lm.data, ref, 'no reallocation');
        assert.equal(lm.render(stubCtx()), false, 'inactive by day');
        assert.ok(lm.texelFor(640) >= 1 && 640 / lm.texelFor(640) <= 480);
        lm.quality = 0.5;
        assert.ok(2000 / lm.texelFor(2000) <= 240, 'coarser texels at low quality');

        // the particle system feeds it: burning tiles and windows at night, nothing for an idle day
        const vfx = viewed(400);
        const world = fakeWorld({ burning: 12 });
        vfx.updateAmbient(0.5, world, fakeAi(0), 1, 100);
        const ctx = stubCtx();
        vfx.renderLight(ctx, 1);
        assert.ok(vfx.lightMap.count >= 12, `lights ${vfx.lightMap.count}`);
        assert.ok(vfx.lightMap.count <= MAX_LIGHTS);
        assert.equal(ctx.globalCompositeOperation, 'source-over');
        const day = viewed(400);
        day.updateAmbient(0.5, fakeWorld(), fakeAi(0), 0, 10);
        assert.equal(day.renderLight(stubCtx(), 0), false, 'clear day: no light-map pass');
    });

    test('VFX weather: drop counts scale with quality and reduced motion; snow in winter, none on sand', () => {
        const run = (q, rm, season = 'summer', type = 'grass') => withSeed(11, () => {
            const w = new Weather();
            w.force('rain', 1);
            w.precip = 1;
            const world = fakeWorld({ season, type });
            const ps = { _weatherSplash() {} };
            for (let i = 0; i < 120; i++) w.update(1 / 60, world, 0, 0, 640, 360, ps, q, rm, 0);
            return w;
        });
        const full = run(1, false);
        const half = run(0.5, false);
        const calm = run(1, true);
        assert.ok(full.n > 40, `drops ${full.n}`);
        assert.ok(full.n <= MAX_DROPS);
        const r = half.n / full.n;
        assert.ok(r > 0.3 && r < 0.7, `quality 0.5 ratio ${r.toFixed(2)}`);
        const rr = calm.n / full.n;
        assert.ok(rr > 0.3 && rr < 0.7, `reduced motion ratio ${rr.toFixed(2)}`);
        let rain = 0;
        for (let i = 0; i < full.n; i++) if (full.drops[i * 7 + 5] === DROP_RAIN) rain++;
        assert.equal(rain, full.n, 'summer rain');
        const winter = run(1, false, 'winter');
        let snow = 0;
        for (let i = 0; i < winter.n; i++) if (winter.drops[i * 7 + 5] === DROP_SNOW) snow++;
        assert.ok(winter.n > 0 && snow === winter.n, 'winter falls as snow');
        const sand = run(1, false, 'summer', 'sand');
        assert.equal(sand.n, 0, 'no rain over desert sand');
        assert.ok(full.activeCount === full.n + full.nLeaves);
    });

    test('VFX weather: automatic fronts are wetter in autumn than over a desert; rain cells open under the rain power', () => {
        const wetness = (season, type) => withSeed(3, () => {
            const w = new Weather();
            const world = fakeWorld({ season, type });
            let wet = 0;
            for (let i = 0; i < 4000; i++) {
                w.update(0.25, world, 0, 0, 640, 360, { _weatherSplash() {} }, 0.5, false, 0);
                if (w.precip > 0.2) wet++;
            }
            return wet;
        });
        assert.ok(wetness('autumn', 'grass') > wetness('summer', 'sand'), 'autumn is wetter than the desert');
        const vfx = viewed(400);
        vfx.spawnRainDrops(200, 200, 40, false);
        assert.ok(vfx.weather.cells.some((c) => c.active), 'rain power opens a cell');
        for (let i = 0; i < 20; i++) vfx.spawnRainDrops(200 + i, 200, 40, false);
        assert.equal(vfx.weather.cells.filter((c) => c.active).length, 1, 'dragging refreshes the same cell');
    });

    test('VFX life feedback: work chips / wakes / miasma have their own budget; ambient stays within 8', () => {
        const vfx = viewed(2000);
        const world = fakeWorld({ burning: 40 });
        const ai = fakeAi(80);
        let maxLife = 0;
        let maxAmb = 0;
        let lifeTotal = 0;
        for (let i = 0; i < 240; i++) {
            const amb = vfx.updateAmbient(1 / 60, world, ai, 0.3, 10 + i / 60);
            maxAmb = Math.max(maxAmb, amb);
            maxLife = Math.max(maxLife, vfx.lifeEmitted);
            lifeTotal += vfx.lifeEmitted;
            vfx.update(1 / 60);
        }
        assert.ok(maxAmb <= 8, `ambient ${maxAmb}`);
        assert.ok(maxLife <= LIFE_MAX_PER_FRAME, `life ${maxLife}`);
        assert.ok(lifeTotal > 0, 'workers swinging on screen throw chips');
        vfx.setQuality(0.5);
        for (let i = 0; i < 120; i++) {
            vfx.updateAmbient(1 / 60, world, ai, 0.3, 20 + i / 60);
            assert.ok(vfx.ambientEmitted <= 4 && vfx.lifeEmitted <= 2);
        }
    });

    test('VFX hot paths do not grow: fixed pools and typed buffers over 600 heavy frames', () => {
        const vfx = viewed(1200);
        const world = fakeWorld({ burning: 30 });
        const ai = fakeAi(40);
        const refs = [vfx.pool, vfx.fx, vfx.decals.slots, vfx.lightMap.data, vfx.weather.drops, vfx.weather.leaves, vfx._houses, vfx._bldLights];
        const lens = refs.map((r) => r.length);
        vfx.weather.force('rain', 1);
        const ctx = stubCtx();
        withSeed(5, () => {
            for (let i = 0; i < 600; i++) {
                if (i % 30 === 0) vfx.spawnExplosion(200 + (i % 7) * 20, 180, 1.5);
                if (i % 45 === 0) vfx.spawnLightningBolt(300, 200);
                if (i % 60 === 0) vfx.spawnMeteor(250, 150, () => {});
                if (i % 4 === 0) vfx.spawnRainDrops(100, 100, 40, i % 8 === 0);
                vfx.update(1 / 60);
                vfx.updateAmbient(1 / 60, world, ai, 0.8, 50 + i / 60);
                vfx.renderGround(ctx);
                vfx.render(ctx, 0.8, true);
                vfx.renderClouds(ctx);
                vfx.renderLight(ctx, 0.8);
                vfx.renderGlow(ctx, 0.8);
                vfx.renderOverlay(ctx);
                vfx.renderScreen(ctx, 1280, 720);
            }
        });
        refs.forEach((r, i) => assert.equal(r.length, lens[i], 'buffer length unchanged'));
        assert.equal(vfx.pool, refs[0]);
        assert.equal(vfx.lightMap.data, refs[3]);
        assert.equal(vfx.weather.drops, refs[4]);
        assert.ok(vfx.texts.length <= 48 && vfx.projectiles.length <= 64 && vfx.bolts.length <= 8);
        assert.equal(ctx.globalCompositeOperation, 'source-over', 'composite op restored');
        assert.ok(vfx._lightCache.size <= 33 && vfx._tintCache.size <= 65, 'colour caches bounded');
    });

    test('VFX photosensitivity: nova + lightning + meteors never exceed 0.45 alpha or 3 flashes a second', () => {
        const vfx = viewed(1200);
        let starts = 0;
        let prev = 0;
        let maxA = 0;
        withSeed(9, () => {
            for (let f = 0; f < 180; f++) {
                if (f % 5 === 0) vfx.spawnNova(320, 180, 96);
                if (f % 3 === 0) vfx.spawnLightningBolt(300, 200);
                if (f % 7 === 0) vfx.spawnMeteor(320, 180, () => {});
                vfx.update(1 / 60);
                const a = vfx.screenFlash.alpha;
                if (a > prev + 1e-9) starts++;
                prev = a;
                maxA = Math.max(maxA, a);
            }
        });
        assert.ok(maxA <= 0.45 + 1e-9, `max alpha ${maxA}`);
        assert.ok(starts <= 3 * 3 + 1, `flash starts in 3 s: ${starts}`);
        const rm = viewed(400);
        rm.setReducedMotion(true);
        rm.spawnNova(320, 180, 96);
        assert.ok(rm.screenFlash.alpha <= 0.45 * 0.3 + 1e-9 || rm.screenFlash.alpha <= 0.18, 'dimmed under reduced motion');
        assert.equal(rm.trauma, 0, 'no shake under reduced motion');
    });

    test('VFX photosensitivity: field luminance (light map + glow + flash) pulses under 3 Hz under spam', () => {
        const R2 = (r) => (Math.random() - 0.5) * r;
        const cases = [
            ['lightning dragged (180 ms cooldown)', (v, f) => f % 11 === 0 && v.spawnLightningBolt(320 + R2(48), 200 + R2(48))],
            ['lightning every frame', (v) => v.spawnLightningBolt(320 + R2(64), 200 + R2(64))],
            ['TNT every 0.25 s', (v, f) => f % 15 === 0 && v.spawnExplosion(320 + R2(40), 200 + R2(40), 1.4)],
            ['small blasts every 0.1 s', (v, f) => f % 6 === 0 && v.spawnExplosion(320 + R2(40), 200 + R2(40), 0.75)],
            ['meteor rain', (v, f) => f % 7 === 0 && v.spawnMeteor(320 + R2(60), 200 + R2(60), () => {})],
            ['inspire spam', (v, f) => f % 9 === 0 && v.spawnBlessing(320 + R2(80), 200 + R2(60), 40, 'inspire')],
            ['war banners', (v, f) => f % 20 === 0 && v.spawnWarDeclared(320 + R2(80), 200 + R2(60))],
        ];
        for (const zoom of [1, 2, 4, 6]) {
            for (const [name, step] of cases) {
                const { r, lit } = withSeed(17, () => {
                    const vfx = new ParticleSystem(1200);
                    vfx.setView(0, 0, 640, 400, 640 * zoom, 400 * zoom);
                    const series = [];
                    for (let f = 0; f < 180; f++) {
                        step(vfx, f);
                        vfx.update(1 / 60);
                        series.push(fieldLuma(vfx, 320, 200, 341 / zoom, 256 / zoom));
                    }
                    return { r: flashRate(series, 1 / 60), lit: Math.max(...series) - Math.min(...series) };
                });
                assert.ok(r.maxIn1s <= 2, `${name} at zoom ${zoom}: ${r.maxIn1s} flashes in one second`);
                assert.ok(r.flashes < 9, `${name} at zoom ${zoom}: ${r.flashes} flashes in 3 s`);
                if (name.startsWith('lightning') && zoom === 2) assert.ok(r.flashes >= 2 && lit > 0.3, `${name}: lightning still lights the night`);
            }
        }
        // the lightning light: brightest strike, not the sum, and no step when the strike ends
        const vfx = viewed(400);
        vfx.spawnLightningBolt(320, 200);
        const lights = () => {
            vfx.lightMap.begin(0, 0, 640, 360, [0.3, 0.3, 0.5], true, 1);
            vfx._collectLights(1);
            let best = 0;
            for (let i = 0; i < vfx.lightMap.count; i++) if (vfx.lightMap.data[i * 7 + 2] === 150) best = Math.max(best, vfx.lightMap.data[i * 7 + 6]);
            return best;
        };
        let prev = lights();
        let maxStep = 0;
        for (let f = 0; f < 40; f++) {
            vfx.update(1 / 60);
            if (f === 3) vfx.spawnLightningBolt(330, 190); // inside the gap: no second light
            const now = lights();
            maxStep = Math.max(maxStep, Math.abs(now - prev));
            prev = now;
        }
        assert.ok(maxStep < 0.12, `bolt light decays smoothly (largest frame step ${maxStep.toFixed(3)})`);
        assert.ok(vfx.bolts.filter((b) => b.lit).length <= 1, 'a strike inside the gap adds no light');
    });

    test('VFX resetWorld: a new, cleared or loaded world starts with no effects of the old one', () => {
        const fill = (vfx) => {
            let impacts = 0;
            let beams = 0;
            vfx.updateAmbient(0.1, fakeWorld({ burning: 30 }), fakeAi(10), 0.6, 1);
            vfx.spawnNova(320, 180, 96);
            vfx.spawnQuake(200, 150, 60);
            vfx.spawnExplosion(100, 100, 1.2);
            vfx.spawnLightningBolt(300, 200);
            vfx.spawnMeteor(320, 180, () => impacts++);
            vfx.spawnUfo(200, 200, () => beams++);
            vfx.spawnRainDrops(220, 120, 40, true);
            vfx.spawnDeath(150, 150, 'human', false, true, true);
            vfx.addShake(12, 320, 180);
            vfx.flashScreen('#ffffff', 0.4, 0.5);
            for (let i = 0; i < 10; i++) vfx.update(1 / 60);
            vfx.updateAmbient(0.6, fakeWorld({ burning: 30 }), fakeAi(10), 0.6, 2);
            return () => ({ impacts, beams });
        };
        const vfx = viewed(1200);
        const counts = fill(vfx);
        assert.ok(vfx.activeCount > 0 && vfx.decals.count > 0 && vfx.fxCount > 0 && vfx.meteors.length && vfx.ufos.length);
        assert.ok(vfx._seenBuilt.size > 0 && vfx.weather.cells.some((c) => c.active));
        vfx.resetWorld();
        assert.equal(vfx.activeCount, 0);
        assert.equal(vfx.decals.count, 0);
        assert.equal(vfx.fxCount, 0);
        for (const k of ['bolts', 'shockwaves', 'meteors', 'ufos', 'projectiles', 'pillars', 'texts', 'slashes', 'flashes']) assert.equal(vfx[k].length, 0, k);
        assert.equal(vfx.weather.activeCount, 0);
        assert.ok(!vfx.weather.cells.some((c) => c.active) && vfx.weather.precip === 0);
        assert.equal(vfx._seenBuilt.size + vfx._seenRuin.size + vfx._vesselX.size, 0, 'id-keyed memories forgotten');
        assert.ok(vfx.trauma === 0 && vfx.screenFlash.alpha === 0 && vfx.shakeX === 0);
        drain(vfx, 12);
        assert.deepEqual(counts(), { impacts: 0, beams: 0 }, 'the old world\'s meteor and UFO never land on the new one');

        // the three engine paths call it: regenerate, clear all, load a save
        const w = new World(40, 40, 16);
        w.generate('continents', 77);
        const ai = new AISystem(w, null);
        const calls = { n: 0 };
        const spyVfx = { resetWorld: () => calls.n++, onWorldEvent() {} };
        const fakeEngine = { world: w, ai, vfx: spyVfx, camera: { fitToWorld() {} }, _emitStats() {}, onInspectTile: null, _resetRuntimeState: Engine.prototype._resetRuntimeState };
        Engine.prototype.regenerateWorld.call(fakeEngine, 'continents', 78);
        assert.equal(calls.n, 1, 'regenerateWorld');
        Engine.prototype.clearAll.call(fakeEngine);
        assert.equal(calls.n, 2, 'clearAll');
        const w2 = new World(40, 40, 16);
        w2.generate('continents', 79);
        const ai2 = new AISystem(w2, null);
        ai2.seedStarterWorld();
        const save = JSON.parse(JSON.stringify(SaveManager.serialize({ world: w2, ai: ai2, camera: {} })));
        SaveManager.deserialize(fakeEngine, save);
        assert.equal(calls.n, 3, 'loading a save');
    });

    test('VFX light map margin covers the screen shake at any zoom', () => {
        for (const zoom of [0.35, 1, 4]) {
            const vfx = new ParticleSystem(200);
            vfx.setView(0, 0, 1280 / zoom, 800 / zoom, 1280, 800);
            vfx.addShake(40, 640 / zoom, 400 / zoom);
            for (let i = 0; i < 3; i++) vfx.update(1 / 60);
            vfx.renderLight(stubCtx(), 1);
            const shakeWorld = Math.max(Math.abs(vfx.shakeX), Math.abs(vfx.shakeY), vfx.shakeIntensity) / zoom;
            assert.ok(shakeWorld > 0, 'shaking');
            assert.ok(vfx.lightMap.l <= vfx.viewL - shakeWorld && vfx.lightMap.r >= vfx.viewR + shakeWorld, `zoom ${zoom}`);
            assert.ok(vfx.lightMap.t <= vfx.viewT - shakeWorld && vfx.lightMap.b >= vfx.viewB + shakeWorld, `zoom ${zoom}`);
        }
    });

    test('VFX UFO cap: a saucer dropped by the cap still fires every beam it had left (gameplay is not capped)', () => {
        const beamsOf = (n) => withSeed(5, () => {
            const vfx = viewed(400);
            let beams = 0;
            for (let i = 0; i < n; i++) {
                vfx.spawnUfo(320, 180, () => beams++);
                for (let k = 0; k < 3; k++) vfx.update(1 / 30);
            }
            drain(vfx, 14, 1 / 30);
            return { beams, left: vfx.ufos.length };
        });
        const one = beamsOf(1);
        assert.ok(one.beams >= 6, `one saucer fires its beams (${one.beams})`);
        const many = beamsOf(40); // far over the cap
        assert.equal(many.beams, 40 * one.beams);
        assert.equal(many.left, 0);
    });

    test('VFX flames are y-sorted in the world pass; no atlas means the renderer keeps its own fire', () => {
        const vfx = viewed(400);
        vfx.updateAmbient(0.1, fakeWorld({ burning: 3 }), fakeAi(0), 0, 1);
        const pass = new WorldPass();
        const drawn = [];
        const kind = pass.register('vfxFlame', (ctx, ref, x, y, a) => drawn.push(['flame', y, a]));
        const ent = pass.register('entity', (ctx, ref, x, y) => drawn.push(['unit', y]));
        // headless there is no atlas canvas: nothing is queued and the renderer falls back to its own fire
        assert.equal(vfx.canDrawFlames, false);
        assert.equal(vfx.collectFlames(pass, kind), 0);
        // with an atlas canvas (stubbed here) the flames join the pass
        vfx.atlas = { ...vfx.atlas, canvas: {} };
        assert.equal(vfx.canDrawFlames, true);
        assert.equal(vfx.collectFlames(pass, kind), 4, '3 burning tiles + the roof of the badly damaged house');
        // a unit one row south of the burning tile (5, 5) stands in front of the flames; one on the row
        // above stands behind them
        pass.add(ent, (6 + 0.5) * 16, null, 5.5 * 16, 6.5 * 16);
        pass.add(ent, (4 + 0.5) * 16, null, 5.5 * 16, 4.5 * 16);
        pass.flush({});
        const order = drawn.map((d) => d[0]).join(',');
        assert.equal(order, 'unit,flame,flame,flame,flame,unit');
        assert.ok(drawn.some((d) => d[0] === 'flame' && d[2] < 0), 'roof flames sort with their building');
    });

    test('VFX world events: era-up fireworks, coronation, war banners resolve villages; garbage is ignored', () => {
        const vfx = viewed(1200);
        const ai = fakeAi(0);
        ai.villages.push({ id: 2, name: 'Otherholm', kingdomName: 'Otherland', centerX: 30, centerY: 10, population: 20, buildings: [] });
        vfx.updateAmbient(0.1, fakeWorld(), ai, 0, 1);
        assert.equal(vfx.onWorldEvent({ textKey: 'event.tech', payload: 'x', x: 10, y: 8 }, 16), true);
        assert.ok(vfx.fx.some((f) => f.active && f.type === 5), 'fireworks sequence');
        assert.equal(vfx.onWorldEvent({ textKey: 'event.government', x: 10, y: 8 }, 16), true);
        assert.equal(vfx.onWorldEvent({ textKey: 'event.war', payload: 'Testland vs Otherland' }, 16), true);
        assert.ok(vfx.fx.filter((f) => f.active && f.type === 7).length >= 2, 'a banner pulse at each capital');
        assert.equal(vfx.onWorldEvent({ textKey: 'event.war', payload: 'All Realms' }, 16), false);
        assert.equal(vfx.onWorldEvent({ textKey: 'event.festival', payload: 'Testvale (spring)' }, 16), true);
        assert.equal(vfx.onWorldEvent(null), false);
        assert.equal(vfx.onWorldEvent({}), false);
        assert.equal(vfx.onWorldEvent({ textKey: 'event.tech' }), false, 'no place: nothing');
        drain(vfx, 6);
    });

    test('VFX attached or not, the simulation evolves identically (same seed, powers, world events)', () => {
        globalThis.performance ??= { now: () => Date.now() };
        const run = (withVfx) => {
            const w = new World(60, 60, 16);
            w.generate('continents', 4242);
            const ai = new AISystem(w, null);
            ai.seedStarterWorld();
            let vfx = null;
            if (withVfx) {
                vfx = new ParticleSystem();
                vfx.setView(0, 0, 960, 960);
                ai.vfx = vfx;
                w.onEvent = (entry) => vfx.onWorldEvent(entry, 16);
            }
            const gp = new GodPowers(w, ai, vfx || new Proxy({}, { get: () => () => {} }), null);
            for (let i = 0; i < 1200; i++) {
                w.step();
                ai.step(0.05);
                if (vfx) {
                    vfx.update(0.05);
                    vfx.updateAmbient(0.05, w, ai, (i % 400) / 400, i * 0.05);
                }
                const power = { 300: 'war', 500: 'earthquake', 700: 'tnt', 900: 'heal', 1000: 'lightning' }[i];
                if (power) {
                    gp._lastTriggerAt.clear();
                    gp.apply(power, 30, 30, 5);
                }
            }
            return JSON.stringify({
                n: ai.entities.length,
                v: ai.villages.map((v) => [v.id, v.population, v.techLevel, v.buildings.length]),
                e: ai.entities.map((e) => [e.id, e.x, e.y, e.hp, e.state]),
                t: [w.tickCount, w.events.length, w.burningTiles.size],
            });
        };
        assert.equal(run(true), run(false));
    });

    test('VFX never draws on the simulation RNG and never writes sim state', () => {
        setSimRandomOverride(() => {
            throw new Error('VFX used simRandom');
        });
        try {
            const vfx = viewed(1200);
            const world = fakeWorld({ burning: 10 });
            const ai = fakeAi(20);
            const snap = JSON.stringify({ e: ai.entities, v: ai.villages.map((v) => v.buildings), b: [...world.burningTiles].map((t) => [t.x, t.y, t.fireDuration]) });
            vfx.spawnExplosion(100, 100, 2);
            vfx.spawnNova(200, 200, 96);
            vfx.spawnQuake(150, 150, 50);
            vfx.spawnDeath(120, 120, 'orc', true, true, true);
            vfx.spawnBlessing(200, 100, 30, 'peace');
            vfx.spawnEraUp(160, 140);
            vfx.spawnCoronation(180, 160);
            vfx.spawnWarDeclared(200, 180);
            vfx.spawnRainDrops(220, 120, 40, true);
            vfx.spawnPlagueSpores(240, 140, 30);
            vfx.updateAmbient(0.1, world, ai, 0.6, 30);
            vfx.onWorldEvent({ textKey: 'event.tech', x: 10, y: 8 }, 16);
            vfx.onWorldEvent({ textKey: 'event.festival', payload: 'Testvale (spring)' }, 16);
            vfx.spawnMeteor(300, 200, () => {});
            vfx.spawnUfo(300, 100, () => {});
            vfx.spawnProjectile(10, 10, 200, 200, 'cannon');
            for (let i = 0; i < 240; i++) {
                vfx.update(1 / 60);
                vfx.updateAmbient(1 / 60, world, ai, 0.6, 30 + i / 60);
                vfx.render(stubCtx(), 0.6, false);
                vfx.renderLight(stubCtx(), 0.6);
            }
            const after = JSON.stringify({ e: ai.entities, v: ai.villages.map((v) => v.buildings), b: [...world.burningTiles].map((t) => [t.x, t.y, t.fireDuration]) });
            assert.equal(after, snap, 'world and AI unchanged');
        } finally {
            setSimRandomOverride(null);
        }
    });
};
