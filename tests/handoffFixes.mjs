// Regression tests for the HANDOFF review backlog (A1-A5, B1, B3, B4).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem, CONFEDERATION_COOLDOWN_TICKS } from '../js/simulationAI.js';
import { Village } from '../js/village.js';
import { Vessel } from '../js/vessel.js';
import { ArmyGroup, OFFENSIVE_TACTICS } from '../js/warfare.js';
import { SaveManager } from '../js/saveManager.js';
import { GodPowers } from '../js/godPowers.js';
import { ParticleSystem } from '../js/vfx.js';
import { Input } from '../js/input.js';
import { AudioEngine } from '../js/audio.js';

const DT = 1 / 20;

function makeSim(preset = 'continents', seed = 4242) {
    const w = new World(120, 120, 16);
    w.generate(preset, seed);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    return { w, ai, camera: { fitToWorld() {} } };
}

function makeFlat(size = 64, seed = 4242) {
    const w = new World(size, size, 16);
    w.generate('continents', seed);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.reset();
            t.type = TileType.GRASS;
            t.elevation = 0.52;
            t.moisture = 0.6;
            t.temperature = 0.5;
            t.vegetation = 0.45;
        }
    }
    const ai = new AISystem(w, null);
    return { w, world: w, ai, camera: { fitToWorld() {} } };
}

export default function register(test) {
    console.log('\n=== HANDOFF REGRESSION FIXES ===');

    test('A1: regenerating with the same seed resets aiTick, timers, and matches a fresh session', () => {
        const fresh = makeSim('continents', 4242);
        const dirty = makeSim('archipelago', 1111);
        for (let i = 0; i < 137; i++) {
            dirty.w.step();
            dirty.ai.step(DT);
        }
        assert.equal(dirty.ai.aiTick, 137);

        // Regenerate dirty session to seed 4242
        dirty.w.generate('continents', 4242);
        dirty.ai.seedStarterWorld();
        assert.equal(dirty.ai.aiTick, 0, 'aiTick resets to 0 on seedStarterWorld/reset');
        assert.equal(dirty.ai.familyTimer, 0);
        assert.equal(dirty.ai.colonizeTimer, 0);
        assert.equal(dirty.w.rng.state, fresh.w.rng.state, 'initial RNG state matches');
        assert.equal(dirty.ai.entities.length, fresh.ai.entities.length, 'initial entities match');

        for (let i = 1; i <= 120; i++) {
            fresh.w.step();
            fresh.ai.step(DT);
            dirty.w.step();
            dirty.ai.step(DT);
            if (i === 1 || i === 120) {
                assert.equal(dirty.w.rng.state, fresh.w.rng.state, `RNG matches at tick ${i}`);
                assert.equal(dirty.ai.entities.length, fresh.ai.entities.length, `population matches at tick ${i}`);
                assert.equal(dirty.ai.villages.length, fresh.ai.villages.length, `villages match at tick ${i}`);
            }
        }
    });

    test('A2: UFO runs deterministically in AISystem, ignores VFX/pause, and clears on reset', () => {
        const runUfo = () => {
            const sim = makeFlat(64);
            const vfx = new ParticleSystem();
            sim.ai.vfx = vfx;
            const gp = new GodPowers(sim.w, sim.ai, vfx, null);
            sim.ai.spawnEntity('human', 32.5, 32.5);
            const prevRng = sim.w.rng.state;
            gp.apply('ufo', 32, 32, 3);
            assert.equal(sim.ai.ufos.length, 1, 'UFO stored in simulation AI');
            assert.equal(vfx.ufos.length, 0, 'UFO not owned by VFX');
            assert.notEqual(sim.w.rng.state, prevRng, 'UFO trajectory uses sim RNG');

            // Stepping VFX alone (paused 0x) must not move UFO or damage world
            const x0 = sim.ai.ufos[0].x;
            const y0 = sim.ai.ufos[0].y;
            const tile0 = sim.w.getTile(32, 32).type;
            vfx.update(5.0);
            assert.equal(sim.ai.ufos[0].x, x0, 'paused VFX update does not move UFO');
            assert.equal(sim.ai.ufos[0].y, y0);
            assert.equal(sim.w.getTile(32, 32).type, tile0, 'paused VFX update does not damage tile');

            // Step sim for 2 seconds -> fires deterministically
            for (let i = 0; i < 40; i++) {
                sim.w.step();
                sim.ai.step(DT);
            }
            const out = {
                x: sim.ai.ufos[0].x,
                y: sim.ai.ufos[0].y,
                rng: sim.w.rng.state,
                ash: sim.w.tiles.flat().filter((t) => t.type === TileType.ASH).length,
            };
            sim.ai.reset();
            vfx.reset();
            assert.equal(sim.ai.ufos.length, 0, 'ai.reset clears UFOs');
            assert.equal(vfx._simUfos.length, 0, 'vfx.reset clears synced UFOs');
            return out;
        };

        const a = runUfo();
        const b = runUfo();
        assert.deepEqual(a, b, 'same seed + command produces identical UFO path and strikes');
        assert.ok(a.ash >= 1, 'UFO beam scorched at least one tile');
    });

    test('A3: save/load preserves fire, tile physics, aiTick, campaigns, unit/vessel links, and A/B continuity', () => {
        const sim = makeFlat(64);
        const vfx = new ParticleSystem();
        sim.vfx = vfx;
        sim.ai.aiTick = 311;
        sim.ai.foundingTimer = 2.4;
        sim.ai.diplomacyTimer = 5.1;
        sim.ai.familyTimer = 1.7;
        sim.ai.colonizeTimer = 4.3;
        sim.ai.warfareTimer = 0.8;

        // Forest fire with 50 ticks remaining + custom moisture/temp/veg
        const ft = sim.w.getTile(10, 10);
        ft.type = TileType.FOREST;
        ft.moisture = 0.22;
        ft.temperature = 0.88;
        ft.vegetation = 0.91;
        sim.w.igniteTile(ft, 50);

        // Two warring villages with an active campaign + linked soldiers + warship
        const a = new Village('human', 16, 20, sim.w);
        const b = new Village('orc', 46, 20, sim.w);
        a.setRelation(b.id, 'war');
        b.setRelation(a.id, 'war');
        sim.ai.villages.push(a, b);
        sim.ai.villageMap.set(a.id, a);
        sim.ai.villageMap.set(b.id, b);

        const s1 = sim.ai.spawnEntity('human', 18.5, 20.5);
        const s2 = sim.ai.spawnEntity('human', 19.5, 20.5);
        s1.villageId = a.id; s1.role = 'soldier';
        s2.villageId = a.id; s2.role = 'soldier';
        const camp = new ArmyGroup(a, b, OFFENSIVE_TACTICS.human_phalanx, true);
        camp.phase = 'marching';
        camp.timer = 7.5;
        camp.memberIds = [s1.id, s2.id];
        camp.commanderId = s1.id;
        s1.campaignId = camp.id; s1.formationSlot = 0;
        s2.campaignId = camp.id; s2.formationSlot = 1;
        a.activeTactic = camp.tacticId;
        const ship = new Vessel('human', 'warship', a.id, 22, 20);
        ship.campaignId = camp.id;
        ship.passengers.push(s1.id);
        s1.onVesselId = ship.id;
        camp.vesselId = ship.id;
        sim.ai.vessels.push(ship);
        sim.ai.campaigns.set(camp.id, camp);

        // Serialize and load into branch B
        const raw = JSON.parse(JSON.stringify(SaveManager.serialize(sim)));
        const branchB = makeFlat(64);
        branchB.vfx = new ParticleSystem();
        SaveManager.deserialize(branchB, raw);

        // Immediate checkpoint equality
        const ftB = branchB.w.getTile(10, 10);
        assert.equal(ftB.isBurning, true, 'fire restored');
        assert.equal(ftB.fireDuration, 50, 'remaining fire ticks restored');
        assert.ok(branchB.w.burningTiles.has(ftB), 'burningTiles set restored');
        assert.equal(branchB.ai.aiTick, 311, 'aiTick restored');
        assert.equal(branchB.ai.campaigns.size, 1, 'campaign restored');
        const campB = [...branchB.ai.campaigns.values()][0];
        assert.equal(campB.phase, 'marching');
        assert.equal(campB.memberIds.length, 2);
        assert.equal(branchB.ai.vessels.length, 1);
        assert.equal(branchB.ai.vessels[0].campaignId, campB.id, 'vessel linked to campaign');
        assert.equal(campB.vesselId, branchB.ai.vessels[0].id, 'campaign linked to vessel');
        assert.equal(branchB.ai.villages[0].activeTactic, 'human_phalanx', 'activeTactic restored');
        for (const mid of campB.memberIds) {
            const ent = branchB.ai.entityMap.get(mid);
            assert.equal(ent.campaignId, campB.id, 'member linked to campaign');
        }
        assert.equal(branchB.w.rng.state, sim.w.rng.state, 'RNG state matches on load');

        // A/B branch comparison for 120 ticks
        for (let i = 0; i < 120; i++) {
            sim.w.step(); sim.ai.step(DT);
            branchB.w.step(); branchB.ai.step(DT);
        }
        assert.equal(branchB.w.rng.state, sim.w.rng.state, 'RNG matches after 120 ticks');
        assert.equal(branchB.ai.entities.length, sim.ai.entities.length, 'population matches after 120 ticks');
        assert.equal(branchB.w.burningTiles.size, sim.w.burningTiles.size, 'fire count matches after 120 ticks');
        assert.equal(branchB.ai.campaigns.size, sim.ai.campaigns.size, 'campaigns match after 120 ticks');
    });

    test('A4: two allied capitals and a border village never ping-pong confederation', () => {
        const { w, ai } = makeFlat(80);
        const capA = new Village('human', 15, 40, w);
        const capC = new Village('elf', 65, 40, w);
        const border = new Village('human', 40, 40, w);
        capA.techLevel = 3; capC.techLevel = 3; border.techLevel = 2;
        capA.doctrine = 'diplomatic'; capC.doctrine = 'diplomatic';
        capA.population = 45; capC.population = 45; border.population = 18;
        capA.isBorderSaturated = () => true;
        capC.isBorderSaturated = () => true;
        ai.villages.push(capA, capC, border);
        ai.villageMap.set(capA.id, capA);
        ai.villageMap.set(capC.id, capC);
        ai.villageMap.set(border.id, border);
        ai._adjustKingdomTrust(capA.kingdomId, capC.kingdomId, 90);
        ai._adjustKingdomTrust(capC.kingdomId, capA.kingdomId, 90);
        ai._adjustKingdomTrust(capA.kingdomId, border.kingdomId, 90);
        ai._adjustKingdomTrust(border.kingdomId, capA.kingdomId, 90);
        ai._adjustKingdomTrust(capC.kingdomId, border.kingdomId, 90);
        ai._adjustKingdomTrust(border.kingdomId, capC.kingdomId, 90);

        for (let i = 0; i < 8; i++) {
            ai.aiTick += 20;
            ai._updateImperialGeopolitics();
        }
        const events = w.majorEvents.filter((e) => e.textKey === 'event.confederation');
        assert.equal(events.length, 1, 'independent border village confederates exactly once (no ping-pong)');
        assert.ok(border.confederatedUntil >= ai.aiTick + CONFEDERATION_COOLDOWN_TICKS - 200, 'confederation cooldown set');
    });

    test('A5: world.clearAll wipes tile metadata, active sets, and chronicle', () => {
        const { w } = makeFlat(16);
        const t = w.getTile(4, 4);
        t.type = TileType.FOREST;
        t.resource = 'gold';
        t.resourceAmount = 7;
        t.blood = 3;
        t.paved = 2;
        t.hasStilts = true;
        t.cleared = true;
        t.zoneOwner = 99;
        w.igniteTile(t, 40);
        w.logEvent('war', 'event.war', 'test');
        w.tickCount = 500;

        w.clearAll();
        const c = w.getTile(4, 4);
        assert.equal(c.type, TileType.DEEP_WATER);
        assert.equal(c.resource, null);
        assert.equal(c.resourceAmount, 0);
        assert.equal(c.blood, 0);
        assert.equal(c.paved, 0);
        assert.equal(c.hasStilts, false);
        assert.equal(c.cleared, false);
        assert.equal(c.zoneOwner, null);
        assert.equal(c.isBurning, false);
        assert.equal(c.fireDuration, 0);
        assert.equal(w.burningTiles.size, 0);
        assert.equal(w.lavaTiles.size, 0);
        assert.equal(w.events.length, 0);
        assert.equal(w.majorEvents.length, 0);
        assert.equal(w.activityEvents.length, 0);
        assert.equal(w.tickCount, 0);
    });

    test('B1: touch distinguishes tap, Hand pan, staggered pinch, and cancel', () => {
        const applied = [];
        const pans = [];
        const zooms = [];
        const listeners = new Map();
        const stubCanvas = {
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
            addEventListener: (k, fn) => listeners.set(k, fn),
            removeEventListener: () => {},
            classList: { add() {}, remove() {}, toggle() {} },
        };
        const prevWin = globalThis.window;
        globalThis.window = { addEventListener() {}, removeEventListener() {} };
        try {
            const cam = {
                screenToTile: (x, y) => ({ x: Math.floor(x / 16), y: Math.floor(y / 16) }),
                panByScreenDelta: (dx, dy) => pans.push([dx, dy]),
                zoomAt: (f, x, y) => zooms.push([f, x, y]),
            };
            const input = new Input(stubCanvas, cam, {
                onApplyTool: (tx, ty) => applied.push([tx, ty]),
            });
            const ev = (type, list) => ({
                type,
                changedTouches: list.map(([id, x, y]) => ({ identifier: id, clientX: x, clientY: y })),
                preventDefault() {},
            });

            // 1. Staggered pinch: finger 1 lands, finger 2 lands, both spread, lift one, lift other
            input._onTouchStart(ev('touchstart', [[1, 100, 100]]));
            assert.equal(applied.length, 0, 'finger 1 does not immediately strike');
            input._onTouchStart(ev('touchstart', [[2, 200, 100]]));
            input._onTouchMove(ev('touchmove', [[1, 80, 100], [2, 220, 100]]));
            input._onTouchEnd(ev('touchend', [[2, 220, 100]]));
            input._onTouchEnd(ev('touchend', [[1, 80, 100]]));
            assert.equal(applied.length, 0, 'pinch never fires tool');
            assert.ok(zooms.length > 0, 'pinch zooms camera');

            // 2. Hand mode single-finger drag pans camera
            input.panMode = true;
            input._onTouchStart(ev('touchstart', [[3, 100, 100]]));
            input._onTouchMove(ev('touchmove', [[3, 140, 115]]));
            input._onTouchEnd(ev('touchend', [[3, 140, 115]]));
            assert.equal(applied.length, 0, 'Hand pan never fires tool');
            assert.deepEqual(pans[pans.length - 1], [40, 15], 'Hand pan moves camera');

            // 3. Single-finger tap applies once
            input.panMode = false;
            input._onTouchStart(ev('touchstart', [[4, 64, 80]]));
            assert.equal(applied.length, 0, 'tap deferred until touchend');
            input._onTouchEnd(ev('touchend', [[4, 64, 80]]));
            assert.deepEqual(applied, [[4, 5]], 'tap applies tool once on release');

            // 4. touchcancel aborts pending tap
            input._onTouchStart(ev('touchstart', [[5, 32, 32]]));
            input._onTouchEnd(ev('touchcancel', [[5, 32, 32]]));
            assert.equal(applied.length, 1, 'touchcancel does not apply tool');
        } finally {
            globalThis.window = prevWin;
        }
    });

    test('B3: reverb routes through sfxBus and ambience one-shots route through ambBus', () => {
        const makeNode = (name) => ({
            name,
            gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} },
            frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
            Q: { value: 1 },
            playbackRate: { value: 1 },
            pan: { value: 0 },
            threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 },
            connections: [],
            connect(dest) { this.connections.push(dest); return dest; },
            disconnect() { this.connections.length = 0; },
            start() {}, stop() {},
        });
        const prevWin = globalThis.window;
        const prevDoc = globalThis.document;
        class FakeCtx {
            constructor() {
                this.state = 'running';
                this.sampleRate = 44100;
                this.currentTime = 0;
                this.destination = makeNode('destination');
                this.nodes = [];
            }
            createGain() { const n = makeNode('gain'); this.nodes.push(n); return n; }
            createDynamicsCompressor() { const n = makeNode('comp'); this.nodes.push(n); return n; }
            createConvolver() { const n = makeNode('conv'); this.nodes.push(n); return n; }
            createStereoPanner() { const n = makeNode('pan'); this.nodes.push(n); return n; }
            createOscillator() { const n = makeNode('osc'); this.nodes.push(n); return n; }
            createBiquadFilter() { const n = makeNode('filter'); this.nodes.push(n); return n; }
            createBufferSource() { const n = makeNode('src'); this.nodes.push(n); return n; }
            createBuffer(ch, len) { return { duration: len / this.sampleRate, getChannelData: () => new Float32Array(len) }; }
            resume() { return Promise.resolve(); }
            suspend() { return Promise.resolve(); }
        }
        globalThis.window = { AudioContext: FakeCtx, addEventListener() {}, removeEventListener() {} };
        globalThis.document = { hidden: false, addEventListener() {} };
        try {
            const audio = new AudioEngine();
            audio.unlock();
            const conv = audio.ctx.nodes.find((n) => n.name === 'conv');
            const ret = conv.connections[0];
            assert.ok(ret.connections.includes(audio.sfxBus), 'reverb return connects to sfxBus');
            assert.ok(!ret.connections.includes(audio.limiter), 'reverb return does not bypass sfxBus into limiter');

            // Birds connect to ambBus, not sfxBus
            audio.volumes.ambience = 1;
            const before = audio.ctx.nodes.length;
            audio.playBirds(1);
            const pans = audio.ctx.nodes.slice(before).filter((n) => n.name === 'pan');
            assert.ok(pans.length > 0, 'playBirds creates a panner');
            assert.ok(pans[0].connections.includes(audio.ambBus), 'birds route to ambBus');
            assert.ok(!pans[0].connections.includes(audio.sfxBus), 'birds do not route to sfxBus');

            // When ambience = 0, playBirds/playCricket/playCrackle do not spawn voices
            audio.volumes.ambience = 0;
            audio._lastPlay.clear();
            const n0 = audio.ctx.nodes.length;
            audio.playBirds(1);
            audio.playCricket(1);
            audio.playCrackle(1);
            assert.equal(audio.ctx.nodes.length, n0, 'ambience one-shots silent when ambience=0');
        } finally {
            globalThis.window = prevWin;
            globalThis.document = prevDoc;
        }
    });

    test('B4: shared flash budget paces alternating screen & large glow flashes and honors flashMode', () => {
        const vfx = new ParticleSystem();
        vfx.setView(0, 0, 640, 360, 640, 360);
        let starts = 0;
        for (let step = 0; step < 5; step++) {
            const beforeScreen = vfx.screenFlash.alpha;
            const beforeFlashes = vfx.flashes.length;
            if (step % 2 === 0) vfx.flashScreen('#ffffff', 0.45, 0.25);
            else vfx.spawnFlash(320, 180, 140, '#fff1c1', 0.25);
            if (vfx.screenFlash.alpha > beforeScreen || vfx.flashes.length > beforeFlashes) starts++;
            vfx.update(0.2); // 0.2s apart over 0.8s total
        }
        assert.ok(starts <= 3, `combined flash starts over 0.8s stayed within WCAG budget (got ${starts})`);

        // Off mode suppresses screen flashes
        vfx.reset();
        vfx.setFlashMode('off');
        vfx.flashScreen('#ffffff', 0.45, 0.25);
        assert.equal(vfx.screenFlash.alpha, 0, 'flashMode=off suppresses screen flashes');

        // Screen-area scaling: radius 45 at zoom 2x on 400x300 covers ~21% (paced), at 0.25x is tiny
        const zoomed = new ParticleSystem();
        zoomed.setView(0, 0, 200, 150, 400, 300); // zoom 2x
        zoomed.spawnFlash(100, 75, 45, '#fff', 0.2);
        zoomed.update(0.15);
        zoomed.spawnFlash(100, 75, 45, '#fff', 0.2);
        assert.equal(zoomed.flashes.length, 1, 'screen-area-aware pacing blocks rapid large glow at zoom 2x');
    });
}
