/**
 * Comprehensive Unit & System Test Suite for RE.Rinascita.
 * Run with: node tests/runTests.mjs
 */

import assert from 'node:assert/strict';
import { CONFIG, TileType, TOOLS, WORLD_PRESETS } from '../js/config.js';
import { SeededRandom, fbm2D } from '../js/noise.js';
import { World } from '../js/world.js';
import { Camera } from '../js/camera.js';
import { findPath, isTileWalkable } from '../js/pathfinding.js';
import { RaceId, RACES } from '../js/race.js';
import { TECH_TREES, MAX_TECH_TIER, getTechName } from '../js/techTree.js';
import { ICONS } from '../js/icons.js';
import { DICTIONARY, I18n } from '../js/i18n.js';
import { AISystem } from '../js/simulationAI.js';
import { AudioEngine } from '../js/audio.js';
import { ParticleSystem } from '../js/vfx.js';
import { GodPowers } from '../js/godPowers.js';
import { SaveManager } from '../js/saveManager.js';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, BUILDING_DEFS, BUILDING_ERA_RULES, isBuildingAllowedInTier } from '../js/building.js';
import { OFFENSIVE_TACTICS, RACE_TACTIC_IDS, DEFENSIVE_DOCTRINES, CombatClass } from '../js/warfare.js';
import { Vessel, VESSEL_SPECS } from '../js/vessel.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  PASS  ${name}`);
    } catch (err) {
        failed++;
        console.error(`  FAIL  ${name}\n        ${err.message}`);
    }
}

console.log('\n=== UNIT TESTS ===');

test('Noise determinism (SeededRandom & fbm2D)', () => {
    const a = new SeededRandom(42);
    const b = new SeededRandom(42);
    assert.equal(a.next(), b.next());
    assert.equal(fbm2D(1.5, 2.5, 99), fbm2D(1.5, 2.5, 99));
});

test('All 4 world presets generate valid grids & resources', () => {
    const w = new World(60, 60, 16);
    for (const p of WORLD_PRESETS) {
        w.generate(p.id, 123);
        assert.equal(w.preset, p.id);
        let resCount = 0;
        for (let y = 0; y < w.height; y++) {
            for (let x = 0; x < w.width; x++) {
                const t = w.tiles[y][x];
                assert.ok(t.elevation >= 0 && t.elevation <= 1);
                if (t.resource) resCount++;
            }
        }
        assert.ok(resCount > 10, `${p.id} should contain resource nodes`);
    }
});

test('Lava vs Water cools into Mountain/Stone', () => {
    const w = new World(20, 20, 16);
    const t = w.getTile(10, 10);
    t.type = TileType.SHALLOW_WATER;
    w.applyToolToTile(10, 10, TileType.LAVA);
    assert.equal(t.type, TileType.MOUNTAIN);
});

test('Fire propagation & burnout converts to Ash', () => {
    const w = new World(20, 20, 16);
    const t = w.getTile(10, 10);
    t.type = TileType.FOREST;
    const origRand = Math.random;
    Math.random = () => 0.99; // Deterministic: prevent random vegetation regrowth on same tick
    try {
        w.igniteTile(t, 2);
        assert.equal(t.isBurning, true);
        w.step();
        w.step();
    } finally {
        Math.random = origRand;
    }
    assert.equal(t.isBurning, false);
    assert.equal(t.type, TileType.ASH);
});

test('Camera round-trip transforms & clamping', () => {
    const cam = new Camera(1920, 1920, 16);
    cam.setViewport(1280, 720);
    cam.fitToWorld();
    const worldPt = cam.screenToWorld(640, 360);
    const screenPt = cam.worldToScreen(worldPt.x, worldPt.y);
    assert.ok(Math.abs(screenPt.x - 640) < 0.01);
    assert.ok(Math.abs(screenPt.y - 360) < 0.01);
    cam.zoomAt(999, 640, 360);
    assert.ok(cam.zoom <= cam.maxZoom);
});

test('Pathfinding respects Deep Ocean & Lava vs fireImmune', () => {
    const w = new World(20, 20, 16);
    w.getTile(5, 5).type = TileType.DEEP_WATER;
    w.getTile(6, 5).type = TileType.LAVA;
    w.getTile(7, 5).type = TileType.GRASS;
    assert.equal(isTileWalkable(w, 5, 5, false), false);
    assert.equal(isTileWalkable(w, 6, 5, false), false);
    assert.equal(isTileWalkable(w, 6, 5, true), true);
    assert.equal(isTileWalkable(w, 7, 5, false), true);
    const path = findPath(w, 7.5, 5.5, 8.5, 5.5, false);
    assert.ok(path.length > 0);
});

test('All 35 races defined & 4 civilized races have 6 unique tech tiers', () => {
    const ids = Object.values(RaceId);
    assert.equal(ids.length, 35);
    for (const id of ids) assert.ok(RACES[id], `Missing race def: ${id}`);
    for (const civ of ['human', 'elf', 'dwarf', 'orc']) {
        assert.ok(RACES[civ].innateTraits.length > 0);
        assert.equal(TECH_TREES[civ].length, MAX_TECH_TIER);
        assert.ok(getTechName(civ, 6, 'vi').length > 0);
        assert.ok(getTechName(civ, 6, 'it').length > 0);
    }
});

test('All 67 tools have bespoke SVG icons & 100% VI/EN/IT parity', () => {
    assert.equal(TOOLS.length, 67);
    for (const tool of TOOLS) {
        assert.ok(ICONS[tool.id], `Missing SVG icon for tool: ${tool.id}`);
        assert.ok(DICTIONARY.en[`tool.${tool.id}`], `Missing en label for tool: ${tool.id}`);
    }
    const enKeys = Object.keys(DICTIONARY.en);
    const viMissing = enKeys.filter((k) => !(k in DICTIONARY.vi));
    const itMissing = enKeys.filter((k) => !(k in DICTIONARY.it));
    assert.deepEqual(viMissing, []);
    assert.deepEqual(itMissing, []);
    const i18n = new I18n();
    assert.equal(i18n.t('missing.key.check'), 'missing.key.check');
});

test('ParticleSystem object pool recycles cleanly with zero leak', () => {
    const vfx = new ParticleSystem(120);
    vfx.spawnExplosion(100, 100, 1.5);
    assert.ok(vfx.activeCount > 0);
    for (let i = 0; i < 60; i++) vfx.update(0.05);
    assert.equal(vfx.activeCount, 0);
});

console.log('\n=== SYSTEM & INTEGRATION TESTS ===');

test('Full ecosystem simulation (villages, roles, tech eras, ages)', () => {
    const w = new World(90, 90, 16);
    w.generate('continents', 777);
    const ai = new AISystem(w, new AudioEngine());
    ai.seedStarterWorld();
    assert.ok(ai.entities.length >= 16);

    for (let i = 0; i < 600; i++) {
        w.step();
        ai.step(0.05);
    }
    assert.ok(ai.villages.length >= 1, 'Villages should auto-found');
    assert.ok(w.events.length + w.activityEvents.length >= 1, 'Chronicle events should log');
    assert.ok(ai.villages.some((v) => v.techLevel >= 1 && v.techPoints >= 0));
});

test('SaveManager v3 round-trip preserves resources, tech, traits, personality, blood, roles, age, laws', () => {
    const w = new World(40, 40, 16);
    w.generate('continents', 555);
    w.ageIndex = 3;
    w.laws.hunger = false;
    w.getTile(20, 20).resource = 'crystal';
    w.getTile(20, 20).resourceAmount = 2;
    w.getTile(21, 21).blood = 3;

    const ai = new AISystem(w, new AudioEngine());
    ai.seedStarterWorld();
    for (let i = 0; i < 120; i++) {
        w.step();
        ai.step(0.05);
    }
    if (ai.villages[0]) {
        ai.villages[0].techLevel = 5;
        ai.villages[0].techPoints = 123;
    }
    if (ai.entities[0]) {
        ai.entities[0].level = 4;
        ai.entities[0].traits = ['veteran', 'strong'];
        ai.entities[0].role = 'leader';
    }

    const fakeEngine = { world: w, ai, camera: { fitToWorld() {} } };
    const snap = SaveManager.serialize(fakeEngine);
    assert.equal(snap.version, 4);

    // Mutate and restore
    w.ageIndex = 0;
    w.laws.hunger = true;
    w.getTile(20, 20).resource = null;
    w.getTile(21, 21).blood = 0;
    SaveManager.deserialize(fakeEngine, snap);

    assert.equal(w.ageIndex, 3);
    assert.equal(w.laws.hunger, false);
    assert.equal(w.getTile(20, 20).resource, 'crystal');
    assert.equal(w.getTile(20, 20).resourceAmount, 2);
    assert.equal(w.getTile(21, 21).blood, 3);
    if (ai.villages[0]) {
        assert.equal(ai.villages[0].techLevel, 5);
        assert.equal(ai.villages[0].techPoints, 123);
    }
    if (ai.entities[0]) {
        assert.equal(ai.entities[0].level, 4);
        assert.equal(ai.entities[0].role, 'leader');
        assert.deepEqual(ai.entities[0].traits, ['veteran', 'strong']);
    }
});

test('GodPowers execute cleanly without throwing', () => {
    const w = new World(60, 60, 16);
    const ai = new AISystem(w, new AudioEngine());
    const vfx = new ParticleSystem(300);
    const gp = new GodPowers(w, ai, vfx, new AudioEngine());
    ai.seedStarterWorld();

    const powers = [
        'res:gold', 'res:iron', 'res:crystal', 'res:berry', 'res:herb', 'res:wheat',
        'rain', 'acid', 'plague', 'heal', 'lightning', 'meteor', 'earthquake', 'tnt',
        'crabzilla', 'ufo', 'peace', 'war', 'inspire', 'crown', 'nuke', 'eraser',
    ];
    for (const p of powers) {
        assert.ok(gp.handles(p), `GodPowers should handle ${p}`);
        gp._lastTriggerAt.clear(); // Bypass realtime cooldown in unit test
        gp.apply(p, 30, 30, 3);
    }
    for (let i = 0; i < 40; i++) vfx.update(0.05);
});

test('Performance benchmark: 200 entities x 100 ticks stays well under 16.67ms/tick', () => {
    const w = new World(120, 120, 16);
    const ai = new AISystem(w, new AudioEngine());
    const vfx = new ParticleSystem(600);
    const races = ['human', 'elf', 'dwarf', 'orc', 'sheep', 'wolf'];
    for (let i = 0; i < 400 && ai.entities.length < 200; i++) {
        ai.spawnEntity(races[i % races.length], 20 + Math.random() * 80, 20 + Math.random() * 80);
    }
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) {
        w.step();
        ai.step(0.05);
        vfx.update(0.05);
    }
    const avgMs = (performance.now() - t0) / 100;
    console.log(`        (avg ${avgMs.toFixed(3)} ms/tick for ${ai.entities.length} entities)`);
    assert.ok(avgMs < 16.67, `Expected <16.67ms/tick (60 FPS budget), got ${avgMs.toFixed(3)}ms`);
});

test('Data-driven hostility: all hostile bosses/monsters attack valid prey & Golem spares Orcs', () => {
    const w = new World(40, 40, 16);
    const ai = new AISystem(w, new AudioEngine());
    const human = new Entity('human', 10, 10, null);
    const orc = new Entity('orc', 11, 10, null);
    const sheep = new Entity('sheep', 12, 10, null);
    const chicken = new Entity('chicken', 13, 10, null);
    const golem = new Entity('golem', 14, 10, null);

    // Every hostile non-civilized species must be hostile to at least one valid prey
    for (const [id, def] of Object.entries(RACES)) {
        if (!def.isHostile || def.isCivilized) continue;
        const unit = new Entity(id, 10, 11, null);
        const candidates = [human, sheep, chicken, orc];
        const hitsAny = candidates.some((c) => c.race !== id && ai._isHostilePair(unit, c));
        assert.ok(hitsAny, `Hostile race '${id}' failed to target any valid prey`);
    }
    // Golem guards against monsters, NOT civilized Orcs
    assert.strictEqual(ai._isHostilePair(golem, orc), false, 'Golem must not attack civilized Orcs');
    const dragon = new Entity('dragon', 15, 10, null);
    assert.strictEqual(ai._isHostilePair(golem, dragon), true, 'Golem should defend against Dragon');
});

test('Kraken spawns cleanly in Deep Ocean & stays aquatic', () => {
    const w = new World(40, 40, 16);
    const ai = new AISystem(w, new AudioEngine());
    w.getTile(10, 10).type = TileType.DEEP_WATER;
    w.getTile(10, 10).elevation = 0.1;
    const kraken = ai.spawnEntity('kraken', 10.5, 10.5);
    assert.ok(kraken !== null, 'Kraken should spawn on DEEP_WATER');
    assert.ok(kraken.isAquatic(), 'Kraken must report isAquatic() === true');
});

test('Civil war persists across diplomacy cycles & SaveManager preserves kingdomId', () => {
    const w = new World(50, 50, 16);
    const ai = new AISystem(w, new AudioEngine());
    const v1 = new Village('human', 10, 10, w);
    const v2 = new Village('human', 30, 30, w);
    // Distinct kingdomIds (rebellion!) at war
    v2.kingdomId = v2.id;
    v1.setRelation(v2.id, 'war');
    v2.setRelation(v1.id, 'war');
    ai.villages.push(v1, v2);
    ai.villageMap.set(v1.id, v1);
    ai.villageMap.set(v2.id, v2);

    // Run diplomacy: same-race war must NOT be forcibly wiped to peace
    const origRand = Math.random;
    Math.random = () => 0.99; // prevent random peace roll
    ai._updateDiplomacy();
    Math.random = origRand;
    assert.ok(v1.isAtWarWith(v2.id), 'Same-race civil war between distinct kingdoms must persist');

    // Conquered village shares captor kingdomId across SaveManager v3 round-trip
    v2.kingdomId = v1.kingdomId;
    const snap = SaveManager.serialize({ world: w, ai, camera: { fitToWorld() {} } });
    const w2 = new World(50, 50, 16);
    const ai2 = new AISystem(w2, new AudioEngine());
    SaveManager.deserialize({ world: w2, ai: ai2, camera: { fitToWorld() {} } }, snap);
    assert.strictEqual(ai2.villages.length, 2);
    assert.strictEqual(ai2.villages[0].kingdomId, ai2.villages[1].kingdomId, 'kingdomId must persist & remap across save/load');
});

test('90 Era Buildings defined (>=15 per tier!) with exclusive minTier/maxTier rules', () => {
    const types = Object.values(BuildingType);
    assert.strictEqual(types.length, 90, `Expected 90 building types, got ${types.length}`);
    for (let tier = 1; tier <= 6; tier++) {
        const count = types.filter((bt) => isBuildingAllowedInTier(bt, tier)).length;
        assert.ok(count >= 15, `Tier ${tier} must have >=15 buildings, got ${count}`);
    }
    for (const t of types) {
        assert.ok(BUILDING_DEFS[t], `Missing BUILDING_DEFS for ${t}`);
        assert.ok(BUILDING_ERA_RULES[t], `Missing BUILDING_ERA_RULES for ${t}`);
    }
    assert.strictEqual(isBuildingAllowedInTier('campfire', 1), true);
    assert.strictEqual(isBuildingAllowedInTier('campfire', 3), false);
    assert.strictEqual(isBuildingAllowedInTier('solar_spire', 3), false);
    assert.strictEqual(isBuildingAllowedInTier('solar_spire', 6), true);
});

test('Hard Era Gates block premature advancement unless fastEvolution is enabled', () => {
    const w = new World(40, 40, 16);
    const v = new Village('human', 20, 20, w);
    v.population = 4;
    v.resources.wood = 5;
    v.resources.stone = 2;
    assert.strictEqual(v.addTech(120, w), false, 'Should block T1->T2 without pop/resources/ScoutPost/Campfire');
    assert.strictEqual(v.techLevel, 1);

    // Fast Evolution law allows immediate testing bypass
    w.laws.fastEvolution = true;
    assert.strictEqual(v.addTech(200, w), true, 'fastEvolution should bypass hard era gate');
    assert.strictEqual(v.techLevel, 2);
});

test('Scout records ore intel & delivers report upon returning to Town Hall', () => {
    const w = new World(50, 50, 16);
    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('human', 20, 20, w);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    ai.villageMap.set(v.id, v);
    const scout = new Entity('human', 20.5, 20.5, v.id);
    scout.role = 'scout';
    scout.scoutPhase = 'return';
    scout.scoutMemory = [{ kind: 'gold', x: 34, y: 22 }];
    scout._updateScout(0.2, ai, v);
    assert.strictEqual(v.knownNodes.length, 1, 'Scout arriving at Town Hall must record gold node in village.knownNodes');
    assert.strictEqual(v.knownNodes[0].kind, 'gold');
    assert.strictEqual(scout.scoutMemory.length, 0, 'Scout memory should clear after reporting');
});

test('v9.0 VFX pools (ShockwaveRing, LightPillar, FloatingText) & SFX methods work cleanly', () => {
    const vfx = new ParticleSystem(1200);
    assert.strictEqual(vfx.maxParticles, 1200);
    vfx.spawnRing(100, 100, 40, '#ffd166', 0.4);
    vfx.spawnPillar(100, 100, '#ffe8a3', 18, 0.5);
    vfx.spawnText(100, 90, 'T2!', '#fff3b0', 0.5);
    assert.strictEqual(vfx.shockwaves.length, 1);
    assert.strictEqual(vfx.pillars.length, 1);
    assert.strictEqual(vfx.texts.length, 1);
    for (let i = 0; i < 20; i++) vfx.update(0.05);
    assert.strictEqual(vfx.shockwaves.length, 0);
    assert.strictEqual(vfx.pillars.length, 0);
    assert.strictEqual(vfx.texts.length, 0);

    const audio = new AudioEngine();
    for (const fn of [
        'playTabChime', 'playRerollDice', 'playPresetSelect', 'playSaveChime', 'playLoadWhoosh',
        'playCoronation', 'playRoyalFuneral', 'playWarHorn', 'playPeaceTreaty', 'playCoupAlarm',
        'playEraAscension', 'playScoutReport', 'playTradeBell', 'playAnvilStrike', 'playSwordClash',
        'playCannonFire', 'playPlasmaZap', 'playPoisonHiss', 'playFrostShatter', 'playPhoenixRebirth',
        'playGolemStomp', 'playUfoHum', 'playCrabzillaRoar', 'playMeteorFall', 'playAcidSizzle',
        'playSolarNova', 'playSeasonShift',
    ]) {
        assert.strictEqual(typeof audio[fn], 'function', `Missing AudioEngine.${fn}`);
        audio[fn](); // Must be safe no-op in headless Node (no AudioContext)
    }
});

test('v9.5 Paved roads, automatic shallow-water bridges & marine resources (fish/pearl/kelp)', () => {
    const w = new World(60, 60, 16);
    w.generate('archipelago', 4242);
    let marineCount = 0;
    for (let y = 0; y < w.height; y++) {
        for (let x = 0; x < w.width; x++) {
            const r = w.tiles[y][x].resource;
            if (r === 'fish' || r === 'pearl' || r === 'kelp') marineCount++;
        }
    }
    assert.ok(marineCount > 0, 'Archipelago world must spawn fish/pearl/kelp marine resources');

    const v = new Village('human', 20, 20, w);
    const bridgeTile = w.getTile(21, 20);
    bridgeTile.type = TileType.SHALLOW_WATER;
    bridgeTile.paved = 0;
    bridgeTile.hasStilts = false;
    w.getTile(22, 20).type = TileType.GRASS;
    w.getTile(20, 20).type = TileType.GRASS;
    v.pavePathToTownHall(22, 20, w, 2);
    assert.strictEqual(bridgeTile.hasStilts, false, 'Roads must stop at water instead of spamming bridges');
    assert.strictEqual(bridgeTile.paved, 0);
    v.resources.wood = 40;
    v.tiles = new Set(['20,20']);
    const built = v.tryBuildSmartBridge(w);
    assert.ok(built >= 1 && v.countBuildings(BuildingType.BRIDGE) >= 1, 'Smart bridge should place BRIDGE over shallow gap');
});

test('v10.0 sanitizeTileForBiome, race Vessel capacities & 5-tier diplomacy/barter trade', () => {
    const w = new World(40, 40, 16);
    const t = w.getTile(10, 10);
    t.type = TileType.GRASS;
    t.resource = 'wheat';
    t.paved = 2;
    t.blood = 1;
    w.applyToolToTile(10, 10, TileType.DEEP_WATER);
    assert.strictEqual(t.resource, null, 'Wheat must be cleared when land becomes DEEP_WATER');
    assert.strictEqual(t.paved, 0);
    assert.strictEqual(t.blood, 0);

    t.resource = 'fish';
    w.applyToolToTile(10, 10, TileType.GRASS);
    assert.strictEqual(t.resource, null, 'Fish must be cleared when water becomes GRASS');

    // Race Vessel capacities (small fishing skiff vs large ocean galleon)
    const ferry = new Vessel('elf', 'fishing', 1, 5, 5);
    assert.strictEqual(ferry.capacity, 2);
    for (let i = 1; i <= 2; i++) assert.strictEqual(ferry.board(i), true);
    assert.strictEqual(ferry.board(3), false, 'Fishing skiff must enforce passenger capacity');
    assert.strictEqual(ferry.disembarkAll().length, 2);
    const galleon = new Vessel('human', 'expedition', 1, 5, 5);
    assert.strictEqual(galleon.isLarge, true);
    assert.strictEqual(galleon.minCrew, 10, 'Ocean galleon must require at least 10 crew before sailing');
    for (let i = 1; i <= 9; i++) galleon.board(i);
    assert.strictEqual(galleon.readyToSail(), false, 'Galleon with 9 crew must NOT sail yet');
    galleon.board(10);
    assert.strictEqual(galleon.readyToSail(), true, 'Galleon with 10 crew is ready to sail');

    // 5-tier diplomacy & specialty barter trade
    const ai = new AISystem(w, new AudioEngine());
    const vH = new Village('human', 8, 8, w);
    const vD = new Village('dwarf', 24, 24, w);
    vH.resources.food = 12;
    vD.resources.iron = 10;
    vH.adjustTrust(vD.kingdomId, 40);
    assert.strictEqual(vH.getRelationTier(vD.kingdomId), 'trade_pact');
    vH.adjustTrust(vD.kingdomId, 30);
    assert.strictEqual(vH.getRelationTier(vD.kingdomId), 'allied');
    assert.strictEqual(ai._executeSpecialtyBarter(vH, vD), true, 'Specialty barter should swap Human food <-> Dwarf iron');
    assert.ok(vH.resources.iron >= 4 && vD.resources.food >= 4);
    vH.adjustTrust(vD.kingdomId, -140);
    assert.strictEqual(vH.getRelationTier(vD.kingdomId), 'war');
});

test('v11.0 Living Civilization Brain: decrees, exclusive taskBoard & skill leveling', () => {
    const w = new World(40, 40, 16);
    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('human', 10, 10, w);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);

    // Decree reacts to famine
    v.population = 10;
    v.resources.food = 5;
    assert.strictEqual(v.evaluateDecree(w, ai), 'survive_famine', 'Low food must trigger survive_famine decree');

    // Decree reacts to war
    const other = new Village('orc', 25, 25, w);
    ai.villages.push(other);
    v.resources.food = 100;
    v.setRelation(other.kingdomId, 'war');
    assert.strictEqual(v.evaluateDecree(w, ai), 'total_war', 'Active war must trigger total_war decree');

    // Task board exclusive claim (seed a known ore node and a blueprint so >=2 jobs exist)
    v.knownNodes.push({ kind: 'iron', x: 12, y: 12 });
    v.buildings.push({ id: 999, type: 'house', x: 11, y: 11, constructed: false, progress: 0 });
    v.refreshTaskBoard(w);
    const e1 = new Entity('human', 10, 10, v.id);
    const e2 = new Entity('human', 11, 10, v.id);
    e1.profession = 'miner';
    e2.profession = 'builder';
    const job1 = v.claimJob(e1, ['mine_ore']);
    const job2 = v.claimJob(e2, ['build']);
    assert.ok(job1 && job2, 'Two citizens should each claim a concrete job from taskBoard');
    assert.notStrictEqual(job1.id, job2.id, 'Two citizens must never claim the same exclusive job');

    // Skill XP leveling (Lv1 -> Lv2)
    assert.strictEqual(e1.skillLevel, 1);
    assert.strictEqual(e1.gainSkillXp(30), true, '30 skillXp should promote Lv1 -> Lv2');
    assert.strictEqual(e1.skillLevel, 2);
});

test('v11.1 Bridge anti-spam & live fishing/explorer Vessel fleet', () => {
    const w = new World(30, 30, 16);
    for (let y = 0; y < 30; y++) {
        for (let x = 0; x < 30; x++) {
            const t = w.getTile(x, y);
            t.type = (x >= 10 && x <= 12) ? TileType.SHALLOW_WATER : TileType.GRASS;
            t.hasStilts = false;
            t.resource = null;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('human', 8, 15, w);
    v.population = 10;
    v.resources.wood = 40;
    for (let y = 12; y <= 18; y++) v.tiles.add(`9,${y}`);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);

    // Build first crossing; verify wood deducted and a second parallel crossing is blocked nearby
    const built1 = v.tryBuildSmartBridge(w);
    if (built1 > 0) {
        assert.strictEqual(v.resources.wood, 40 - built1 * 2, 'Smart bridge must deduct 2 wood per tile');
        assert.strictEqual(v.tryBuildSmartBridge(w), 0, 'Must not stack parallel bridges across the same strait');
    }

    // Coastal fishing vessel spawns from constructed FISHING_HUT and delivers fish
    w.getTile(11, 15).resource = 'fish';
    v.buildings.push({ id: 777, type: 'fishing_hut', x: 9, y: 15, constructed: true, progress: 100 });
    const startFood = v.resources.food;
    ai._updateVessels(0.1);
    assert.strictEqual(ai.vessels.length, 1, 'Coastal village with Fishing Hut must launch a fishing vessel');
    assert.strictEqual(ai.vessels[0].kind, 'fishing');
    for (let i = 0; i < 60; i++) ai._updateVessels(0.5);
    assert.ok(v.resources.food > startFood, 'Fishing vessel must actually harvest and deliver fish to village food');
});

test('v11.2 Social Family System: marriage pairing, childbirth, inheritance & widowed cleanup', () => {
    const w = new World(30, 30, 16);
    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('human', 10, 10, w);
    v.maxPop = 6;
    v.resources.food = 25;
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);

    const a = new Entity('human', 10, 10, v.id);
    const b = new Entity('human', 11, 10, v.id);
    a.gender = 'm';
    b.gender = 'f';
    a.age = a.maxAge * 0.3;
    b.age = b.maxAge * 0.3;
    a.traits = ['wise'];
    b.traits = ['strong'];
    ai.entities.push(a, b);

    // Cycle 1: marry + conceive a child
    ai._updateFamilies();
    assert.strictEqual(a.spouseId, b.id, 'Eligible adults must marry');
    assert.strictEqual(b.spouseId, a.id, 'Marriage link must be symmetric');
    assert.strictEqual(ai.entities.length, 3, 'Married couple with food & housing must bear a child');
    assert.strictEqual(v.resources.food, 21, 'Childbirth must deduct 4 food');
    assert.strictEqual(a.childrenCount, 1);
    assert.strictEqual(b.childrenCount, 1);

    const child = ai.entities[2];
    assert.strictEqual(child.age, 0, 'Newborn starts at age 0');
    assert.deepStrictEqual(child.parentIds, [a.id, b.id]);

    // Deceased spouse frees surviving partner
    b.dead = true;
    ai._updateFamilies();
    assert.strictEqual(a.spouseId, null, 'Surviving spouse must be cleared on death');
    assert.strictEqual(a.spouseName, null);
});

test('v12.0 Full System Parity: SaveManager v4 (family/trust/decree/vessels), child speed & dynasty succession', () => {
    const w = new World(32, 32, 16);
    const ai = new AISystem(w, new AudioEngine());
    const v1 = new Village('human', 8, 8, w);
    const v2 = new Village('dwarf', 20, 20, w);
    v1.activeDecree = 'golden_renaissance';
    v1.adjustTrust(v2.kingdomId, 42);
    ai.villages.push(v1, v2);
    ai.villageMap.set(v1.id, v1);
    ai.villageMap.set(v2.id, v2);

    const p1 = new Entity('human', 8, 8, v1.id);
    const p2 = new Entity('human', 9, 8, v1.id);
    p1.profession = 'scholar';
    p1.skillLevel = 4;
    p1.skillXp = 15;
    p1.age = p1.maxAge * 0.4;
    p2.age = p2.maxAge * 0.4;
    p1.spouseId = p2.id;
    p2.spouseId = p1.id;
    p1.spouseName = p2.name;
    p2.spouseName = p1.name;
    p1.childrenCount = 1;
    p2.childrenCount = 1;

    const child = new Entity('human', 8.5, 8, v1.id);
    child.age = 0;
    child.parentIds = [p1.id, p2.id];
    ai.entities.push(p1, p2, child);
    ai.vessels.push(new Vessel('human', 'fishing', v1.id, 10, 10));

    // Child speed < adult speed
    assert.ok(child.isChild() && child.getSpeed(ai) < p1.getSpeed(ai), 'Children must move slower than adults');

    // Dynasty bloodline bonus favors monarch's biological child
    v1.leaderId = p1.id;
    child.leaderStats = { stewardship: 6, wisdom: 6, warfare: 6, diplomacy: 6 };
    p2.leaderStats = { stewardship: 6, wisdom: 6, warfare: 6, diplomacy: 6 };
    const heir = v1.electNewLeader([p2, child], w, true);
    assert.strictEqual(heir.id, child.id, 'Monarch child should win close succession via bloodline bonus');

    // SaveManager v4 round-trip preserves decree, trust, profession, skillLevel, spouse, parents & vessels
    const mockEngine = { world: w, ai, camera: { fitToWorld() {} } };
    const saved = JSON.parse(JSON.stringify(SaveManager.serialize(mockEngine)));
    assert.strictEqual(saved.version, 4);

    const w2 = new World(32, 32, 16);
    const ai2 = new AISystem(w2, new AudioEngine());
    SaveManager.deserialize({ world: w2, ai: ai2, camera: { fitToWorld() {} } }, saved);
    const rv1 = ai2.villages.find((x) => x.race === 'human');
    const rv2 = ai2.villages.find((x) => x.race === 'dwarf');
    assert.strictEqual(rv1.activeDecree, 'golden_renaissance');
    assert.strictEqual(rv1.getTrust(rv2.kingdomId), 42, 'Trust map must survive Save/Load v4');
    assert.strictEqual(ai2.vessels.length, 1, 'Active vessels must survive Save/Load v4');
    const rp1 = ai2.entities.find((x) => x.profession === 'scholar');
    assert.ok(rp1 && rp1.skillLevel === 4 && rp1.skillXp === 15);
    assert.ok(rp1.spouseId !== null && rp1.spouseName === p2.name, 'Remapped spouseId must survive Save/Load v4');
    const rchild = ai2.entities.find((x) => x.parentIds.length === 2);
    assert.ok(rchild, 'Remapped parentIds must survive Save/Load v4');
});

test('v14.0 Living Chronicle & Legends: relics, favorites, ruined buildings & clickable event coords', () => {
    const w = new World(30, 30, 16);
    w.logEvent('👑', 'event.relic', 'Sword of Test', 12, 18);
    assert.strictEqual(w.majorEvents[0].x, 12);
    assert.strictEqual(w.majorEvents[0].y, 18);

    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('human', 10, 10, w);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    const e = new Entity('human', 10, 10, v.id);
    e.isFavorite = true;
    const baseDmg = e.getDamage(ai);
    e.awardKill();
    e.awardKill();
    e.awardKill();
    assert.ok(e.relic && e.relic.atkBonus >= 3, 'Veteran hero with 3 kills must forge a relic');
    assert.ok(e.getDamage(ai) > baseDmg, 'Forged relic must increase damage');

    // Save/Load preserves favorite, relic & ruined buildings
    v.buildings[0].ruined = true;
    ai.entities.push(e);
    const saved = JSON.parse(JSON.stringify(SaveManager.serialize({ world: w, ai, camera: { fitToWorld() {} } })));
    const w2 = new World(30, 30, 16);
    const ai2 = new AISystem(w2, new AudioEngine());
    SaveManager.deserialize({ world: w2, ai: ai2, camera: { fitToWorld() {} } }, saved);
    assert.strictEqual(ai2.entities[0].isFavorite, true);
    assert.strictEqual(ai2.entities[0].relic.name, e.relic.name);
    assert.strictEqual(ai2.villages[0].buildings[0].ruined, true);
});

test('v16.1 Overseas Colonization: village launches expedition Vessel & settles new island colony', () => {
    const w = new World(48, 32, 16);
    for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 48; x++) {
            const t = w.getTile(x, y);
            const onIslandA = x >= 4 && x <= 14 && y >= 10 && y <= 20;
            const onIslandB = x >= 26 && x <= 38 && y >= 10 && y <= 20;
            t.type = (onIslandA || onIslandB) ? TileType.GRASS : TileType.DEEP_WATER;
            t.zoneOwner = null;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    const home = new Village('human', 10, 15, w);
    home.hasBoats = true;
    home.techLevel = 2;
    home.population = 12;
    home.resources.food = 30;
    home.resources.wood = 25;
    home.buildings.push({ id: 501, type: 'harbor', x: 14, y: 15, constructed: true, progress: 100 });
    ai.villages.push(home);
    ai.villageMap.set(home.id, home);
    for (let i = 0; i < 12; i++) {
        const e = new Entity('human', 13, 15, home.id);
        e.age = e.maxAge * 0.3;
        e.role = i === 0 ? 'leader' : 'worker';
        ai.entities.push(e);
        ai.entityMap.set(e.id, e);
    }

    ai._tryOverseasColonization();
    assert.strictEqual(ai.vessels.length, 1, 'Thriving coastal village must launch an expedition Vessel');
    assert.strictEqual(ai.vessels[0].kind, 'expedition');
    assert.strictEqual(ai.vessels[0].state, 'boarding', 'Galleon must wait in boarding state for 10 crew');

    // Step boarding + voyage + landing
    for (let i = 0; i < 80; i++) ai._updateVessels(0.5);
    assert.strictEqual(ai.villages.length, 2, 'Expedition must found a new colony on Island B');
    const colony = ai.villages[1];
    assert.strictEqual(colony.kingdomId, home.kingdomId, 'Colony must belong to parent kingdom');
    assert.ok(colony.centerX >= 25, 'Colony must settle on the distant unclaimed island');
});

test('v18.0 Unique village names, 90-building AI selection & ocean predator patrol', () => {
    const w = new World(40, 40, 16);
    const ai = new AISystem(w, new AudioEngine());
    const v1 = new Village('human', 10, 10, w);
    v1.name = 'Westcrest';
    ai.villages.push(v1);
    const v2 = new Village('human', 25, 25, w);
    v2.name = 'Westcrest';
    ai._ensureUniqueVillageName(v2);
    assert.strictEqual(v2.name, 'Westcrest II', 'Duplicate village name must receive Roman numeral suffix');

    // Ocean predator patrol spawns in deep water far from villages
    ai.villages.length = 0;
    for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
            w.getTile(x, y).type = TileType.DEEP_WATER;
        }
    }
    ai._spawnAmbientOceanPredators();
    assert.ok(ai.entities.some((e) => e.isAquatic?.()), 'Ambient ocean predator must spawn in deep water');
});

test('v19.0 Urban Planning (districts/rows/boulevard) & Deep Citizen AI (home/work/night/squad)', () => {
    const w = new World(40, 40, 16);
    for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
            w.getTile(x, y).type = TileType.GRASS;
        }
    }
    const v = new Village('human', 20, 20, w);
    assert.strictEqual(v._getBuildingDistrict(BuildingType.HOUSE), 'residential');
    assert.strictEqual(v._getBuildingDistrict(BuildingType.FARM), 'farm');
    assert.strictEqual(v._getBuildingDistrict(BuildingType.SMITHY), 'industrial');
    assert.strictEqual(v._getBuildingDistrict(BuildingType.SHIPYARD), 'waterfront');
    assert.strictEqual(v._getBuildingDistrict(BuildingType.KEEP), 'defense');
    assert.strictEqual(v._getBuildingDistrict(BuildingType.CATHEDRAL), 'civic');

    // Road-First City Block: parcel off planned lane (dx=2, dy=2) scores significantly higher than planned street lane (dx=3, dy=3)
    const blockScore = v._scoreUrbanTile(w, 22, 22, BuildingType.HOUSE, 'residential');
    const laneScore = v._scoreUrbanTile(w, 23, 23, BuildingType.HOUSE, 'residential');
    assert.ok(blockScore > laneScore + 5, 'City-block parcel must beat planned street lane');

    // Family members automatically share the same fixed homeBuildingId & get workplace assigned
    const ai = new AISystem(w, new AudioEngine());
    const h1 = { id: 801, type: BuildingType.HOUSE, x: 22, y: 22, constructed: true, ruined: false, progress: 100 };
    const f1 = { id: 802, type: BuildingType.FARM, x: 25, y: 24, constructed: true, ruined: false, progress: 100 };
    v.buildings.push(h1, f1);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    const dad = new Entity('human', 20, 20, v.id);
    const mom = new Entity('human', 21, 20, v.id);
    const worker = new Entity('human', 21, 21, v.id);
    dad.role = 'leader';
    mom.role = 'soldier';
    worker.role = 'worker';
    worker.profession = 'farmer';
    dad.spouseId = mom.id;
    mom.spouseId = dad.id;
    dad.age = dad.maxAge * 0.3;
    mom.age = mom.maxAge * 0.3;
    worker.age = worker.maxAge * 0.3;
    ai.entities.push(dad, mom, worker);
    ai.entityMap.set(dad.id, dad);
    ai.entityMap.set(mom.id, mom);
    ai.entityMap.set(worker.id, worker);
    ai.step(0.1);
    assert.ok(dad.homeBuildingId !== null && dad.homeBuildingId === mom.homeBuildingId, 'Married couple must share the same homeBuildingId');
    assert.strictEqual(worker.workBuildingId, f1.id, 'Farmer worker must be assigned to constructed Farm workplace');
});

test('v20.0 Canal Excavation from enclosed lake, Relic Inheritance, Guilds & Tax Rate', () => {
    const w = new World(36, 36, 16);
    for (let y = 0; y < 36; y++) {
        for (let x = 0; x < 36; x++) {
            const t = w.getTile(x, y);
            const inLake = x >= 8 && x <= 11 && y >= 14 && y <= 17;
            const inSea = x >= 14;
            t.type = (inLake || inSea) ? TileType.SHALLOW_WATER : TileType.GRASS;
            t.hasStilts = false;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('human', 6, 15, w);
    v.resources.stone = 20;
    v.resources.wood = 20;
    v.buildings.push({ id: 901, type: BuildingType.HARBOR, x: 7, y: 15, constructed: true, ruined: false, progress: 100 });
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);

    // Enclosed lake separated by 2-tile isthmus (x=12,13) from open sea (x>=14)
    const lake = ai._measureWaterBody(8, 15, 75);
    assert.strictEqual(lake.size, 16, 'Enclosed lake should have 16 tiles');
    assert.strictEqual(ai._tryExcavateCanal(v), true, 'First canal dig must carve tile 1 of isthmus');
    assert.strictEqual(ai._tryExcavateCanal(v), true, 'Second canal dig must connect lake to open sea');
    const after = ai._measureWaterBody(8, 15, 75);
    assert.ok(after.size >= 65 || after.touchesEdge, 'Lake must now be connected to open ocean via excavated canal');

    // Relic inheritance on death & clan/guild persistence
    const hero = new Entity('human', 6, 15, v.id);
    const child = new Entity('human', 6, 16, v.id);
    child.parentIds = [hero.id];
    hero.forgeRelic(v, 10);
    const relicName = hero.relic.name;
    hero.dead = true;
    ai.entities.push(hero, child);
    ai.entityMap.set(hero.id, hero);
    ai.entityMap.set(child.id, child);
    ai.step(0.1);
    assert.ok(child.relic && child.relic.name === relicName, 'Deceased hero relic must pass to child heir');
    assert.ok(v.taxRate === 'low' || v.taxRate === 'normal' || v.taxRate === 'high');
});

test('v22.0 Frontier-Only Expansion, Dynamic Urban Radius & Road-First City Blocks', () => {
    const w = new World(40, 40, 16);
    for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
            w.getTile(x, y).type = TileType.GRASS;
            w.getTile(x, y).zoneOwner = null;
        }
    }
    const v = new Village('human', 20, 20, w);
    v.population = 30;
    v.techLevel = 4;
    const beforeTiles = v.tiles.size;
    v.tryExpand(w);
    assert.ok(v.tiles.size >= beforeTiles + 5, 'Frontier-Only expansion must reliably claim outer tiles every call');

    // Dynamic urban radius grows with buildings
    const rSmall = v.getUrbanRadius();
    for (let i = 0; i < 35; i++) v.buildings.push({ id: 2000 + i, type: BuildingType.HOUSE, x: 18, y: 18, constructed: true });
    assert.ok(v.getUrbanRadius() > rSmall, 'Urban radius must expand dynamically as city grows');

    // Planned road grid: Boulevards (dx=0/dy=0) & Ring Road 5 are reserved
    assert.strictEqual(v._isPlannedRoad(0, 4, 15), true);
    assert.strictEqual(v._isPlannedRoad(5, 2, 15), true);
    assert.strictEqual(v._isPlannedRoad(2, 2, 15), false);
});

test('v23.0 Free-Will Autonomy, Anti-Clumping Crowd Cap & Re-homing out of Town Hall', () => {
    const w = new World(40, 40, 16);
    for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
            w.getTile(x, y).type = TileType.GRASS;
            w.getTile(x, y).zoneOwner = null;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    const v = new Village('orc', 20, 20, w);
    for (let y = 12; y <= 28; y++) for (let x = 12; x <= 28; x++) v.claimTile(w, x, y);
    const hallId = v.buildings[0].id;
    const hA = { id: 3001, type: BuildingType.HOUSE, x: 16, y: 16, constructed: true, ruined: false };
    const hB = { id: 3002, type: BuildingType.HOUSE, x: 24, y: 24, constructed: true, ruined: false };
    v.buildings.push(hA, hB);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);

    const citizens = [];
    for (let i = 0; i < 6; i++) {
        const c = new Entity('orc', 20, 20, v.id);
        c.age = c.maxAge * 0.3;
        c.homeBuildingId = hallId; // Originally stuck living in Town Hall!
        citizens.push(c);
        ai.entities.push(c);
        ai.entityMap.set(c.id, c);
    }

    ai.step(0.1);
    assert.ok(citizens.every((c) => c.homeBuildingId === hA.id || c.homeBuildingId === hB.id), 'Citizens must automatically relocate out of Town Hall into newly built Houses');
    assert.strictEqual(citizens[0]._isSpotCrowded(ai, 20, 20, 3), true, 'Spot with 6 citizens must register as crowded');

    // Free-will activity sends citizen outward into nature/frontier instead of staying at Town Hall
    const acted = citizens[0]._chooseFreeWillActivity(ai, v);
    assert.strictEqual(acted, true, 'Citizen should pick a personal free-will activity');
    assert.ok(citizens[0].path.length > 0, 'Free-will activity must generate a real destination path');
});

test('v24.0 Urban Clearing & Road Paving, Confederation & Imperial Mobilization', () => {
    const w = new World(36, 36, 16);
    for (let y = 0; y < 36; y++) {
        for (let x = 0; x < 36; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.FOREST;
            t.zoneOwner = null;
            t.paved = 0;
            t.cleared = false;
        }
    }
    const v = new Village('human', 18, 18, w);
    v.techLevel = 3;
    for (let y = 14; y <= 22; y++) for (let x = 14; x <= 22; x++) v.claimTile(w, x, y);
    const startWood = v.resources.wood;
    const worked = v._maintainUrbanRoadsAndClearing(w);
    assert.ok(worked > 0, 'Urban clearing must clear obstructing trees & pave planned roads');
    assert.ok(v.resources.wood > startWood, 'Clearing urban forest must add timber to village wood');

    // Peaceful confederation when saturated empire is allied & >= 2.2x stronger than neighbor
    const ai = new AISystem(w, new AudioEngine());
    for (let y = 0; y < 36; y++) for (let x = 0; x < 36; x++) w.getTile(x, y).zoneOwner = v.id;
    const minor = new Village('human', 26, 18, w);
    v.doctrine = 'diplomatic';
    v.population = 32;
    minor.population = 10;
    v.adjustTrust(minor.kingdomId, 80);
    ai.villages.push(v, minor);
    ai.villageMap.set(v.id, v);
    ai.villageMap.set(minor.id, minor);
    ai._updateImperialGeopolitics();
    assert.strictEqual(minor.kingdomId, v.kingdomId, 'Saturated allied empire must peacefully confederate smaller allied city-state');
});

test('v25.0 Sustainable Forestry Conservation Lock, Consolidated Empires & Blood-Feud Peace Refusal', () => {
    const w = new World(36, 36, 16);
    for (let y = 0; y < 36; y++) {
        for (let x = 0; x < 36; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.zoneOwner = null;
            t.paved = 0;
            t.cleared = false;
        }
    }
    const v = new Village('human', 18, 18, w);
    for (let y = 12; y <= 24; y++) for (let x = 12; x <= 24; x++) v.claimTile(w, x, y);
    // Only 4 forest tiles -> below Conservation Lock (< 14)!
    for (let i = 0; i < 4; i++) w.getTile(13 + i, 13).type = TileType.FOREST;
    assert.strictEqual(v.getForestReserveCount(w), 4);
    v.resources.wood = 2;
    v.refreshTaskBoard(w, []);
    const hasReplant = v.taskBoard.some((j) => j.kind === 'replant_tree');
    const hasChop = v.taskBoard.some((j) => j.kind === 'chop_wood');
    assert.strictEqual(hasReplant, true, 'Conservation lock (< 14 forest) must issue replant_tree jobs');
    assert.strictEqual(hasChop, false, 'Conservation lock (< 14 forest) must halt chop_wood jobs');

    // Blood Hegemon / Blood Feud refuses auto-peace at warTimer >= 100
    const ai = new AISystem(w, new AudioEngine());
    const empA = new Village('orc', 10, 18, w);
    const empB = new Village('elf', 28, 18, w);
    empA.doctrine = 'blood_hegemon';
    empA.population = 20;
    empB.population = 20;
    empA.bloodFeuds.add(empB.kingdomId);
    empA.setRelation(empB.id, 'war');
    empB.setRelation(empA.id, 'war');
    empA.warTimer = 100;
    ai.villages.push(empA, empB);
    ai.villageMap.set(empA.id, empA);
    ai.villageMap.set(empB.id, empB);
    const origRand = Math.random;
    Math.random = () => 0.1; // < 0.82 -> refuse peace!
    try {
        ai._updateImperialGeopolitics();
    } finally {
        Math.random = origRand;
    }
    assert.strictEqual(empA.isAtWarWith(empB.id), true, 'Blood-Feud empire must reject peace treaty while strong (pop >= 8)');
});

test('v26.0 20 Racial Offensive Tactics, 6 Defensive Doctrines, Live Siege Conquest & Anti-Clumping Fixes', () => {
    // 1. Verify 4 races x 5 unique offensive tactics = 20 tactics, and 6 active defensive doctrines
    assert.strictEqual(Object.keys(OFFENSIVE_TACTICS).length, 20, 'Must define exactly 20 offensive tactics');
    for (const r of ['human', 'elf', 'dwarf', 'orc']) {
        assert.strictEqual(RACE_TACTIC_IDS[r].length, 5, `${r} must have 5 unique offensive tactics`);
    }
    assert.strictEqual(Object.keys(DEFENSIVE_DOCTRINES).length, 6, 'Must define 6 active defensive doctrines');

    // 2. Verify soldiers CAN destroy enemy Watchtowers & CONQUER a fortified city via captureProgress!
    const w = new World(44, 30, 16);
    for (let y = 0; y < 30; y++) {
        for (let x = 0; x < 44; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.zoneOwner = null;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    const orcCity = new Village('orc', 10, 15, w);
    const humanCity = new Village('human', 26, 15, w);
    orcCity.techLevel = 3;
    orcCity.buildings.push(new Building(BuildingType.BARRACKS, 11, 15, orcCity.id, true));
    orcCity.buildings.push(new Building(BuildingType.SMITHY, 12, 15, orcCity.id, true));
    // Give defender 1 Watchtower + 12 civilians + 3 defenders (previously IMPOSSIBLE to conquer because members.length > 2!)
    const tower = new Building(BuildingType.WATCHTOWER, 23, 15, humanCity.id, true);
    humanCity.buildings.push(tower);
    orcCity.setRelation(humanCity.id, 'war');
    humanCity.setRelation(orcCity.id, 'war');
    orcCity.warTargetVillageId = humanCity.id;
    ai.villages.push(orcCity, humanCity);
    ai.villageMap.set(orcCity.id, orcCity);
    ai.villageMap.set(humanCity.id, humanCity);

    // Spawn 16 Orc soldiers (including Siege & Vanguard) + 12 Human citizens (3 soldiers + 9 workers)
    for (let i = 0; i < 16; i++) {
        const s = new Entity('orc', 12 + (i % 4), 13 + Math.floor(i / 4), orcCity.id);
        s.age = s.maxAge * 0.25;
        s.role = 'soldier';
        s.unitClass = i < 4 ? CombatClass.SIEGE : (i < 10 ? CombatClass.VANGUARD : CombatClass.CAVALRY);
        s.syncMilitaryStats(orcCity);
        ai.entities.push(s);
        ai.entityMap.set(s.id, s);
    }
    for (let i = 0; i < 12; i++) {
        const h = new Entity('human', 25 + (i % 3), 13 + Math.floor(i / 3), humanCity.id);
        h.age = h.maxAge * 0.25;
        h.role = i < 3 ? 'soldier' : 'worker';
        ai.entities.push(h);
        ai.entityMap.set(h.id, h);
    }

    let conquered = false;
    let sawDefenseDoctrine = false;
    let sawCampaign = false;
    for (let step = 0; step < 520; step++) {
        ai.step(0.2);
        if (ai.campaigns.size > 0) sawCampaign = true;
        if (humanCity.activeDefense) sawDefenseDoctrine = true;
        if (humanCity.kingdomId === orcCity.kingdomId) {
            conquered = true;
            break;
        }
    }
    assert.strictEqual(sawCampaign, true, 'Warring empire must launch an organized ArmyGroup campaign');
    assert.strictEqual(sawDefenseDoctrine, true, 'Attacked city must activate one of the 6 defensive doctrines');
    assert.strictEqual(conquered, true, 'Organized army must breach Watchtower & conquer fortified city without killing 100% of civilians!');

    // 3. Anti-Clumping Fix #1: Hungry citizen in REST when village food === 0 MUST escape to GATHER instead of freezing!
    const w2 = new World(24, 24, 16);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) w2.getTile(x, y).type = TileType.GRASS;
    const ai2 = new AISystem(w2, new AudioEngine());
    const v2 = new Village('human', 12, 12, w2);
    v2.resources.food = 0;
    const farm1 = new Building(BuildingType.FARM, 10, 12, v2.id, true);
    const farm2 = new Building(BuildingType.FARM, 14, 12, v2.id, true);
    v2.buildings.push(farm1, farm2);
    ai2.villages.push(v2);
    ai2.villageMap.set(v2.id, v2);
    const leader2 = new Entity('human', 12, 12, v2.id);
    leader2.role = 'leader';
    const guard2 = new Entity('human', 11, 12, v2.id);
    guard2.role = 'soldier';
    const hungry = new Entity('human', 12.2, 12.2, v2.id);
    hungry.age = hungry.maxAge * 0.3;
    hungry.profession = 'farmer';
    hungry.hunger = 80;
    hungry.state = 'rest';
    const worker2 = new Entity('human', 12.5, 12.5, v2.id);
    worker2.age = worker2.maxAge * 0.3;
    worker2.profession = 'farmer';
    for (const e of [leader2, guard2, hungry, worker2]) {
        ai2.entities.push(e);
        ai2.entityMap.set(e.id, e);
    }
    for (let i = 0; i < 20; i++) ai2.step(0.2);
    assert.notStrictEqual(hungry.state, 'rest', 'Hungry citizen must break out of REST loop when village food === 0');
    assert.ok(hungry.workBuildingId !== null && worker2.workBuildingId !== null, 'Both farmer workers must receive workplace assignments');
    assert.notStrictEqual(hungry.workBuildingId, worker2.workBuildingId, 'Load-balanced workplace assignment must spread farmers across both Farms instead of piling into Farm 1');
});

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
