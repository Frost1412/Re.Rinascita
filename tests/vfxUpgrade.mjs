// VFX upgrade (js/vfx.js): view culling, callbacks off-view, array caps, adaptive quality, trauma
// screenshake, reduced motion, ambient emitters and pool hygiene. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { ParticleSystem } from '../js/vfx.js';

const VIEW = [0, 0, 640, 360];

function viewed(max = 1200) {
    const vfx = new ParticleSystem(max);
    vfx.setView(...VIEW);
    return vfx;
}

function drain(vfx, seconds = 5, dt = 0.05) {
    for (let t = 0; t < seconds; t += dt) vfx.update(dt);
}

/** Minimal 2D context stub: counts draw calls, accepts any state. */
function stubCtx() {
    const calls = { fillRect: 0, drawImage: 0, text: 0 };
    return {
        calls,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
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

export default (test) => {
    console.log('\n=== VFX UPGRADE ===');

    test('VFX culling: default view spawns everything, off-view cosmetic spawns create nothing', () => {
        const free = new ParticleSystem(400);
        free.spawnBurst(99999, 99999, 6);
        assert.ok(free.activeCount > 0, 'Before setView everything counts as visible (tests / headless)');
        assert.equal(free.isVisible(1e7, -1e7), true);

        const vfx = viewed(400);
        assert.equal(vfx.isVisible(320, 180), true);
        assert.equal(vfx.isVisible(640 + 63, 180), true, 'within the cull margin');
        assert.equal(vfx.isVisible(5000, 180), false);
        vfx.spawnBurst(5000, 5000, 20);
        vfx.spawnExplosion(5000, 5000, 2);
        vfx.spawnRing(5000, 5000, 40);
        vfx.spawnSlash(5000, 5000, 0);
        vfx.spawnImpact(5000, 5000);
        vfx.spawnText(5000, 5000, '-12');
        vfx.spawnHealSparkles(5000, 5000, 20);
        vfx.spawnPlagueSpores(5000, 5000, 20);
        vfx.spawnRainDrops(5000, 5000, 20);
        vfx.spawnProjectile(5000, 5000, 5100, 5100, 'cannon');
        vfx.spawnFlash(5000, 5000, 40);
        vfx.spawnLightningBolt(5000, 5000);
        assert.equal(vfx.activeCount, 0);
        assert.equal(vfx.shockwaves.length, 0);
        assert.equal(vfx.slashes.length, 0);
        assert.equal(vfx.texts.length, 0);
        assert.equal(vfx.projectiles.length, 0);
        assert.equal(vfx.flashes.length, 0);
        assert.equal(vfx.bolts.length, 0);

        vfx.spawnBurst(100, 100, 6);
        assert.equal(vfx.activeCount, 6, 'on-view burst spawns at quality 1');
        // a projectile crossing the view from off-screen still shows
        vfx.spawnProjectile(-500, 100, 300, 100, 'stone');
        assert.equal(vfx.projectiles.length, 1);
    });

    test('VFX render skips off-view particles', () => {
        const vfx = new ParticleSystem(200);
        vfx.spawnBurst(100, 100, 10, { life: 2 });
        vfx.spawnBurst(4000, 4000, 10, { life: 2 });
        vfx.setView(...VIEW);
        const ctx = stubCtx();
        vfx.render(ctx, 0, true);
        assert.equal(ctx.calls.fillRect, 10, 'only the 10 particles in view are drawn');
    });

    test('VFX meteor onImpact and UFO onBeam fire even when off-view', () => {
        const vfx = viewed(300);
        let impacts = 0;
        let beams = 0;
        vfx.spawnMeteor(9000, 9000, () => impacts++);
        vfx.spawnUfo(-9000, -9000, () => beams++);
        drain(vfx, 3, 1 / 30);
        assert.equal(impacts, 1);
        assert.ok(beams >= 1);
        assert.equal(vfx.activeCount, 0, 'no particles were spawned for off-view meteor / UFO');
        assert.equal(vfx.shakeX, 0, 'a far meteor does not shake the view');

        // Meteor cap: overflow resolves the oldest at once, its callback still fires
        let fired = 0;
        for (let i = 0; i < 40; i++) vfx.spawnMeteor(100, 100, () => fired++);
        assert.ok(vfx.meteors.length <= 16);
        assert.equal(fired, 40 - vfx.meteors.length);
        drain(vfx, 3, 1 / 30);
        assert.equal(fired, 40);
    });

    test('VFX caps hold under spam (shockwaves via explosions, projectiles, flashes, texts, slashes, bolts)', () => {
        const vfx = viewed(1200);
        for (let i = 0; i < 200; i++) {
            vfx.spawnExplosion(100 + (i % 10), 100, 1);
            vfx.spawnRing(120, 120, 30);
            vfx.spawnProjectile(10, 10, 200, 200, i % 2 ? 'plasma' : 'arrow');
            vfx.spawnFlash(100, 100, 40);
            vfx.spawnText(100, 100, 'x');
            vfx.spawnSlash(100, 100, 0);
            vfx.spawnPillar(100, 100);
            if (i % 10 === 0) vfx.spawnLightningBolt(200, 200);
        }
        assert.ok(vfx.shockwaves.length <= 24, `shockwaves ${vfx.shockwaves.length}`);
        assert.ok(vfx.projectiles.length <= 64, `projectiles ${vfx.projectiles.length}`);
        assert.ok(vfx.flashes.length <= 24, `flashes ${vfx.flashes.length}`);
        assert.ok(vfx.texts.length <= 48);
        assert.ok(vfx.slashes.length <= 28);
        assert.ok(vfx.pillars.length <= 12);
        assert.ok(vfx.bolts.length <= 8);
        assert.ok(vfx.activeCount <= vfx.maxParticles);
        drain(vfx, 4);
        for (const k of ['shockwaves', 'projectiles', 'flashes', 'texts', 'slashes', 'pillars', 'bolts']) {
            assert.equal(vfx[k].length, 0, `${k} drained`);
        }
        assert.equal(vfx.activeCount, 0, 'pool does not leak');
    });

    test('VFX projectiles leave an impact puff on arrival (on-view only)', () => {
        const vfx = viewed(200);
        vfx.spawnProjectile(10, 10, 100, 100, 'cannon');
        assert.equal(vfx.activeCount, 0);
        drain(vfx, 0.4, 0.05);
        assert.equal(vfx.projectiles.length, 0);
        assert.ok(vfx.activeCount > 0, 'cannon impact spawns dust / sparks');
    });

    test('VFX adaptive quality halves emission counts and follows FPS with hysteresis', () => {
        const vfx = viewed(2000);
        vfx.spawnBurst(100, 100, 100);
        assert.equal(vfx.activeCount, 100);
        drain(vfx, 3);
        vfx.setQuality(0.5);
        vfx.spawnBurst(100, 100, 100);
        assert.equal(vfx.activeCount, 50);
        drain(vfx, 3);

        let full = 0;
        let half = 0;
        for (let i = 0; i < 20; i++) {
            vfx.setQuality(1);
            vfx.spawnExplosion(100, 100, 1);
            full += vfx.activeCount;
            drain(vfx, 3);
            vfx.setQuality(0.5);
            vfx.spawnExplosion(100, 100, 1);
            half += vfx.activeCount;
            drain(vfx, 3);
        }
        const ratio = half / full;
        assert.ok(ratio > 0.4 && ratio < 0.6, `explosion count ratio ${ratio.toFixed(2)}`);

        vfx.setQuality(9);
        assert.equal(vfx.quality, 1, 'clamped to 1');
        vfx.setQuality(0.1);
        assert.equal(vfx.quality, 0.5, 'clamped to 0.5');

        vfx.setQuality(1);
        for (let i = 0; i < 10; i++) vfx.updateQualityFromFps(30);
        assert.equal(vfx.quality, 0.5, 'low fps drives quality to 0.5');
        vfx.updateQualityFromFps(41);
        assert.equal(vfx.quality, 0.5, 'a small fps rise inside the band does not move quality (hysteresis)');
        for (let i = 0; i < 30; i++) vfx.updateQualityFromFps(60);
        assert.equal(vfx.quality, 1, 'high fps recovers to 1');
        for (let i = 0; i < 30; i++) vfx.updateQualityFromFps(47.5);
        assert.ok(Math.abs(vfx.quality - 0.75) < 0.06, `mid fps settles in between (${vfx.quality})`);
    });

    test('VFX screenshake decays to 0 frame-rate independently; far source and reduced motion shake nothing', () => {
        const a = viewed(10);
        const b = viewed(10);
        a.addShake(12, 320, 180);
        b.addShake(12, 320, 180);
        for (let i = 0; i < 30; i++) a.update(1 / 60);
        for (let i = 0; i < 15; i++) b.update(1 / 30);
        assert.ok(a.trauma > 0, 'still shaking after 0.5 s');
        assert.ok(Math.abs(a.trauma - b.trauma) < 1e-6, `trauma ${a.trauma} vs ${b.trauma}`);
        assert.ok(Math.abs(a.shakeIntensity - b.shakeIntensity) < 1e-4);
        for (let i = 0; i < 60; i++) a.update(1 / 60);
        for (let i = 0; i < 30; i++) b.update(1 / 30);
        assert.equal(a.trauma, 0);
        assert.equal(b.trauma, 0);
        assert.equal(a.shakeX, 0);
        assert.equal(a.shakeY, 0);

        // offset stays within the max and moves smoothly (no per-frame white-noise jumps)
        const s = viewed(10);
        s.addShake(18);
        let maxJump = 0;
        let prev = null;
        for (let i = 0; i < 20; i++) {
            s.update(1 / 120);
            assert.ok(Math.abs(s.shakeX) <= 18 && Math.abs(s.shakeY) <= 18);
            if (prev !== null) maxJump = Math.max(maxJump, Math.abs(s.shakeX - prev));
            prev = s.shakeX;
        }
        assert.ok(maxJump <= 10, `smooth wobble (max jump ${maxJump})`);

        const far = viewed(10);
        far.addShake(18, 640 * 4, 180);
        far.update(1 / 60);
        assert.equal(far.trauma, 0, 'a source a few screens away adds no trauma');
        assert.equal(far.shakeX, 0);
        const edge = viewed(10);
        edge.addShake(18, 640 + 320, 180); // half a view-width beyond the right edge
        assert.ok(edge.trauma > 0 && edge.trauma < 1, 'a nearby off-screen source shakes less');

        const calm = viewed(10);
        calm.setReducedMotion(true);
        calm.addShake(18, 320, 180);
        calm.update(1 / 60);
        assert.equal(calm.trauma, 0);
        assert.equal(calm.shakeX, 0);
        assert.equal(calm.shakeY, 0);
        calm.flashScreen('#ffffff', 0.6, 0.3);
        assert.ok(calm.screenFlash.alpha > 0 && calm.screenFlash.alpha <= 0.6 * 0.3 + 1e-9, 'flash dimmed under reduced motion');
    });

    test('VFX screen flash and light flashes fade out', () => {
        const vfx = viewed(10);
        vfx.flashScreen('#ffffff', 0.5, 0.2, 320, 180);
        assert.ok(vfx.screenFlash.alpha > 0.4);
        vfx.spawnFlash(100, 100, 40, '#ffc46b', 0.3);
        assert.equal(vfx.flashes.length, 1);
        drain(vfx, 0.5, 1 / 60);
        assert.equal(vfx.screenFlash.alpha, 0);
        assert.equal(vfx.flashes.length, 0);
        // rendering headless is a no-op for sprites but must not throw
        vfx.spawnFlash(100, 100, 40, '#ffc46b', 0.3);
        const ctx = stubCtx();
        vfx.renderGlow(ctx, 1);
        vfx.renderScreen(ctx, 640, 360);
        assert.equal(ctx.globalCompositeOperation, 'source-over', 'composite op restored');
    });

    test('VFX screen flash is capped and rate-limited (photosensitivity)', () => {
        const vfx = viewed(10);
        vfx.flashScreen('#ffffff', 1, 0.1, 320, 180);
        assert.ok(vfx.screenFlash.alpha <= 0.45 + 1e-9, `peak ${vfx.screenFlash.alpha}`);
        // a short flash asked every 0.1 s (10/s) for 3 s: count flash starts, must stay under 3 per second
        const fresh = viewed(10);
        let starts = 0;
        for (let i = 0; i < 180; i++) {
            const before = fresh.screenFlash.alpha;
            if (i % 6 === 0) fresh.flashScreen('#ffffff', 0.4, 0.05, 320, 180);
            if (fresh.screenFlash.alpha > 0.004 && before <= 0.004) starts++;
            fresh.update(1 / 60);
        }
        assert.ok(starts <= 8, `flash starts in 3 s: ${starts}`);
        assert.ok(starts >= 2, `flashes still happen: ${starts}`);

        // long flashes re-asked every 0.15 s while the last one still fades (lightning dragged across
        // tiles): count rises of the overlay, must stay under 3 per second
        const drag = viewed(10);
        let rises = 0;
        for (let i = 0; i < 180; i++) {
            const before = drag.screenFlash.alpha;
            if (i % 9 === 0) drag.flashScreen('#e8f4ff', 0.32, 0.25, 320, 180);
            if (drag.screenFlash.alpha > before + 1e-6) rises++;
            drag.update(1 / 60);
        }
        assert.ok(rises <= 8, `overlay rises in 3 s: ${rises}`);
        assert.ok(rises >= 2, `flashes still happen: ${rises}`);

        // big local lights share the pace; lights asked in the same frame count as one flash
        const lights = viewed(10);
        lights.spawnFlash(320, 180, 78, '#bde0fe', 0.5);
        lights.spawnFlash(320, 60, 110, '#caf0f8', 0.18);
        assert.equal(lights.flashes.length, 2, 'same-frame lights pass together');
        lights.update(1 / 60);
        lights.spawnFlash(320, 180, 78, '#bde0fe', 0.5);
        assert.equal(lights.flashes.length, 2, 'a big light 1 frame later waits');
        lights.spawnFlash(320, 180, 20, '#ffc46b', 0.2);
        assert.equal(lights.flashes.length, 3, 'small lights are not paced');
        drain(lights, 0.5, 1 / 60);
        lights.spawnFlash(320, 180, 78, '#bde0fe', 0.5);
        assert.equal(lights.flashes.length, 1, 'after the gap a big light shows again');

        // reduced motion: the lightning core holds steady instead of flickering
        const calm = viewed(10);
        calm.setReducedMotion(true);
        const alphas = new Set();
        for (let age = 0.06; age < 0.24; age += 0.01) alphas.add(calm._boltAlpha({ age }));
        assert.deepEqual([...alphas], [0.8]);
    });

    test('VFX ambient emitters are view-only and capped per frame', () => {
        const tiles = [];
        for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) tiles.push({ x, y });
        const burning = new Set(tiles);
        const lava = new Set(tiles.slice(0, 500));
        const world = {
            tileSize: 16,
            burningTiles: burning,
            lavaTiles: lava,
            wind: { x: 1, y: 0 },
            getTile: () => ({ season: 'winter' }),
            getEffectiveSeason: () => 'winter',
        };
        const buildings = [];
        for (let i = 0; i < 40; i++) buildings.push({ type: 'house', x: (i % 10) * 3, y: Math.floor(i / 10) * 3, constructed: true, ruined: false });
        const ai = { villages: [{ race: 'human', centerX: 10, centerY: 5, buildings }] };

        const noView = new ParticleSystem(2000);
        assert.equal(noView.updateAmbient(1 / 60, world, ai, 0), 0, 'no view yet: no ambient');

        const vfx = viewed(4000);
        let maxPerFrame = 0;
        for (let f = 0; f < 120; f++) {
            const n = vfx.updateAmbient(1 / 60, world, ai, 1);
            maxPerFrame = Math.max(maxPerFrame, n);
            assert.ok(n <= 8, `frame ${f}: ${n} emitted`);
            vfx.update(1 / 60);
        }
        assert.ok(maxPerFrame > 0, 'emits something with fire, lava and houses in view');
        assert.ok(vfx._houseCount > 0 && vfx._houseCount <= 24);

        vfx.setQuality(0.5);
        for (let f = 0; f < 60; f++) assert.ok(vfx.updateAmbient(1 / 60, world, ai, 1) <= 4);

        // nothing in view: nothing emitted
        const away = new ParticleSystem(4000);
        away.setView(50000, 50000, 50640, 50360);
        let total = 0;
        for (let f = 0; f < 120; f++) total += away.updateAmbient(1 / 60, world, ai, 1);
        assert.equal(total, 0);
        assert.equal(away.activeCount, 0);

        // ambient never iterates the whole set in one frame: its iterator persists across frames
        drain(vfx, 4);
        assert.equal(vfx.activeCount, 0, 'pool drains back to 0');
    });

    test('VFX base + glow render passes run headless on a stub context', () => {
        const vfx = viewed(600);
        vfx.spawnExplosion(100, 100, 1.5);
        vfx.spawnLightningBolt(200, 200);
        vfx.spawnMeteor(300, 200, () => {});
        vfx.spawnUfo(320, 180, () => {});
        vfx.spawnProjectile(10, 10, 200, 100, 'plasma');
        vfx.spawnProjectile(10, 10, 200, 100, 'arrow');
        vfx.spawnProjectile(10, 10, 200, 100, 'cannon');
        vfx.spawnSlash(100, 100, 0.5);
        vfx.spawnPillar(150, 200);
        vfx.spawnText(100, 100, '+2g');
        vfx.update(0.1);
        const ctx = stubCtx();
        vfx.render(ctx, 0.5, true);
        vfx.renderGlow(ctx, 0.5);
        assert.ok(ctx.calls.fillRect > 50);
        assert.equal(ctx.globalAlpha, 1);
        assert.equal(ctx.globalCompositeOperation, 'source-over');
        const ctx2 = stubCtx();
        vfx.render(ctx2); // legacy single call draws the glow too
        assert.ok(ctx2.calls.fillRect > ctx.calls.fillRect * 0.5);
        drain(vfx, 12);
        assert.equal(vfx.activeCount, 0);
    });
};
