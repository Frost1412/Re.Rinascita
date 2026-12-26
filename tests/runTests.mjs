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
import { TECH_TREES, MAX_TECH_TIER, TECH_THRESHOLDS, getTechName } from '../js/techTree.js';
import { ICONS } from '../js/icons.js';
import { DICTIONARY, I18n } from '../js/i18n.js';
import { AISystem } from '../js/simulationAI.js';
import { AudioEngine } from '../js/audio.js';
import { ParticleSystem } from '../js/vfx.js';
import { GodPowers } from '../js/godPowers.js';
import { SaveManager, SAVE_VERSION } from '../js/saveManager.js';
import { Entity, EntityState } from '../js/entity.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, BUILDING_DEFS, BUILDING_ERA_RULES, isBuildingAllowedInTier, occupyFootprint, getFootprint, buildingDoorTile, buildingDoorPoint, footprintOfType, BUILDING_FOOTPRINT_CLASS, restoreLegacyFootprint, distToBuilding } from '../js/building.js';
import { ArmyGroup, OFFENSIVE_TACTICS, RACE_TACTIC_IDS, DEFENSIVE_DOCTRINES, CombatClass } from '../js/warfare.js';
import { Vessel, VESSEL_SPECS } from '../js/vessel.js';
import { setSimRandomOverride } from '../js/simContext.js';
import { compileSprite, flipPixels, downsamplePixels, parseColor, stackSprites, pickDirection } from '../js/art/spriteCompiler.js';
import { SpriteAtlas, spriteKey } from '../js/art/spriteAtlas.js';
import { resolvePalette, kingdomRamp, eraBand, KINGDOM_CHARS, RACE_PALETTES } from '../js/art/palettes.js';
import { NATURE_SPRITES, NATURE_VARIANTS, compileNature } from '../js/art/sprites/nature.js';
import { compileSkiff } from '../js/art/sprites/vessels.js';
import { WorldPass, footprintSortY } from '../js/render/worldPass.js';
import { composePerson, compilePerson, compileStatusIcon, figureHeight, posePlan, personPalette, rotatePart, TOOLS as PERSON_TOOLS, ANIM_FRAMES, WORK_KINDS, CARRY_ITEMS, STATUS_ICONS, PERSON_RACES, AGES, FEET_Y } from '../js/art/sprites/people.js';
import { facingFromVector, selectPose, workKindFor, carryFor, weaponFor, statusFor, poseCode, lookKey, lookForEntity } from '../js/render/characterSprites.js';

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
    // Deterministic: prevent random vegetation regrowth on same tick
    withRandom([0.99], () => {
        w.igniteTile(t, 2);
        assert.equal(t.isBurning, true);
        w.step();
        w.step();
    });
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
    assert.equal(snap.version, SAVE_VERSION);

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
    withRandom([0.99], () => ai._updateDiplomacy()); // prevent random peace roll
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
    // (the 3x3 Town Hall covers x 19..21, y 18..20 with its door on (20,20): put the strait south of it)
    const bridgeTile = w.getTile(20, 21);
    bridgeTile.type = TileType.SHALLOW_WATER;
    bridgeTile.paved = 0;
    bridgeTile.hasStilts = false;
    w.getTile(20, 22).type = TileType.GRASS;
    w.getTile(20, 20).type = TileType.GRASS;
    v.pavePathToTownHall(20, 22, w, 2);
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
    // Bridge sources limited to the shore column (the starter claim is now radius 5, wider than the 6-tile anti-spam window)
    v.tiles = new Set();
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
    // A1: children are never crowned — a minor offspring loses to an adult even with the bloodline bonus...
    const regent = v1.electNewLeader([p2, child], w, true);
    assert.strictEqual(regent.id, p2.id, 'A child must never be chosen as heir while an adult exists');
    assert.notStrictEqual(child.role, 'leader');
    // ...but once of age, the monarch's offspring wins a close succession via the bloodline bonus.
    v1.leaderId = p1.id;
    p2.role = 'worker';
    child.age = child.maxAge * 0.2;
    const heir = v1.electNewLeader([p2, child], w, true);
    assert.strictEqual(heir.id, child.id, 'Monarch offspring should win close succession via bloodline bonus');
    child.age = 0;
    child.role = 'worker';

    // SaveManager v4 round-trip preserves decree, trust, profession, skillLevel, spouse, parents & vessels
    const mockEngine = { world: w, ai, camera: { fitToWorld() {} } };
    const saved = JSON.parse(JSON.stringify(SaveManager.serialize(mockEngine)));
    assert.strictEqual(saved.version, SAVE_VERSION);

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
    // (anchors are footprint top-left tiles: the 2x2 house at (21,21) covers dx/dy 1..2, inside the block)
    const blockScore = v._scoreUrbanTile(w, 21, 21, BuildingType.HOUSE, 'residential');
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
    ai._lastOfRace = () => false; // peace refusal between two lone towns: the last-town capitulation (tests/lastStand.mjs) is off here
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
    withRandom([0.1], () => ai._updateImperialGeopolitics()); // < 0.82 -> refuse peace!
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
    ai._lastOfRace = () => false; // conquest of a lone town: the last-town capitulation (tests/lastStand.mjs) is off here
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
    // A5 peace-buying and refugee exodus are covered in npcAiA5.mjs; this siege is fought to the end.
    ai._tryBuyPeace = () => false;
    humanCity.exodusDone = true;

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
    assert.ok(ai.entities.every((e) => ai.entityMap.get(e.id) === e), 'Every live entity (including newborns) must be registered in entityMap');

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
    leader2.age = leader2.maxAge * 0.3; // A1: only adults may lead / serve (children are demoted)
    leader2.role = 'leader';
    const guard2 = new Entity('human', 11, 12, v2.id);
    guard2.age = guard2.maxAge * 0.3;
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
    // Farms add food at random and each entity only runs its FSM every 5th tick (id % 5),
    // so keep the pantry empty for the whole window: otherwise the citizen may correctly
    // go home to eat before its first decision and the test measures the wrong thing.
    // The first state after REST must be GATHER (emergency forage), not a timed-out IDLE.
    let firstStateAfterRest = null;
    for (let i = 0; i < 20; i++) {
        v2.resources.food = 0;
        ai2.step(0.2);
        if (firstStateAfterRest === null && hungry.state !== 'rest') firstStateAfterRest = hungry.state;
    }
    assert.strictEqual(firstStateAfterRest, 'gather', 'Hungry citizen must break out of REST loop to GATHER when village food === 0');
    assert.ok(hungry.workBuildingId !== null && worker2.workBuildingId !== null, 'Both farmer workers must receive workplace assignments');
    assert.notStrictEqual(hungry.workBuildingId, worker2.workBuildingId, 'Load-balanced workplace assignment must spread farmers across both Farms instead of piling into Farm 1');
});

test('v27.0 Split Wildlife Budget, Eternal Corral Ranching, Real Hunting & Wildlife Conservation Lock', () => {
    // 1. Corral persists permanently through Tier 6
    assert.strictEqual(isBuildingAllowedInTier(BuildingType.CORRAL, 1), true);
    assert.strictEqual(isBuildingAllowedInTier(BuildingType.CORRAL, 6), true, 'CORRAL must remain valid in Tier 6');

    // 2. Independent Wildlife Budget: even when civilized cap (maxEntities) is 100% full, wildlife still spawns!
    const w = new World(40, 40, 16);
    for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 40; x++) {
            const t = w.getTile(x, y);
            t.type = (x + y) % 5 === 0 ? TileType.FOREST : TileType.GRASS;
            t.zoneOwner = null;
            t.paved = 0;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    ai.maxEntities = 4; // Fill civilized cap to 4/4!
    const v = new Village('human', 20, 20, w);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    for (let i = 0; i < 4; i++) {
        const c = ai.spawnEntity('human', 20 + i * 0.2, 20, v.id);
        c.age = c.maxAge * 0.3;
    }
    assert.strictEqual(ai.spawnEntity('human', 20, 21, v.id), null, 'Civilized spawn must respect maxEntities cap');

    ai._updateWildlifeEcosystem();
    const sheep = ai.entities.filter((e) => e.isAlive() && e.race === RaceId.SHEEP);
    assert.ok(sheep.length > 0, 'Wildlife ecosystem must repopulate sheep even when civilized cap is full');

    // 3. Predator restraint: Wolves spare animals inside a Corral and spare last 3 wild animals
    const corral = new Building(BuildingType.CORRAL, 16, 16, v.id, true);
    v.buildings.push(corral);
    occupyFootprint(w, corral);
    const penned = ai.spawnEntity(RaceId.SHEEP, 17.5, 17.5, null);
    penned.corralId = corral.id;
    const wolf = ai.spawnEntity(RaceId.WOLF, 17, 17, null);
    assert.strictEqual(ai._isHostilePair(wolf, penned), false, 'Predators must not attack livestock inside a Corral');

    // Remove wild sheep until <= 3 remain, verify Wolves spare the last 3 wild sheep!
    for (const s of sheep.slice(0, Math.max(0, sheep.length - 2))) ai._removeEntity(s);
    const wildSheepLeft = ai.entities.find((e) => e.isAlive() && e.race === RaceId.SHEEP && e.corralId === null);
    if (wildSheepLeft) {
        assert.strictEqual(ai._isHostilePair(wolf, wildSheepLeft), false, 'Predator restraint must spare last <= 3 wild animals');
    }

    // 4. Corral sustainable ranching: restocks, breeds, and yields meat while keeping >= 2 breeding stock!
    ai._removeEntity(penned); // start empty corral
    v.resources.food = 30;
    v.resources.meat = 0;
    ai._updateCorralRanching(); // Restocks 2 starter stock
    const initialHerd = ai.entities.filter((e) => e.isAlive() && e.corralId === corral.id);
    assert.strictEqual(initialHerd.length, 2, 'Empty corral must restock 2 breeding stock');
    // Pinned rolls: breeding is a 55% chance per cycle, and 8 straight misses (~0.2%) made this flaky.
    withRandom([0.3], () => {
        for (let cycle = 0; cycle < 8; cycle++) {
            for (const a of ai.entities) if (a.corralId === corral.id) a.age = a.maxAge * 0.7;
            ai._updateCorralRanching();
        }
    });
    const finalHerd = ai.entities.filter((e) => e.isAlive() && e.corralId === corral.id);
    assert.ok(v.resources.meat > 0, `Corral ranching must harvest meat sustainably (got ${v.resources.meat})`);
    assert.ok(finalHerd.length >= 2, `Corral must always retain >= 2 breeding stock (got ${finalHerd.length})`);

    // 5. Wildlife Conservation Lock + Real Hunting: < 4 wild game blocks hunt_game -> tends Corral; >= 4 wild game issues hunt_game and harvests meat!
    for (const e of ai.entities.slice()) {
        if (!e.raceDef.isCivilized && e.corralId === null) ai._removeEntity(e);
    }
    v.resources.meat = 0;
    v.resources.food = 10;
    v.refreshTaskBoard(w, ai);
    assert.strictEqual(v.taskBoard.some((j) => j.kind === 'hunt_game'), false, 'Conservation lock (< 4 wild game) must block hunt_game');
    assert.strictEqual(v.taskBoard.some((j) => j.kind === 'tend_corral'), true, 'Conservation lock must issue tend_corral instead');

    for (let i = 0; i < 5; i++) ai.spawnEntity(RaceId.BOAR, 22 + (i % 3), 22 + Math.floor(i / 3), null);
    v.refreshTaskBoard(w, ai);
    const huntJob = v.taskBoard.find((j) => j.kind === 'hunt_game');
    assert.ok(huntJob, 'When >= 4 wild game exist and meat is low, taskBoard must issue hunt_game');

    // Hunter carries meat back to village & SaveManager preserves meat
    const hunter = ai.entities.find((e) => e.isAlive() && e.villageId === v.id && !e.isChild());
    const targetBoar = ai.getEntity(huntJob.targetEntityId);
    hunter.x = targetBoar.x;
    hunter.y = targetBoar.y;
    hunter.target = { kind: 'hunt', entityId: targetBoar.id, x: targetBoar.x, y: targetBoar.y };
    hunter.state = EntityState.DEFEND;
    hunter.stateTimer = 10;
    hunter.attackCooldown = 0;
    for (let step = 0; step < 30; step++) {
        hunter.update(0.5, ai);
        if (!targetBoar.isAlive() && v.resources.meat > 0) break;
    }
    assert.ok(hunter.inventory.meat > 0 || v.resources.meat > 0, 'Hunter must harvest meat from hunted wild game');
    const saved = SaveManager.serialize({ world: w, ai, camera: { fitToWorld() {} } });
    const wLoaded = new World(40, 40, 16);
    const aiLoaded = new AISystem(wLoaded, new AudioEngine());
    SaveManager.deserialize({ world: wLoaded, ai: aiLoaded, camera: { fitToWorld() {} } }, JSON.parse(JSON.stringify(saved)));
    const vLoaded = aiLoaded.villages[0];
    assert.strictEqual(vLoaded.resources.meat, v.resources.meat, 'SaveManager must preserve village.resources.meat');
    assert.deepStrictEqual(aiLoaded.checkInvariants(), [], 'Loaded world after v27.0 ranching/hunting must pass all invariants');
});

test('v28.0 Mandatory Town Hall Demolition, Direct Land Annexation, Tribe A Buildings & Peace Mutual Aid', () => {
    // 1. Mandatory Town Hall demolition: captureProgress stays 0 while defender Town Hall still stands!
    const w = new World(60, 40, 16);
    for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 60; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.zoneOwner = null;
            t.paved = 0;
        }
    }
    const ai = new AISystem(w, new AudioEngine());
    ai._lastOfRace = () => false; // conquest of a lone town: the last-town capitulation (tests/lastStand.mjs) is off here
    const orc = new Village('orc', 10, 20, w);
    const human = new Village('human', 26, 20, w); // dist = 16 <= 28 -> Direct Land Annexation!
    human.exodusDone = true; // A5: the last human town's refugees have already left (exodus tested in npcAiA5.mjs)
    orc.setRelation(human.id, 'war');
    human.setRelation(orc.id, 'war');
    ai.villages.push(orc, human);
    ai.villageMap.set(orc.id, orc);
    ai.villageMap.set(human.id, human);

    const oLeader = new Entity('orc', 10, 20, orc.id);
    oLeader.role = 'leader';
    ai.entities.push(oLeader); ai.entityMap.set(oLeader.id, oLeader);

    // Put 5 Orc attackers inside Human plaza while Human TOWN_HALL still has full HP -> captureProgress MUST stay 0!
    for (let i = 0; i < 5; i++) {
        const s = new Entity('orc', 25 + (i % 3), 19 + Math.floor(i / 3), orc.id);
        s.age = s.maxAge * 0.3;
        s.role = 'soldier';
        ai.entities.push(s); ai.entityMap.set(s.id, s);
    }
    const humanHall = human.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
    for (let i = 0; i < 4; i++) {
        const hc = new Entity('human', 28, 22, human.id);
        hc.age = hc.maxAge * 0.3;
        hc.role = 'worker';
        ai.entities.push(hc); ai.entityMap.set(hc.id, hc);
    }

    for (let i = 0; i < 4; i++) ai.step(0.2);
    assert.ok(humanHall.hp > 0, 'Sanity check: Town Hall still has HP');
    assert.strictEqual(human.captureProgress, 0, 'Cannot capture city while enemy Town Hall is still intact!');

    // Now smash Human's Town Hall -> captureProgress rises to 100% -> Orc directly annexes all Human land!
    const humanTileKeys = Array.from(human.tiles);
    humanHall.takeDamage(humanHall.maxHp + 50);
    for (let i = 0; i < 30; i++) {
        ai.step(0.25);
        if (human.annexedInto === orc.id) break;
    }
    assert.strictEqual(human.annexedInto, orc.id, 'Nearby defeated village must be directly annexed into conqueror');
    assert.strictEqual(ai.villageMap.has(human.id), false, 'Annexed village shell must be removed cleanly');
    for (const k of humanTileKeys) {
        const [tx, ty] = k.split(',').map(Number);
        assert.strictEqual(w.getTile(tx, ty).zoneOwner, orc.id, `Annexed tile ${k} must transfer zoneOwner to Tribe A (orc)`);
    }
    assert.ok(orc.buildings.some((b) => b.styleRace === 'orc' && !b.constructed), 'Conqueror must stamp Tribe A blueprints on annexed land');
    assert.strictEqual(orc.buildings.filter((b) => b.type === BuildingType.TOWN_HALL).length, 1, 'Annexed village must not leave a duplicate Town Hall');
    assert.deepStrictEqual(ai.checkInvariants(), [], 'Direct annexation must satisfy every world invariant');

    // 2. Distant Province Conversion (> 28 tiles): old Town Hall demolished, v.race becomes captor.race, new Tribe A Town Hall blueprint placed + SaveManager preserves styleRace!
    const dwarf = new Village('dwarf', 48, 20, w); // dist from orc(10,20) = 38 > 28 -> Province Conversion!
    dwarf.setRelation(orc.id, 'war');
    orc.setRelation(dwarf.id, 'war');
    ai.villages.push(dwarf);
    ai.villageMap.set(dwarf.id, dwarf);
    const oldDwarfHall = dwarf.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
    const oldDwarfHallId = oldDwarfHall.id;
    const oldHouse = new Building(BuildingType.HOUSE, 44, 18, dwarf.id, true);
    dwarf.buildings.push(oldHouse);
    occupyFootprint(w, oldHouse);
    ai._conquerVillage(dwarf, orc, []);
    assert.strictEqual(dwarf.race, 'orc', 'Distant province must adopt conqueror race for future architecture & roads');
    const newDwarfHall = dwarf.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
    assert.ok(newDwarfHall && newDwarfHall.id !== oldDwarfHallId && !newDwarfHall.constructed && newDwarfHall.styleRace === 'orc', 'Province must replace demolished Town Hall with a new unconstructed Tribe A Town Hall blueprint');
    assert.strictEqual(oldHouse.styleRace, 'dwarf', 'Intact captured heritage buildings remember original racial style');

    const saved = SaveManager.serialize({ world: w, ai, camera: { fitToWorld() {} } });
    const w2 = new World(60, 40, 16);
    const ai2 = new AISystem(w2, new AudioEngine());
    SaveManager.deserialize({ world: w2, ai: ai2, camera: { fitToWorld() {} } }, JSON.parse(JSON.stringify(saved)));
    const d2 = ai2.villages.find((v) => v.race === 'orc' && v.buildings.some((b) => b.styleRace === 'dwarf'));
    assert.ok(d2, 'SaveManager must preserve building.styleRace across save/load');
    assert.deepStrictEqual(ai2.checkInvariants(), [], 'Province conversion + SaveManager must pass all invariants');

    // 3. Peace Treaty & Allied Mutual Aid + Joint Builders + Peace Connector Road!
    const w3 = new World(50, 40, 16);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 50; x++) { w3.getTile(x, y).type = TileType.GRASS; w3.getTile(x, y).paved = 0; }
    const ai3 = new AISystem(w3, new AudioEngine());
    const allyA = new Village('human', 10, 20, w3);
    const allyB = new Village('elf', 28, 20, w3);
    allyA.setRelation(allyB.id, 'peace');
    allyB.setRelation(allyA.id, 'peace');
    allyA.adjustTrust(allyB.kingdomId, 60);
    allyB.adjustTrust(allyA.kingdomId, 60);
    allyA.resources.food = 80;
    allyA.resources.wood = 80;
    allyA.resources.stone = 60;
    allyB.resources.food = 4;
    allyB.resources.wood = 4;
    allyB.resources.stone = 2;
    const bpB = new Building(BuildingType.HOUSE, 25, 18, allyB.id, false);
    allyB.buildings.push(bpB);
    occupyFootprint(w3, bpB);
    ai3.villages.push(allyA, allyB);
    ai3.villageMap.set(allyA.id, allyA);
    ai3.villageMap.set(allyB.id, allyB);

    for (let i = 0; i < 4; i++) {
        const wkr = new Entity('human', 26, 19, allyA.id); // Builders ready near border!
        wkr.age = wkr.maxAge * 0.3;
        wkr.role = i === 0 ? 'leader' : 'worker';
        wkr.profession = 'builder';
        ai3.entities.push(wkr); ai3.entityMap.set(wkr.id, wkr);
    }
    const bCit = new Entity('elf', 28, 20, allyB.id);
    bCit.role = 'leader';
    ai3.entities.push(bCit); ai3.entityMap.set(bCit.id, bCit);

    ai3._updatePeaceMutualAid();
    assert.ok(allyB.resources.food >= 18 && allyB.resources.wood >= 16, 'Peaceful partner A must send food & wood aid to needy partner B');
    const alliedBuilders = ai3.entities.filter((e) => e.villageId === allyA.id && e.target?.kind === 'ally_build' && e.target.villageId === allyB.id);
    assert.ok(alliedBuilders.length >= 1, 'Ally A must dispatch builders (ally_build) to help finish Ally B blueprint');
    for (let s = 0; s < 30; s++) {
        for (const ab of alliedBuilders) ab.update(0.4, ai3);
        if (bpB.constructed) break;
    }
    assert.strictEqual(bpB.constructed, true, 'Dispatched allied builders from Tribe A must finish building Tribe B structure');
    let roadCount = 0;
    for (let x = 11; x < 28; x++) if (w3.getTile(x, 20).paved > 0) roadCount++;
    assert.ok(roadCount >= 3, 'Nearby peaceful partners must pave connecting peace roads between cities');
});

// ===================== Lifecycle & invariant regressions (logic-review phase 2) =====================

/** Flat all-grass world with an AISystem and the given villages registered. */
function makeFlatWorld(size = 60) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.zoneOwner = null;
        }
    }
    const ai = new AISystem(w, null);
    return { w, ai };
}
function addVillages(ai, ...villages) {
    for (const v of villages) {
        ai.villages.push(v);
        ai.villageMap.set(v.id, v);
    }
}
function declareWar(a, b) {
    a.setRelation(b.id, 'war');
    b.setRelation(a.id, 'war');
}

test('H2 Removing a wiped-out village clears diplomacy, war targets, campaigns & its vessels', () => {
    const { w, ai } = makeFlatWorld();
    w.getTile(30, 30).type = TileType.DEEP_WATER;
    const home = new Village('human', 10, 10, w);
    const enemy = new Village('orc', 45, 45, w);
    addVillages(ai, home, enemy);
    declareWar(home, enemy);
    home.warTargetVillageId = enemy.id;
    home.trust.set(enemy.kingdomId, -60);
    home.bloodFeuds.add(enemy.kingdomId);
    const soldier = ai.spawnEntity('human', 10.5, 10.5, home.id);
    soldier.role = 'soldier';
    const camp = new ArmyGroup(home, enemy, OFFENSIVE_TACTICS[RACE_TACTIC_IDS.human[0]], false);
    camp.phase = 'marching';
    camp.memberIds.push(soldier.id);
    soldier.campaignId = camp.id;
    soldier.state = 'defend';
    soldier.target = { kind: 'building', buildingId: enemy.buildings[0].id, villageId: enemy.id, x: 45.5, y: 45.5 };
    ai.campaigns.set(camp.id, camp);
    ai.vessels.push(new Vessel('orc', 'fishing', enemy.id, 30.5, 30.5));

    ai.step(0.05); // enemy has 0 population and nobody nearby to capture it -> deleted

    assert.strictEqual(ai.villageMap.has(enemy.id), false, 'Empty village must be removed');
    assert.strictEqual(home.isAtWar(), false, 'War against a deleted village must not persist');
    assert.strictEqual(home.diplomacy.has(enemy.id), false);
    assert.strictEqual(home.trust.has(enemy.kingdomId), false, 'Trust toward a dead kingdom is dropped');
    assert.strictEqual(home.bloodFeuds.size, 0, 'Blood feud toward a dead kingdom is dropped');
    assert.strictEqual(home.warTargetVillageId, null);
    assert.strictEqual(ai.campaigns.size, 0, 'Campaign against the deleted village is disbanded');
    assert.strictEqual(soldier.campaignId, null);
    assert.strictEqual(soldier.target, null, 'Disbanded soldier drops its siege target');
    assert.strictEqual(ai.vessels.length, 0, 'Vessels of the deleted village are discarded');
    assert.deepStrictEqual(ai.checkInvariants(), []);
});

test('H3 Warship bombards once per live campaign, then goes home and is decommissioned', () => {
    // a) Stale docked warship with no campaign & no war never sails or bombards.
    {
        const { w, ai } = makeFlatWorld();
        const a = new Village('human', 10, 10, w);
        const b = new Village('orc', 40, 40, w);
        addVillages(ai, a, b);
        for (let y = 0; y < 60; y++) for (let x = 24; x < 34; x++) w.tiles[y][x].type = TileType.SHALLOW_WATER;
        const ship = new Vessel('human', 'warship', a.id, 25.5, 25.5);
        ship.beachhead = { x: 34, y: 25 };
        ship.targetVillageId = b.id;
        ship.state = 'docked';
        ai.vessels.push(ship);
        let assaults = 0;
        const log = w.logEvent.bind(w);
        w.logEvent = (...args) => { if (args[1] === 'event.navalAssault') assaults++; return log(...args); };
        for (let i = 0; i < 20 * 120; i++) ai._updateVessels(0.05);
        const hall = b.buildings.find((x) => x.type === BuildingType.TOWN_HALL);
        assert.strictEqual(assaults, 0, 'Peace-time warship must never bombard');
        assert.strictEqual(hall.hp, hall.maxHp);
        assert.strictEqual(ai.vessels.includes(ship), false, 'Orphan warship is discarded');
    }
    // b) Live campaign: one landing + one bombardment, passengers ashore, ship gone afterwards.
    {
        const { w, ai } = makeFlatWorld();
        const a = new Village('human', 10, 10, w);
        const b = new Village('orc', 45, 25, w);
        addVillages(ai, a, b);
        declareWar(a, b);
        for (let y = 0; y < 60; y++) for (let x = 24; x < 34; x++) w.tiles[y][x].type = TileType.SHALLOW_WATER;
        const camp = new ArmyGroup(a, b, OFFENSIVE_TACTICS[RACE_TACTIC_IDS.human[0]], true);
        camp.phase = 'naval';
        ai.campaigns.set(camp.id, camp);
        const ship = new Vessel('human', 'warship', a.id, 25.5, 25.5);
        ship.tx = 33.5;
        ship.ty = 25.5;
        ship.beachhead = { x: 34, y: 25 };
        ship.targetVillageId = b.id;
        ship.campaignId = camp.id;
        ship.state = 'outbound';
        camp.vesselId = ship.id;
        ai.vessels.push(ship);
        const crew = [];
        for (let i = 0; i < 3; i++) {
            const e = ai.spawnEntity('human', 10.5 + i, 10.5, a.id);
            e.role = 'soldier';
            e.campaignId = camp.id;
            camp.memberIds.push(e.id);
            ship.board(e.id);
            e.onVesselId = ship.id;
            e.x = ship.x;
            e.y = ship.y;
            crew.push(e);
        }
        let assaults = 0;
        const log = w.logEvent.bind(w);
        w.logEvent = (...args) => { if (args[1] === 'event.navalAssault') assaults++; return log(...args); };
        for (let i = 0; i < 20 * 120; i++) ai._updateVessels(0.05);
        assert.strictEqual(assaults, 1, 'Exactly one amphibious landing per warship');
        assert.ok(crew.every((e) => e.onVesselId === null), 'All marines disembarked');
        assert.ok(crew.every((e) => isTileWalkable(w, Math.floor(e.x), Math.floor(e.y))), 'Marines landed on walkable ground');
        assert.strictEqual(ai.vessels.includes(ship), false, 'Warship decommissioned after its landing');
        assert.strictEqual(camp.phase, 'assaulting');
    }
});

test('H4 Discarded vessels unload passengers onto land (village loss, boarding timeout)', () => {
    // a) Owner village disappears while a passenger is aboard.
    {
        const { w, ai } = makeFlatWorld();
        w.tiles[30][30].type = TileType.DEEP_WATER;
        const v = new Village('human', 20, 20, w);
        addVillages(ai, v);
        const e = ai.spawnEntity('human', 20.5, 20.5, v.id);
        const ship = new Vessel('human', 'expedition', v.id, 30.5, 30.5);
        ship.state = 'boarding';
        ship.board(e.id);
        e.onVesselId = ship.id;
        e.x = ship.x;
        e.y = ship.y;
        ai.vessels.push(ship);
        ai.villageMap.delete(v.id);
        ai.villages.length = 0;
        ai._updateVessels(0.05);
        assert.strictEqual(ai.vessels.length, 0);
        assert.strictEqual(e.onVesselId, null, 'Passenger must be released from the discarded vessel');
        assert.ok(w.getTile(Math.floor(e.x), Math.floor(e.y)).isLand(), 'Passenger placed on land');
    }
    // b) Non-warship that never gathers its crew times out instead of boarding forever.
    {
        const { w, ai } = makeFlatWorld();
        for (let y = 28; y < 33; y++) for (let x = 28; x < 33; x++) w.tiles[y][x].type = TileType.DEEP_WATER;
        const v = new Village('human', 15, 15, w);
        addVillages(ai, v);
        const e = ai.spawnEntity('human', 15.5, 15.5, v.id);
        const ship = new Vessel('human', 'expedition', v.id, 30.5, 30.5);
        ship.state = 'boarding';
        ship.board(e.id);
        e.onVesselId = ship.id;
        e.x = ship.x;
        e.y = ship.y;
        ai.vessels.push(ship);
        for (let i = 0; i < 20 * 21; i++) ai._updateVessels(0.05);
        assert.strictEqual(ai.vessels.includes(ship), false, 'Boarding vessel must time out');
        assert.strictEqual(e.onVesselId, null);
        assert.ok(w.getTile(Math.floor(e.x), Math.floor(e.y)).isLand());
        e.update(0.2, ai); // no longer frozen by the early return for passengers
        assert.deepStrictEqual(ai.checkInvariants(), []);
    }
});

test('H5/H14 Stuck campaigns fall back & time out; disbanded soldiers stop sieging neutral cities', () => {
    const { w, ai } = makeFlatWorld();
    const a = new Village('human', 8, 8, w);
    const b = new Village('orc', 50, 50, w);
    addVillages(ai, a, b);
    declareWar(a, b);
    const camp = new ArmyGroup(a, b, OFFENSIVE_TACTICS[RACE_TACTIC_IDS.human[0]], true);
    camp.phase = 'naval';
    camp.vesselId = 987654; // warship already sunk
    ai.campaigns.set(camp.id, camp);
    const soldiers = [];
    for (let i = 0; i < 3; i++) {
        const e = ai.spawnEntity('human', 8.5 + i, 8.5, a.id);
        e.role = 'soldier';
        e.campaignId = camp.id;
        e.state = 'defend';
        camp.memberIds.push(e.id);
        soldiers.push(e);
    }
    ai._rebuildSpatialHash();
    ai._updateWarfareCampaigns(1.5);
    assert.strictEqual(camp.phase, 'marching', 'Naval wave without its warship continues overland');
    for (let i = 0; i < 45 && ai.campaigns.has(camp.id); i++) ai._updateWarfareCampaigns(1.5);
    assert.strictEqual(ai.campaigns.has(camp.id), false, 'A phase exceeding 60 s disbands the campaign');
    for (const e of soldiers) {
        assert.strictEqual(e.campaignId, null);
        assert.strictEqual(e.state, 'idle');
        assert.strictEqual(e.target, null);
    }

    // Peace signed mid-siege: Branch A drops the building target instead of demolishing a neutral city.
    const sieger = soldiers[0];
    const hall = b.buildings[0];
    sieger.state = 'defend';
    sieger.target = { kind: 'building', buildingId: hall.id, villageId: b.id, x: hall.x + 0.5, y: hall.y + 0.5 };
    sieger.x = hall.x + 1.2;
    sieger.y = hall.y + 0.5;
    a.setRelation(b.id, 'peace');
    b.setRelation(a.id, 'peace');
    sieger._stateDefend(0.2, ai);
    assert.strictEqual(sieger.target, null);
    assert.strictEqual(hall.hp, hall.maxHp, 'Neutral building must not be damaged');
});

test('H6/H8/M2/M4 Ruins stay listed, stop counting, and are rebuilt through normal construction', () => {
    const { w } = makeFlatWorld(40);
    const v = new Village('human', 20, 20, w);
    const house = new Building(BuildingType.HOUSE, 22, 22, v.id, true);
    v.buildings.push(house);
    v.recalcMaxPop();
    const popWithHouse = v.maxPop;
    assert.strictEqual(house.takeDamage(1e6), true);
    v.recalcMaxPop();
    assert.ok(v.buildings.includes(house), 'Ruin remains on the map');
    assert.strictEqual(house.ruined, true);
    assert.strictEqual(house.constructed, false, 'A ruin is not a constructed building');
    assert.ok(v.maxPop < popWithHouse, 'Ruined house no longer provides housing');
    assert.strictEqual(v.countActive(BuildingType.HOUSE), 0);
    assert.strictEqual(v.countBuildings(BuildingType.HOUSE), 1, 'countBuildings still sees it (no duplicate blueprint)');
    assert.strictEqual(v.getPendingBlueprint(), null, 'Ruins are not handed out as blueprints');

    // Era requirements ignore ruins
    for (const t of [BuildingType.CAMPFIRE, BuildingType.SCOUT_POST]) v.buildings.push(new Building(t, 18, 18 + v.buildings.length, v.id, true));
    v.buildings.push(new Building(BuildingType.HOUSE, 17, 17, v.id, true));
    assert.ok(v.getMissingBuildingsForNextTier().includes(BuildingType.HOUSE), 'Ruined house does not satisfy the 2-house era gate');

    // Rebuild job names the exact ruin; rebuilding goes through construction
    v.refreshTaskBoard(w);
    const job = v.taskBoard.find((j) => j.kind === 'rebuild_ruin');
    assert.ok(job && job.buildingId === house.id, 'rebuild_ruin job carries the ruin id');
    v.recalcMaxPop();
    const popWhileRuined = v.maxPop;
    house.resetForRebuild();
    assert.strictEqual(house.ruined, false);
    assert.strictEqual(house.constructed, false);
    assert.strictEqual(v.getPendingBlueprint(), house);
    while (!house.addWork(10)) { /* build it */ }
    v.recalcMaxPop();
    assert.strictEqual(v.maxPop, popWhileRuined + BUILDING_DEFS[BuildingType.HOUSE].popBonus, 'Rebuilt house provides housing again');

    // Era upgrade skips ruins
    const cf = new Building(BuildingType.CAMPFIRE, 15, 15, v.id, true);
    cf.takeDamage(1e6);
    v.buildings.push(cf);
    v.techLevel = 3;
    v.upgradeObsoleteBuildings();
    assert.strictEqual(cf.type, BuildingType.CAMPFIRE, 'Ruined building is not converted by an era upgrade');
});

test('H7 Unbuilt blueprints produce nothing; finished buildings do', () => {
    const run = (constructed) => {
        const { w, ai } = makeFlatWorld(40);
        const v = new Village('human', 20, 20, w);
        addVillages(ai, v);
        for (let i = 0; i < 5; i++) {
            const lib = new Building(BuildingType.LIBRARY, 5 + i, 5, v.id, constructed);
            lib.buildWork = 1e9; // never finishes during the test
            v.buildings.push(lib);
        }
        v.festivalSeason = 0;
        const e = ai.spawnEntity('human', 20.5, 20.5, v.id);
        e.hunger = 0;
        const before = v.techPoints;
        for (let i = 0; i < 20; i++) ai.step(0.1);
        return v.techPoints - before;
    };
    assert.ok(run(false) < 0.5, 'LIBRARY blueprints must not yield knowledge');
    assert.ok(run(true) > 5, 'Constructed libraries yield knowledge');
});

test('Soak: multi-race total war keeps every cross-object invariant', () => {
    const w = new World(60, 60, 16);
    w.generate('continents', 4242);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    // Villages are founded during the run (none exist right after seeding), so collect the races of
    // every village seen; the end state may legitimately be a single conqueror.
    const races = new Set();
    let maxVillages = 0;
    let sawCampaign = false;
    for (let i = 0; i < 2500; i++) {
        w.step();
        ai.step(0.15);
        for (const v of ai.villages) races.add(v.race);
        maxVillages = Math.max(maxVillages, ai.villages.length);
        if (i === 200) {
            for (const a of ai.villages) for (const b of ai.villages) if (a.kingdomId !== b.kingdomId) a.setRelation(b.id, 'war');
        }
        if (ai.campaigns.size > 0) sawCampaign = true;
        if (i % 100 === 99) {
            const violations = ai.checkInvariants();
            assert.deepStrictEqual(violations, [], `Invariant violations at step ${i + 1}`);
        }
    }
    assert.ok(races.size >= 2 || maxVillages >= 2, 'Several civilizations were simulated');
    assert.ok(sawCampaign, 'Total war launched at least one campaign');
});

// ===================== Citizen FSM, economy & diplomacy regressions (logic-review phase 3) =====================

/**
 * Runs fn with both the seeded simulation RNG (simRandom) and Math.random replaced by one shared
 * fixed repeating sequence (consumed in call order, as before the seeded RNG existed); always restores both.
 */
function withRandom(seq, fn) {
    const orig = Math.random;
    let i = 0;
    const next = () => seq[i++ % seq.length];
    Math.random = next;
    const prevOverride = setSimRandomOverride(next);
    try {
        return fn();
    } finally {
        Math.random = orig;
        setSimRandomOverride(prevOverride);
    }
}
const FIXED_RANDOM = [0.91, 0.37, 0.73, 0.12, 0.58, 0.84, 0.29, 0.66];

function adult(ai, race, x, y, villageId) {
    const e = new Entity(race, x, y, villageId);
    e.age = e.maxAge * 0.3;
    e.role = 'worker';
    ai._registerEntity(e);
    return e;
}
function tick(ai, e, n = 1) {
    for (let i = 0; i < n; i++) {
        ai._rebuildSpatialHash();
        e.update(0.25, ai);
    }
}
function restSpot(e, v) {
    const ang = (e.id * 2.39996) % (Math.PI * 2);
    return { x: v.centerX + 0.5 + Math.cos(ang) * 1.35, y: v.centerY + 0.5 + Math.sin(ang) * 1.35 };
}

test('H12 Night sleep lasts until rested and light again; fatigue recovers at the REST rate', () => {
    withRandom(FIXED_RANDOM, () => {
        const { w, ai } = makeFlatWorld(40);
        const v = new Village('human', 20, 20, w);
        v.resources.food = 100;
        addVillages(ai, v);
        w.getNightFactor = () => 1;
        const e = adult(ai, 'human', 0, 0, v.id);
        Object.assign(e, restSpot(e, v));
        e.memory.fatigue = 80;
        e.hunger = 10;
        e.stateTimer = 99;
        let updates = 0;
        while (updates < 40) {
            tick(ai, e);
            updates++;
            if (e.state !== 'rest') break;
            assert.strictEqual(e.memory.restReason, 'sleep');
            // Rested in the middle of the night: stays in bed until the light comes.
            if (e.memory.fatigue < 20) w.getNightFactor = () => 0.3;
        }
        assert.notStrictEqual(e.state, 'rest', 'up in the morning');
        assert.ok(e.memory.fatigue < 20, `Woke up only once rested (fatigue ${e.memory.fatigue.toFixed(1)})`);
        assert.ok(updates <= 22, `fatigue 80 -> <20 took ${updates} updates (REST rate is 12/s = 3 per update)`);
        for (let i = 0; i < 4; i++) {
            tick(ai, e);
            assert.notStrictEqual(e.memory.restReason, 'sleep', 'Night rule does not immediately re-trigger after a full rest');
        }
    });
});

test('H13 Workers ignore unreachable threats, give up hitless fights and leave DEFEND when starving', () => {
    withRandom(FIXED_RANDOM, () => {
        const { w, ai } = makeFlatWorld(40);
        for (let y = 0; y < 40; y++) for (let x = 26; x < 40; x++) w.getTile(x, y).type = TileType.DEEP_WATER;
        w.getNightFactor = () => 0;
        const v = new Village('human', 20, 20, w);
        v.resources.food = 200;
        addVillages(ai, v);
        const e = adult(ai, 'human', 24.5, 20.5, v.id);
        const kraken = ai.spawnEntity('kraken', 28.5, 20.5);
        assert.ok(kraken);
        for (let i = 0; i < 40; i++) {
            kraken.x = 28.5;
            kraken.y = 20.5;
            tick(ai, e);
            assert.ok(!(e.state === 'defend' && e.target?.entityId === kraken.id), 'Never DEFENDs against a kraken in deep water');
        }
        ai._removeEntity(kraken);

        // Give-up timer: a foe that is never hit is dropped after ~6 s and ignored for a while.
        // (A4: a lone civilian now runs from a wolf instead of fighting it, so a soldier is used here.)
        const wolf = ai.spawnEntity('wolf', 12.5, 20.5);
        const g = adult(ai, 'human', 8.5, 20.5, v.id);
        g.role = 'soldier';
        g.state = 'defend';
        g.target = { kind: 'entity', entityId: wolf.id, x: wolf.x, y: wolf.y };
        g.stateTimer = 99;
        let gaveUpAfter = -1;
        for (let i = 0; i < 40 && gaveUpAfter < 0; i++) {
            wolf.x = Math.min(38, g.x + 4);
            wolf.y = 20.5;
            tick(ai, g);
            // Dropping the foe is giving up: a soldier then regroups (still DEFEND, no target foe) or idles.
            if (!(g.state === 'defend' && g.target?.entityId === wolf.id)) gaveUpAfter = (i + 1) * 0.25;
        }
        assert.ok(gaveUpAfter > 0 && gaveUpAfter <= 6.5, `gave up after ${gaveUpAfter}s`);
        assert.strictEqual(g.memory.ignoreThreatId, wolf.id);
        wolf.x = g.x + 3;
        tick(ai, g);
        assert.ok(!(g.state === 'defend' && g.target?.entityId === wolf.id), 'Ignored foe is not re-targeted immediately');

        // A starving non-combatant drops DEFEND to go eat.
        const s = adult(ai, 'human', 18.5, 18.5, v.id);
        const wolf2 = ai.spawnEntity('wolf', 20.5, 18.5);
        s.state = 'defend';
        s.target = { kind: 'entity', entityId: wolf2.id, x: wolf2.x, y: wolf2.y };
        s.hunger = 92;
        tick(ai, s);
        assert.strictEqual(s.state, 'rest');
        // A4: facing a wolf she cannot beat alone she eats in a shelter instead of at home.
        assert.ok(['eat', 'shelter'].includes(s.memory.restReason), s.memory.restReason);
    });
});

test('M1 Movement re-plans when the goal changes and a state change drops the old route', () => {
    withRandom(FIXED_RANDOM, () => {
        const { w, ai } = makeFlatWorld(40);
        w.getNightFactor = () => 0;
        const v = new Village('human', 20, 20, w);
        v.resources.food = 100;
        addVillages(ai, v);
        const e = adult(ai, 'human', 10.5, 10.5, v.id);
        e.path = [{ x: 2.5, y: 2.5 }]; // stale stroll route away from home
        e.hunger = 90;
        e.stateTimer = 5;
        const before = Math.hypot(e.x - 20.5, e.y - 20.5);
        tick(ai, e, 8);
        assert.strictEqual(e.state, 'rest');
        const after = Math.hypot(e.x - 20.5, e.y - 20.5);
        assert.ok(after < before - 2, `REST walks home (dist ${before.toFixed(1)} -> ${after.toFixed(1)})`);
        assert.ok(!e.path.some((p) => p.x === 2.5 && p.y === 2.5), 'Old route was dropped');

        // _moveToward recomputes when the requested goal moved > 1 tile from pathGoal
        e.path = [{ x: 11, y: 11 }, { x: 12, y: 12 }];
        e.pathGoal = { x: 12, y: 12 };
        e.pathCooldown = 0;
        e._moveToward(0.25, ai, 30.5, 10.5);
        assert.ok(e.pathGoal && e.pathGoal.x === 30.5 && e.pathGoal.y === 10.5, 'pathGoal follows the new goal');
    });
});

test('M14 Gatherers and builders give up unreachable targets and skip them for a while', () => {
    withRandom(FIXED_RANDOM, () => {
        const { w, ai } = makeFlatWorld(40);
        w.getNightFactor = () => 0;
        // Island at (5,5) ringed by deep water
        for (let y = 2; y <= 8; y++) for (let x = 2; x <= 8; x++) w.getTile(x, y).type = TileType.DEEP_WATER;
        w.getTile(5, 5).type = TileType.GRASS;
        w.getTile(5, 5).resource = 'berry';
        const v = new Village('human', 20, 20, w);
        v.resources.food = 10;
        addVillages(ai, v);
        const e = adult(ai, 'human', 12.5, 12.5, v.id);
        e.state = 'gather';
        e.target = { kind: 'resource', resourceType: 'food', x: 5.5, y: 5.5 };
        e.stateTimer = 99;
        let gaveUp = -1;
        for (let i = 0; i < 60 && gaveUp < 0; i++) {
            e.hunger = 0;
            tick(ai, e);
            if (e.target?.x !== 5.5) gaveUp = (i + 1) * 0.25;
        }
        assert.ok(gaveUp > 0 && gaveUp <= 12, `gather target dropped after ${gaveUp}s`);
        assert.ok(e._isSkippedTarget('t:5,5'), 'Unreachable tile is on the skip list');
        for (let i = 0; i < 30; i++) {
            const n = e._findNearestResource(ai, v);
            assert.ok(!n || Math.floor(n.x) !== 5 || Math.floor(n.y) !== 5, 'Skipped tile is not picked again');
        }

        const bp = new Building(BuildingType.HOUSE, 5, 5, v.id, false);
        v.buildings.push(bp);
        const b = adult(ai, 'human', 12.5, 14.5, v.id);
        b.state = 'build';
        b.target = { kind: 'building', buildingId: bp.id, x: 5.5, y: 5.5 };
        let quit = -1;
        for (let i = 0; i < 60 && quit < 0; i++) {
            b.hunger = 0;
            tick(ai, b);
            if (b.state !== 'build') quit = (i + 1) * 0.25;
        }
        assert.ok(quit > 0 && quit <= 12, `builder quit after ${quit}s`);
        assert.ok(b._isSkippedTarget(`b:${bp.id}`));
        b.state = 'build';
        b.target = { kind: 'building', buildingId: bp.id, x: 5.5, y: 5.5 };
        tick(ai, b);
        assert.notStrictEqual(b.state, 'build', 'Skipped blueprint is not resumed');
    });
});

test('M15 Resting citizens only eat carried food when hungry and keep resting', () => {
    withRandom(FIXED_RANDOM, () => {
        const { w, ai } = makeFlatWorld(40);
        const v = new Village('human', 20, 20, w);
        v.resources.food = 100;
        addVillages(ai, v);
        w.getNightFactor = () => 1;
        const e = adult(ai, 'human', 10.5, 10.5, v.id);
        e.inventory.food = 3;
        e.hunger = 0;
        e.memory.fatigue = 90;
        e.state = 'gather';
        for (let i = 0; i < 5; i++) {
            tick(ai, e);
            assert.strictEqual(e.state, 'rest');
        }
        assert.strictEqual(e.inventory.food, 3, 'No snacking at hunger ~0');

        e.hunger = 60;
        tick(ai, e);
        assert.strictEqual(e.inventory.food, 2, 'Hungry sleeper eats one carried ration');
        assert.strictEqual(e.state, 'rest', 'Eating does not end the rest');
    });
});

test('M16 Herb/kelp harvests are carried as herb and deposited into village herb stock', () => {
    const { w, ai } = makeFlatWorld(40);
    const v = new Village('human', 20, 20, w);
    addVillages(ai, v);
    w.getTile(10, 10).resource = 'herb';
    const e = adult(ai, 'human', 10.5, 10.5, v.id);
    e.state = 'gather';
    e.target = { kind: 'resource', resourceType: 'herb', x: 10.6, y: 10.6 };
    e.stateTimer = 0;
    e._stateGather(0.25, ai, v);
    assert.ok(e.inventory.herb > 0, 'Herb harvested as herb');
    assert.strictEqual(e.inventory.food, 0, 'Herb is not credited as food');

    e.x = 20.5;
    e.y = 20.5;
    e.inventory.herb = 4;
    const food0 = v.resources.food;
    const herb0 = v.resources.herb;
    e._stateGather(0.25, ai, v);
    assert.strictEqual(v.resources.herb, herb0 + 4);
    assert.strictEqual(v.resources.food, food0);
    assert.strictEqual(e.inventory.herb, 0);
});

test('Hungry children go home and eat', () => {
    withRandom(FIXED_RANDOM, () => {
        const { w, ai } = makeFlatWorld(40);
        w.getNightFactor = () => 0;
        const v = new Village('human', 20, 20, w);
        v.resources.food = 50;
        addVillages(ai, v);
        const kid = new Entity('human', 0, 0, v.id);
        kid.age = 0;
        ai._registerEntity(kid);
        Object.assign(kid, restSpot(kid, v));
        assert.ok(kid.isChild());
        kid.hunger = 85;
        tick(ai, kid, 6);
        assert.ok(kid.hunger < 40, `child ate (hunger ${kid.hunger.toFixed(0)})`);
        assert.ok(v.resources.food < 50, 'Village pantry was used');
    });
});

test('M3 Every era has a buildable food producer; tier-6 Nursery/Greenhouse feed the city and get farm jobs', () => {
    const measure = (type) => withRandom([0.01, 0.05, 0.11, 0.02], () => {
        const { w, ai } = makeFlatWorld(40);
        w.laws.expansion = false;
        w.laws.hunger = false;
        const v = new Village('human', 20, 20, w);
        addVillages(ai, v);
        adult(ai, 'human', 20.5, 20.5, v.id).hunger = 0;
        if (type) v.buildings.push(new Building(type, 24, 20, v.id, true));
        v.resources.food = 50;
        // 12 s window: long enough that the fixed 4-value RNG cycle's phase does not decide the outcome
        for (let k = 0; k < 120; k++) ai.step(0.1);
        return v.resources.food - 50;
    });
    const baseline = measure(null);
    const foodTypes = Object.entries(BUILDING_ERA_RULES).filter(([, r]) => r.roleTag === 'food').map(([t]) => t);
    const producers = foodTypes.filter((t) => measure(t) > baseline + 4);
    assert.ok(producers.includes(BuildingType.NURSERY), 'Nursery (tier-6 Farm successor) produces food');
    assert.ok(producers.includes(BuildingType.GREENHOUSE), 'Greenhouse produces food');
    for (let tier = 1; tier <= MAX_TECH_TIER; tier++) {
        assert.ok(producers.some((t) => isBuildingAllowedInTier(t, tier)), `tier ${tier} has a buildable food producer`);
    }

    const { w, ai } = makeFlatWorld(40);
    const v = new Village('human', 20, 20, w);
    addVillages(ai, v);
    v.resources.food = 0;
    v.population = 10;
    v.buildings.push(new Building(BuildingType.NURSERY, 24, 20, v.id, true));
    v.buildings.push(new Building(BuildingType.GREENHOUSE, 16, 20, v.id, true));
    v.refreshTaskBoard(w);
    const farmJobs = v.taskBoard.filter((j) => j.kind === 'farm');
    // Farm jobs point at each building's door (x + door.dx + 0.5)
    const doorX = (type, ax) => ax + BUILDING_DEFS[type].door.dx + 0.5;
    assert.ok(farmJobs.some((j) => j.x === doorX(BuildingType.NURSERY, 24)) && farmJobs.some((j) => j.x === doorX(BuildingType.GREENHOUSE, 16)), 'Task board sends farmers to Nursery & Greenhouse');
});

/** Village with everything needed to pass the tier 1 -> 2 gate. */
function gateReadyVillage(w) {
    const v = new Village('human', 20, 20, w);
    v.population = 8;
    v.resources.wood = 50;
    v.resources.stone = 50;
    v.hasBoats = true;
    for (const [t, x] of [[BuildingType.CAMPFIRE, 14], [BuildingType.SCOUT_POST, 16], [BuildingType.HOUSE, 24], [BuildingType.HOUSE, 26]]) {
        v.buildings.push(new Building(t, x, 14, v.id, true));
    }
    v.getRulerModifiers = () => ({ techMult: 1 });
    return v;
}

test('M5 Tech points stop accumulating at the next era cost while a gate blocks', () => {
    const { w } = makeFlatWorld(40);
    const v = gateReadyVillage(w);
    v.population = 2; // gate blocked
    v.addTech(1000, w);
    assert.strictEqual(v.techLevel, 1);
    assert.strictEqual(v.techPoints, TECH_THRESHOLDS[1]);
    v.addTech(500, w);
    assert.strictEqual(v.techPoints, TECH_THRESHOLDS[1], 'Still capped');
    v.population = 8; // gate opens
    v.addTech(0, w);
    assert.strictEqual(v.techLevel, 2, 'Advances exactly one era');
    assert.strictEqual(v.techPoints, 0, 'No banked surplus to chain further eras');
});

test('M6 One era cost table drives both addTech and nextTechCost', () => {
    assert.deepStrictEqual([...TECH_THRESHOLDS], [0, 45, 110, 210, 360, 580]);
    const { w } = makeFlatWorld(40);
    const v = gateReadyVillage(w);
    for (let lvl = 1; lvl < MAX_TECH_TIER; lvl++) {
        v.techLevel = lvl;
        assert.strictEqual(v.nextTechCost, TECH_THRESHOLDS[lvl]);
    }
    v.techLevel = MAX_TECH_TIER;
    assert.strictEqual(v.nextTechCost, 0);
    v.techLevel = 1;
    v.techPoints = 0;
    v.addTech(TECH_THRESHOLDS[1] - 1, w);
    assert.strictEqual(v.techLevel, 1, 'One point short of nextTechCost does not advance');
    v.addTech(1, w);
    assert.strictEqual(v.techLevel, 2, 'Reaching nextTechCost advances');
});

test('M19 Festival fires once per season instance, not every year of a 10-year season', () => {
    const { w, ai } = makeFlatWorld(40);
    w.laws.expansion = false;
    w.laws.hunger = false;
    const v = new Village('human', 20, 20, w);
    addVillages(ai, v);
    adult(ai, 'human', 20.5, 20.5, v.id);
    w.getTile(v.centerX, v.centerY).season = RACES.human.favoredSeason;
    w.seasonPhase = 0;
    let festivals = 0;
    const origLog = w.logEvent.bind(w);
    w.logEvent = (icon, key, ...rest) => {
        if (key === 'event.festival') festivals++;
        return origLog(icon, key, ...rest);
    };
    withRandom(FIXED_RANDOM, () => {
        for (let t = 0; t < 1200; t += 12) {
            w.tickCount = t;
            w.seasonTimer = t;
            ai.step(0.1);
        }
        assert.strictEqual(festivals, 1, 'One festival across the whole 10-year season');
        // Same season comes round again a full cycle later -> new instance, new festival
        w.tickCount = 4800;
        w.seasonTimer = 0;
        ai.step(0.1);
        assert.strictEqual(festivals, 2);
    });
});

test('M9 Force War never sets a kingdom against its own cities', () => {
    const { w, ai } = makeFlatWorld(60);
    const orc = new Village('orc', 8, 15, w);
    const hum = new Village('human', 40, 15, w);
    const elf = new Village('elf', 25, 45, w);
    addVillages(ai, orc, hum, elf);
    ai._conquerVillage(hum, orc, []);
    assert.strictEqual(orc.kingdomId, hum.kingdomId);
    const gp = new GodPowers(w, ai, { spawnExplosion() {}, spawnHealSparkles() {} }, null);
    gp._forceWar(0, 0);
    assert.strictEqual(orc.isAtWarWith(hum.id), false);
    assert.strictEqual(hum.isAtWarWith(orc.id), false);
    assert.strictEqual(orc.isAtWarWith(elf.id), true, 'Different kingdoms still go to war');
});

test('M11/M18 Merged and conquered cities adopt the new kingdom\'s relations, trust, feuds and doctrine', () => {
    // Conquest
    {
        const { w, ai } = makeFlatWorld(60);
        const captor = new Village('orc', 8, 15, w);
        const city = new Village('human', 40, 15, w);
        const third = new Village('elf', 25, 45, w);
        addVillages(ai, captor, city, third);
        captor.trust = new Map([[third.kingdomId, -80]]);
        captor.bloodFeuds = new Set([third.kingdomId]);
        captor.doctrine = 'blood_hegemon';
        city.trust = new Map([[third.kingdomId, 90], [captor.kingdomId, -100]]);
        city.bloodFeuds = new Set([captor.kingdomId]);
        city.doctrine = 'diplomatic';
        ai._conquerVillage(city, captor, []);
        assert.deepStrictEqual([...city.trust], [[third.kingdomId, -80]]);
        assert.deepStrictEqual([...city.bloodFeuds], [third.kingdomId]);
        assert.strictEqual(city.doctrine, 'blood_hegemon');
        assert.notStrictEqual(city.trust, captor.trust, 'Copied, not shared');
    }
    // Peaceful confederation
    {
        const { w, ai } = makeFlatWorld(80);
        const big = new Village('human', 15, 15, w);
        const small = new Village('elf', 40, 15, w);
        const far = new Village('dwarf', 70, 70, w);
        addVillages(ai, big, small, far);
        big.doctrine = 'diplomatic';
        big.techLevel = 2;
        big.population = 30;
        small.population = 5;
        big.isBorderSaturated = () => true;
        big.trust = new Map([[small.kingdomId, 90], [far.kingdomId, 10]]);
        small.trust = new Map([[far.kingdomId, -90]]);
        small.bloodFeuds = new Set([far.kingdomId]);
        small.doctrine = 'blood_hegemon';
        small.setRelation(far.id, 'war');
        far.setRelation(small.id, 'war');
        withRandom(FIXED_RANDOM, () => ai._updateImperialGeopolitics());
        assert.strictEqual(small.kingdomId, big.kingdomId, 'Merged');
        assert.strictEqual(small.getRelation(far.id), big.getRelation(far.id), 'Relation mirrors the absorbing kingdom');
        assert.strictEqual(far.getRelation(small.id), 'peace');
        assert.strictEqual(small.getRelation(big.id), 'peace');
        assert.strictEqual(small.getTrust(far.kingdomId), big.getTrust(far.kingdomId));
        assert.strictEqual(small.bloodFeuds.size, 0);
        assert.strictEqual(small.doctrine, 'diplomatic');
    }
});

test('M13 Overland convoy only pays supplies when a colony is actually founded', () => {
    const setup = () => {
        const { w, ai } = makeFlatWorld(60);
        w.laws.expansion = true;
        const v = new Village('human', 15, 30, w);
        addVillages(ai, v);
        for (let i = 0; i < 6; i++) adult(ai, 'human', 15.5 + (i % 3), 30.5 + Math.floor(i / 3), v.id);
        v.population = 10;
        v.resources.food = 50;
        v.resources.wood = 50;
        ai._findColonizationTarget = () => ({ x: 45, y: 30 });
        return { w, ai, v };
    };
    withRandom(FIXED_RANDOM, () => {
        const a = setup();
        a.ai._settleExpedition = () => null;
        a.ai._tryOverseasColonization();
        assert.strictEqual(a.v.resources.wood, 50, 'Failed settlement keeps wood');
        assert.strictEqual(a.v.resources.food, 50, 'Failed settlement keeps food');

        const b = setup();
        b.ai._tryOverseasColonization();
        assert.strictEqual(b.ai.villages.length, 2, 'Colony founded');
        assert.strictEqual(b.v.resources.wood, 40);
        assert.strictEqual(b.v.resources.food, 38);
    });
});

// ===================== Save/load robustness (logic-review phase 4) =====================

const fakeEngine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

/** Builds a lived-in world: villages, buildings, homes/jobs, a war, a crewed warship and paved/stilted/cleared tiles. */
/** Adds a constructed building of `type` to village `v` on the nearest anchor where its footprint fits. */
function placeOnFreeFootprint(w, v, type) {
    for (let r = 2; r < 30; r++) {
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const x = v.centerX + dx;
            const y = v.centerY + dy;
            if (!v.canPlaceFootprint(w, type, x, y, { requireZone: false, boulevards: false })) continue;
            const b = new Building(type, x, y, v.id, true);
            v.buildings.push(b);
            occupyFootprint(w, b);
            return b;
        }
    }
    throw new Error(`no room for ${type}`);
}

function buildLivedInWorld() {
    const w = new World(60, 60, 16);
    w.generate('continents', 4242);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    for (let i = 0; i < 700; i++) {
        w.step();
        ai.step(0.15);
        if (i === 200) {
            for (const a of ai.villages) for (const b of ai.villages) if (a.kingdomId !== b.kingdomId) a.setRelation(b.id, 'war');
        }
    }
    // Guarantee at least two independent kingdoms at war, whatever the simulation produced.
    while (new Set(ai.villages.map((v) => v.kingdomId)).size < 2) {
        let spot = null;
        for (let y = 2; y < 58 && !spot; y++) for (let x = 2; x < 58 && !spot; x++) {
            const t = w.getTile(x, y);
            if (t.isLand() && t.type !== TileType.LAVA && t.zoneOwner === null) spot = { x, y };
        }
        if (!spot) { spot = { x: 30, y: 30 }; w.getTile(30, 30).type = TileType.GRASS; w.getTile(30, 30).zoneOwner = null; }
        const nv = new Village(RaceId.ORC, spot.x, spot.y, w);
        addVillages(ai, nv);
    }
    const a = ai.villages[0];
    const b = ai.villages.find((v) => v.kingdomId !== a.kingdomId);
    declareWar(a, b);
    a.doctrine = 'diplomatic';
    a.bloodFeuds.add(b.kingdomId);
    a.warTargetVillageId = b.id;
    a.warTimer = 33.5;
    b.captureProgress = 41;
    b.capturingKingdomId = a.kingdomId;
    a.festivalSeason = 1200;
    a.activeDefense = 'fortress_stand';
    ai._adjustKingdomTrust(a.kingdomId, b.kingdomId, -30); // a kingdom's trust is shared by all its villages

    // Citizens with homes & jobs, a resting sleeper with herbs, an archer militia
    const house = placeOnFreeFootprint(w, a, BuildingType.HOUSE);
    const farm = placeOnFreeFootprint(w, a, BuildingType.FARM);
    const citizens = [0, 1, 2, 3].map((i) => {
        const e = new Entity(a.race, a.centerX + 0.5 + i * 0.2, a.centerY + 0.5, a.id);
        e.age = e.maxAge * 0.3;
        ai._registerEntity(e) || (ai.entities.push(e), ai.entityMap.set(e.id, e));
        return e;
    });
    citizens[0].homeBuildingId = house.id;
    citizens[0].workBuildingId = farm.id;
    citizens[0].state = EntityState.REST;
    citizens[0].memory.restReason = 'sleep';
    citizens[0].memory.fatigue = 64;
    citizens[0].inventory.herb = 3;
    citizens[1].homeBuildingId = house.id;
    citizens[1].role = 'soldier';
    citizens[1].unitClass = CombatClass.ARCHER;
    citizens[2].isMilitia = true;
    citizens[2].spouseId = citizens[3].id;
    citizens[3].spouseId = citizens[2].id;

    // Crewed warship on water near village a
    let water = null;
    for (let r = 1; r < 60 && !water; r++) {
        for (let dy = -r; dy <= r && !water; dy++) for (let dx = -r; dx <= r && !water; dx++) {
            const t = w.getTile(a.centerX + dx, a.centerY + dy);
            if (t && t.isWater()) water = { x: a.centerX + dx + 0.5, y: a.centerY + dy + 0.5 };
        }
    }
    const ship = new Vessel(a.race, 'warship', a.id, water.x, water.y);
    ship.state = 'outbound';
    ship.hp = 211;
    ship.targetVillageId = b.id;
    ship.beachhead = { x: b.centerX, y: b.centerY };
    ship.bombardTimer = 1.5;
    ship.board(citizens[1].id);
    citizens[1].onVesselId = ship.id;
    ai.vessels.push(ship);

    // Tile flags & chronicle
    w.getTile(1, 1).paved = 2;
    w.getTile(2, 1).cleared = true;
    w.getTile(3, 1).hasStilts = true;
    w.logEvent('⚔', 'event.war', 'phase4-marker', 5, 6);
    w.ageTimer = 777;
    return { w, ai, a, b, citizens, ship, house, farm };
}

/** Canonical form of a save: ids replaced by list ordinals, dangling refs dropped the way the loader drops them. */
function canonicalSave(snap) {
    const s = JSON.parse(JSON.stringify(snap));
    delete s.savedAt;
    const vOrd = new Map(s.villages.map((v, i) => [v.id, `v${i}`]));
    const bOrd = new Map();
    s.villages.forEach((v) => v.buildings.forEach((b) => bOrd.set(b.id, `b${bOrd.size}`)));
    const eOrd = new Map(s.entities.map((e, i) => [e.id, `e${i}`]));
    const sOrd = new Map((s.vessels || []).map((sv, i) => [sv.id, `s${i}`]));
    const cOrd = new Map((s.campaigns || []).map((c, i) => [c.id, `c${i}`]));
    const live = new Set(s.villages.map((v) => vOrd.get(v.kingdomId) ?? vOrd.get(v.id)));
    const V = (id) => vOrd.get(id) ?? null;
    const K = (id) => (live.has(V(id)) ? V(id) : null);
    const E = (id) => eOrd.get(id) ?? null;
    const B = (id) => bOrd.get(id) ?? null;
    const S = (id) => sOrd.get(id) ?? null;
    const C = (id) => cOrd.get(id) ?? null;
    for (const v of s.villages) {
        v.id = V(v.id);
        v.kingdomId = V(v.kingdomId) ?? v.id;
        v.diplomacy = v.diplomacy.map(([k, st]) => [V(k), st]).filter(([k]) => k !== null && k !== v.id);
        v.trust = v.trust.map(([k, sc]) => [K(k), sc]).filter(([k]) => k !== null);
        v.bloodFeuds = v.bloodFeuds.map(K).filter((k) => k !== null);
        v.warTargetVillageId = V(v.warTargetVillageId);
        v.reliefTargetVillageId = V(v.reliefTargetVillageId);
        v.capturingKingdomId = K(v.capturingKingdomId);
        if (v.capturingKingdomId === null) v.captureProgress = 0;
        v.leaderId = E(v.leaderId);
        v.lastLeaderId = E(v.lastLeaderId);
        for (const b of v.buildings) b.id = B(b.id);
    }
    for (const e of s.entities) {
        e.id = E(e.id);
        e.villageId = V(e.villageId);
        e.spouseId = E(e.spouseId);
        e.parentIds = e.parentIds.map(E).filter((x) => x !== null);
        e.homeBuildingId = B(e.homeBuildingId);
        e.workBuildingId = B(e.workBuildingId);
        e.corralId = B(e.corralId);
        if (e.campaignId != null) e.campaignId = C(e.campaignId);
        // civ-intel T6 mind: bonds name entities, an avenge goal names a kingdom.
        if (e.affinity) e.affinity = e.affinity.map(([id, a]) => [E(id), a]);
        if (e.goal?.target != null) e.goal.target = K(e.goal.target);
    }
    s.vessels.forEach((sv, i) => {
        sv.id = `s${i}`;
        sv.villageId = V(sv.villageId);
        sv.targetVillageId = V(sv.targetVillageId);
        sv.passengers = sv.passengers.map(E);
        if (sv.campaignId != null) sv.campaignId = C(sv.campaignId);
    });
    for (const c of s.campaigns || []) {
        c.id = C(c.id);
        c.villageId = V(c.villageId);
        c.targetVillageId = V(c.targetVillageId);
        c.commanderId = E(c.commanderId);
        c.memberIds = c.memberIds.map(E);
        c.vesselId = S(c.vesselId);
    }
    return s;
}

/** Full fingerprint of the live world: serialized state + derived tile fields + object identities. */
function liveFingerprint(w, ai) {
    const snap = SaveManager.serialize(fakeEngine(w, ai));
    delete snap.savedAt;
    const tiles = [];
    for (let y = 0; y < w.height; y++) for (let x = 0; x < w.width; x++) {
        const t = w.tiles[y][x];
        tiles.push(`${t.type}|${t.zoneOwner}|${t.paved}|${t.hasStilts}|${t.cleared}|${t.moisture}|${t.vegetation}|${t.temperature}|${t.resourceAmount}|${t.blood}`);
    }
    return {
        json: JSON.stringify(snap),
        tiles: tiles.join(';'),
        refs: [ai.entities.slice(), ai.villages.slice(), ai.vessels.slice(), w.majorEvents],
        lava: w.lavaTiles.size,
    };
}

/** Temporarily installs an in-memory localStorage. */
function withFakeStorage(entries, fn) {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const store = new Map(Object.entries(entries));
    const fake = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true, writable: true });
    try {
        return fn(store);
    } finally {
        if (had) Object.defineProperty(globalThis, 'localStorage', had);
        else delete globalThis.localStorage;
    }
}

test('H11/M7/M8 Full-state save round-trip restores every saved field, references, id counters & invariants', () => {
    const { w, ai, a, citizens, ship } = buildLivedInWorld();
    assert.deepStrictEqual(ai.checkInvariants(), [], 'source world is consistent');
    const saved = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(w, ai))));
    assert.strictEqual(saved.version, SAVE_VERSION);

    // Load into a fresh world whose tiles carry stale flags from "another" game
    const w2 = new World(60, 60, 16);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
        const t = w2.getTile(x, y);
        t.paved = 3; t.hasStilts = true; t.cleared = true;
    }
    w2.logEvent('x', 'event.war', 'stale-event');
    const ai2 = new AISystem(w2, null);
    SaveManager.deserialize(fakeEngine(w2, ai2), saved);

    const resaved = SaveManager.serialize(fakeEngine(w2, ai2));
    assert.deepStrictEqual(canonicalSave(resaved), canonicalSave(saved), 'Normalized snapshot survives save -> load -> save');

    // Specific new fields
    const ra = ai2.villages[ai.villages.indexOf(a)];
    assert.strictEqual(ra.doctrine, 'diplomatic');
    assert.strictEqual(ra.warTimer, 33.5);
    assert.strictEqual(ra.festivalSeason, 1200);
    assert.strictEqual(ra.activeDefense, 'fortress_stand');
    assert.ok(ra.bloodFeuds.size >= 1 && ra.warTargetVillageId !== null && ai2.villageMap.has(ra.warTargetVillageId));
    const rb = ai2.villageMap.get(ra.warTargetVillageId);
    assert.strictEqual(rb.captureProgress, 41);
    assert.strictEqual(rb.capturingKingdomId, ra.kingdomId);
    const idx = (e) => ai.entities.indexOf(e);
    const [r0, r1, r2, r3] = citizens.map((e) => ai2.entities[idx(e)]);
    const buildingById = new Map();
    for (const v of ai2.villages) for (const b of v.buildings) buildingById.set(b.id, b);
    assert.strictEqual(buildingById.get(r0.homeBuildingId)?.type, BuildingType.HOUSE, 'home remapped to restored house');
    assert.strictEqual(buildingById.get(r0.workBuildingId)?.type, BuildingType.FARM, 'work remapped to restored farm');
    assert.strictEqual(r1.homeBuildingId, r0.homeBuildingId, 'shared home stays shared');
    assert.strictEqual(r0.state, EntityState.REST);
    assert.strictEqual(r0.memory.restReason, 'sleep');
    assert.strictEqual(r0.memory.fatigue, 64);
    assert.strictEqual(r0.inventory.herb, 3);
    assert.strictEqual(r1.unitClass, CombatClass.ARCHER);
    assert.strictEqual(r2.isMilitia, true);
    assert.strictEqual(r2.spouseId, r3.id);
    assert.strictEqual(r0.maxAge, Number(citizens[0].maxAge.toFixed(2)), 'lifespan persists');
    const rship = ai2.vessels[ai.vessels.indexOf(ship)];
    assert.strictEqual(rship.kind, 'warship');
    assert.strictEqual(rship.hp, 211);
    assert.strictEqual(rship.state, 'outbound');
    assert.deepStrictEqual(rship.passengers, [r1.id]);
    assert.strictEqual(r1.onVesselId, rship.id);
    assert.strictEqual(rship.targetVillageId, rb.id);
    assert.strictEqual(w2.getTile(1, 1).paved, 2);
    assert.strictEqual(w2.getTile(2, 1).cleared, true);
    assert.strictEqual(w2.getTile(3, 1).hasStilts, true);
    assert.strictEqual(w2.getTile(5, 5).paved, w.getTile(5, 5).paved, 'stale paving cleared');
    assert.strictEqual(w2.getTile(5, 5).hasStilts, w.getTile(5, 5).hasStilts, 'stale stilts cleared');
    assert.strictEqual(w2.ageTimer, 777);
    assert.ok(w2.majorEvents.some((ev) => ev.payload === 'phase4-marker'));
    assert.ok(!w2.majorEvents.some((ev) => ev.payload === 'stale-event'), 'stale chronicle replaced');
    assert.strictEqual(w2.events, w2.majorEvents);

    // Id counters: new objects never collide with restored ones
    const maxE = Math.max(...ai2.entities.map((e) => e.id));
    const maxV = Math.max(...ai2.villages.map((v) => v.id));
    const maxB = Math.max(...buildingById.keys());
    assert.ok(new Entity('human', 1, 1).id > maxE);
    assert.ok(new Building(BuildingType.HOUSE, 1, 1, 1).id > maxB);
    assert.ok(new Village('human', 1, 1, { getTile: () => null, markDirty() {} }).id > maxV);

    assert.deepStrictEqual(ai2.checkInvariants(), [], 'restored world is consistent');
    for (let i = 0; i < 200; i++) {
        w2.step();
        ai2.step(0.15);
    }
    assert.deepStrictEqual(ai2.checkInvariants(), [], 'restored world stays consistent while simulating');
});

test('H11 Corrupt or foreign saves are rejected and leave the running world untouched', () => {
    const { w, ai } = buildLivedInWorld();
    const good = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(w, ai))));
    const text = JSON.stringify(good);
    // Load into a different live world so a partial swap would be visible
    const { w: lw, ai: lai } = makeFlatWorld(60);
    const lv = new Village('elf', 20, 20, lw);
    addVillages(lai, lv);
    adult(lai, 'elf', 20.5, 21.5, lv.id);
    lw.getTile(0, 0).paved = 1;
    lw.logEvent('x', 'event.war', 'live-marker');
    const before = liveFingerprint(lw, lai);

    const mutate = (fn) => {
        const d = JSON.parse(text);
        fn(d);
        return d;
    };
    const bad = {
        'bad version': mutate((d) => { d.version = 999; }),
        'string version': mutate((d) => { d.version = 'v5'; }),
        'unknown village race': mutate((d) => { d.villages[d.villages.length - 1].race = 'nonexistent'; }),
        'unknown entity race': mutate((d) => { d.entities[d.entities.length - 1].race = 'martian'; }),
        'NaN resource': mutate((d) => { d.villages[0].resources.food = NaN; }),
        'string hp': mutate((d) => { d.entities[0].hp = 'abc'; }),
        'infinite tech points': mutate((d) => { d.villages[0].techPoints = Infinity; }),
        'out-of-bounds tile key': mutate((d) => { d.villages[0].tiles.push('999,999'); }),
        'malformed tile key': mutate((d) => { d.villages[0].tiles.push(123); }),
        'out-of-bounds resource index': mutate((d) => { d.world.resources.push([60 * 60 + 5, 'gold', 2]); }),
        'unknown tile type': mutate((d) => { d.world.types[7] = 99; }),
        'unknown building type': mutate((d) => { d.villages[0].buildings.push({ id: 987654, type: 'death_star', x: 3, y: 3, constructed: true }); }),
        'building out of bounds': mutate((d) => { d.villages[0].buildings[0].x = -4; }),
        'dangling home building': mutate((d) => { d.entities[0].homeBuildingId = 424242; }),
        'dangling entity village': mutate((d) => { d.entities[0].villageId = 424242; }),
        'dangling passenger': mutate((d) => { d.vessels[0].passengers.push(424242); }),
        'duplicate village id': mutate((d) => { d.villages[1].id = d.villages[0].id; }),
        'wrong grid size': mutate((d) => { d.world.width = 61; }),
        'truncated terrain': mutate((d) => { d.world.types.length = 100; }),
        'not an object': 42,
    };
    for (const [label, payload] of Object.entries(bad)) {
        assert.throws(() => SaveManager.deserialize(fakeEngine(lw, lai), payload), (err) => err instanceof Error, `${label} must be rejected`);
        const after = liveFingerprint(lw, lai);
        assert.strictEqual(after.json, before.json, `${label}: live state unchanged`);
        assert.strictEqual(after.tiles, before.tiles, `${label}: live tiles unchanged`);
        assert.strictEqual(after.lava, before.lava, `${label}: lava set unchanged`);
        after.refs.forEach((r, i) => {
            if (Array.isArray(r) && i < 3) assert.ok(r.length === before.refs[i].length && r.every((x, k) => x === before.refs[i][k]), `${label}: same live objects`);
        });
        assert.strictEqual(lw.majorEvents, before.refs[3], `${label}: chronicle untouched`);
    }
    // Truncated JSON through the localStorage path: surfaces as an error, not as "no save"
    withFakeStorage({ worldbox_mini_save_v1: text.slice(0, Math.floor(text.length / 2)) }, () => {
        assert.throws(() => SaveManager.loadFromLocalStorage(fakeEngine(lw, lai)), (err) => err.code !== 'NO_SAVE');
    });
    withFakeStorage({}, () => {
        assert.throws(() => SaveManager.loadFromLocalStorage(fakeEngine(lw, lai)), (err) => err.code === 'NO_SAVE');
    });
    assert.strictEqual(liveFingerprint(lw, lai).json, before.json, 'storage failures leave the world intact');
    assert.deepStrictEqual(lai.checkInvariants(), []);

    // The pristine payload still loads into the same world afterwards
    SaveManager.deserialize(fakeEngine(lw, lai), JSON.parse(text));
    assert.strictEqual(lai.villages.length, good.villages.length);
    assert.deepStrictEqual(lai.checkInvariants(), []);
});

test('H11 Newest stored save wins by savedAt; autosave failure is reported, not thrown', () => {
    const { w, ai } = makeFlatWorld(30);
    addVillages(ai, new Village('human', 10, 10, w));
    const snap = SaveManager.serialize(fakeEngine(w, ai));
    const older = JSON.stringify({ ...snap, savedAt: '2026-01-01T00:00:00.000Z', world: { ...snap.world, tickCount: 111 } });
    const newer = JSON.stringify({ ...snap, savedAt: '2026-06-01T00:00:00.000Z', world: { ...snap.world, tickCount: 222 } });
    withFakeStorage({ worldbox_mini_save_v1: older, re_rinascita_autosave_v1: newer }, () => {
        SaveManager.loadFromLocalStorage(fakeEngine(w, ai));
        assert.strictEqual(w.tickCount, 222, 'autosave is newer');
    });
    withFakeStorage({ worldbox_mini_save_v1: newer, re_rinascita_autosave_v1: older }, () => {
        SaveManager.loadFromLocalStorage(fakeEngine(w, ai));
        assert.strictEqual(w.tickCount, 222, 'manual save is newer');
    });
    withFakeStorage({ worldbox_mini_save_v1: newer, re_rinascita_autosave_v1: '{"trunc' }, () => {
        assert.strictEqual(SaveManager.readLatestRaw(), newer, 'a parseable save beats a corrupt one');
    });
    withFakeStorage({}, (store) => {
        globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        const warn = console.warn;
        let warned = 0;
        console.warn = () => { warned++; };
        try {
            assert.strictEqual(SaveManager.saveAutosave(fakeEngine(w, ai)), false);
        } finally {
            console.warn = warn;
        }
        assert.strictEqual(warned, 1, 'autosave failure is logged');
        assert.strictEqual(store.size, 0);
    });
});

test('M7/M8 Old-format (v4) saves without the new fields still load with sane defaults', () => {
    const { w, ai, citizens } = buildLivedInWorld();
    const v4 = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(w, ai))));
    v4.version = 4;
    for (const k of ['ageTimer', 'amounts', 'paved', 'stilts', 'cleared', 'majorEvents', 'activityEvents']) delete v4.world[k];
    for (const v of v4.villages) {
        for (const k of ['doctrine', 'bloodFeuds', 'warTargetVillageId', 'reliefTargetVillageId', 'warTimer', 'captureProgress',
            'capturingKingdomId', 'activeDefense', 'lastTacticId', 'festivalSeason', 'timers', 'exploredCells', 'leaderId']) delete v[k];
        for (const b of v.buildings) delete b.id;
    }
    for (const e of v4.entities) {
        for (const k of ['maxAge', 'corralId', 'routedTimer', 'unitClass', 'isMilitia', 'armor', 'resting', 'restReason', 'fatigue', 'morale']) delete e[k];
        delete e.inventory.herb;
    }
    for (const s of v4.vessels) {
        for (const k of ['id', 'timer', 'hp', 'facing', 'passengers', 'targetVillageId', 'beachhead', 'bombardTimer', 'targetResource', 'targetLand']) delete s[k];
    }

    const w2 = new World(60, 60, 16);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
        const t = w2.getTile(x, y);
        t.paved = 3; t.hasStilts = true; t.cleared = true;
    }
    w2.ageTimer = 999;
    w2.logEvent('x', 'event.war', 'stale-event');
    const ai2 = new AISystem(w2, null);
    SaveManager.deserialize(fakeEngine(w2, ai2), v4);

    let flagged = 0;
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
        const t = w2.getTile(x, y);
        if (t.paved || t.hasStilts || t.cleared) flagged++;
    }
    assert.strictEqual(flagged, 0, 'stale paved/stilts/cleared flags are reset');
    assert.strictEqual(w2.ageTimer, 0);
    assert.deepStrictEqual(w2.majorEvents, [], 'stale chronicle reset');
    assert.strictEqual(ai2.villages.length, v4.villages.length);
    assert.strictEqual(ai2.entities.length, v4.entities.length);
    for (const v of ai2.villages) {
        assert.ok(typeof v.doctrine === 'string' && v.doctrine.length > 0, 'doctrine defaults');
        assert.strictEqual(v.warTimer, 0);
        assert.strictEqual(v.captureProgress, 0);
        assert.strictEqual(v.festivalSeason, -1);
        assert.strictEqual(v.bloodFeuds.size, 0);
    }
    for (const e of ai2.entities) {
        assert.strictEqual(e.homeBuildingId, null, 'pre-v5 building ids cannot be resolved: citizens re-home');
        assert.strictEqual(e.workBuildingId, null);
        assert.strictEqual(e.inventory.herb, 0);
        assert.strictEqual(e.isMilitia, false);
        assert.strictEqual(e.unitClass, null);
        assert.ok(Number.isFinite(e.maxAge) && e.maxAge > 0);
    }
    const r0 = ai2.entities[ai.entities.indexOf(citizens[0])];
    assert.strictEqual(r0.state, EntityState.IDLE);
    assert.strictEqual(ai2.vessels.length, v4.vessels.length);
    assert.ok(ai2.vessels.every((s) => s.passengers.length === 0 && s.hp === s.maxHp));
    assert.deepStrictEqual(ai2.checkInvariants(), []);
    for (let i = 0; i < 150; i++) {
        w2.step();
        ai2.step(0.15);
    }
    assert.deepStrictEqual(ai2.checkInvariants(), []);
});

// ===================== Foundations (logic-review phase 5): seeded RNG, per-world ids =====================

/** Builds a generated world + starter population from a seed; Math.random is replaced by `mathRandom` throughout. */
function seededRun(seed, ticks, mathRandom) {
    const orig = Math.random;
    Math.random = mathRandom;
    try {
        const w = new World(80, 80, 16);
        w.generate('continents', seed);
        const ai = new AISystem(w, null);
        ai.seedStarterWorld();
        return { w, ai };
    } finally {
        Math.random = orig;
    }
}

function stepRun(run, ticks, mathRandom) {
    const orig = Math.random;
    Math.random = mathRandom;
    try {
        for (let i = 0; i < ticks; i++) {
            run.w.step();
            run.ai.step(0.15);
        }
    } finally {
        Math.random = orig;
    }
}

function simSnapshot({ w, ai }) {
    const snap = SaveManager.serialize(fakeEngine(w, ai));
    delete snap.savedAt;
    return JSON.stringify(snap);
}

test('Determinism: same seed + fixed dt -> identical world, independent of Math.random and of a second interleaved world', () => {
    // Different Math.random streams prove simulation logic never reads Math.random (only render/VFX/audio may).
    const lowRand = () => 0.11;
    let k = 0;
    const cycRand = () => [0.93, 0.07, 0.51][k++ % 3];
    const a = seededRun(4242, 0, lowRand);
    const b = seededRun(4242, 0, cycRand);
    assert.strictEqual(simSnapshot(a), simSnapshot(b), 'starter worlds match');
    // Interleave the two worlds tick-by-tick in chunks: each must consume only its own RNG stream & id counters.
    for (let chunk = 0; chunk < 12; chunk++) {
        stepRun(a, 25, lowRand);
        stepRun(b, 25, cycRand);
    }
    assert.ok(a.ai.entities.length > 10 && a.ai.villages.length > 0, 'the run actually simulated a living world');
    assert.strictEqual(simSnapshot(a), simSnapshot(b), 'worlds stay identical after 300 ticks');
    assert.deepStrictEqual(a.ai.checkInvariants(), []);

    const c = seededRun(777, 0, lowRand);
    stepRun(c, 50, lowRand);
    const a2 = seededRun(4242, 0, lowRand);
    stepRun(a2, 50, lowRand);
    assert.notStrictEqual(simSnapshot(c), simSnapshot(a2), 'a different seed gives a different world');
});

test('Determinism: RNG state is saved and restored (old saves without it reseed)', () => {
    const run = seededRun(99, 0, Math.random);
    stepRun(run, 60, Math.random);
    const saved = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(run.w, run.ai))));
    assert.ok(Number.isInteger(saved.world.rngState), 'rngState serialized');
    const w2 = new World(80, 80, 16);
    const ai2 = new AISystem(w2, null);
    SaveManager.deserialize(fakeEngine(w2, ai2), saved);
    assert.strictEqual(w2.rng.state >>> 0, saved.world.rngState);
    assert.strictEqual(w2.rng.next(), run.w.rng.next(), 'restored stream continues where the saved one was');
    // Legacy payload: no rngState -> reseeded deterministically, still loads
    const legacy = JSON.parse(JSON.stringify(saved));
    delete legacy.world.rngState;
    const w3 = new World(80, 80, 16);
    const ai3 = new AISystem(w3, null);
    SaveManager.deserialize(fakeEngine(w3, ai3), legacy);
    assert.ok(Number.isInteger(w3.rng.state));
    // Corrupt rngState is rejected without touching the live world
    const bad = JSON.parse(JSON.stringify(saved));
    bad.world.rngState = -5;
    const before = w3.rng.state;
    assert.throws(() => SaveManager.deserialize(fakeEngine(w3, ai3), bad));
    assert.strictEqual(w3.rng.state, before);
});

test('Id counters are per world: reset on a new world, advanced past loaded ids, never shared between worlds', () => {
    const run = seededRun(31337, 0, Math.random);
    stepRun(run, 120, Math.random);
    const firstIds = run.ai.entities.map((e) => e.id);
    assert.strictEqual(Math.min(...firstIds), 1, 'a new world starts entity ids at 1');
    // A second world in the same process starts from 1 as well (counters are not module-global)
    const other = seededRun(31337, 0, Math.random);
    assert.strictEqual(Math.min(...other.ai.entities.map((e) => e.id)), 1);
    // Regenerating resets counters
    run.w.generate('continents', 5);
    run.ai.seedStarterWorld();
    assert.strictEqual(Math.min(...run.ai.entities.map((e) => e.id)), 1);
    assert.strictEqual(run.ai.ids.entity, run.ai.entities.length + 1);
    // Load: counters continue after the restored (compacted) ids
    stepRun(other, 120, Math.random);
    const saved = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(other.w, other.ai))));
    SaveManager.deserialize(fakeEngine(run.w, run.ai), saved);
    const maxE = Math.max(...run.ai.entities.map((e) => e.id));
    const maxV = Math.max(0, ...run.ai.villages.map((v) => v.id));
    assert.strictEqual(maxE, run.ai.entities.length, 'loaded entity ids are compact 1..N');
    assert.ok(run.ai.ids.entity > maxE && run.ai.ids.village > maxV);
    const e = run.ai.spawnEntity('sheep', run.ai.entities[0].x, run.ai.entities[0].y);
    if (e) assert.ok(e.id > maxE && run.ai.entityMap.get(e.id) === e);
});

// ===================== Visual overhaul phase 5: multi-tile building footprints =====================
console.log('\n=== MULTI-TILE FOOTPRINTS ===');

/** All footprint tiles of b as "x,y" keys. */
function footprintKeys(b) {
    const f = getFootprint(b);
    const out = [];
    for (let dy = 0; dy < f.h; dy++) for (let dx = 0; dx < f.w; dx++) out.push(`${b.x + dx},${b.y + dy}`);
    return out;
}

test('Footprints: every building type has a size class, a footprint and a bottom-edge door', () => {
    for (const type of Object.values(BuildingType)) {
        const def = BUILDING_DEFS[type];
        assert.ok(BUILDING_FOOTPRINT_CLASS[type], `${type} has a footprint class`);
        assert.ok(def.footprint.w >= 1 && def.footprint.w <= 5 && def.footprint.h >= 1 && def.footprint.h <= 5, `${type} footprint in 1..5`);
        assert.strictEqual(def.door.dy, def.footprint.h - 1, `${type} door on the bottom row`);
        assert.ok(def.door.dx >= 0 && def.door.dx < def.footprint.w, `${type} door inside the footprint`);
    }
    const size = (t) => `${footprintOfType(t).w}x${footprintOfType(t).h}`;
    assert.strictEqual(size(BuildingType.WATCHTOWER), '1x1');
    assert.strictEqual(size(BuildingType.WALL), '1x1');
    assert.strictEqual(size(BuildingType.BRIDGE), '1x1');
    assert.strictEqual(size(BuildingType.HOUSE), '2x2');
    assert.strictEqual(size(BuildingType.SMITHY), '3x2');
    assert.strictEqual(size(BuildingType.WINDMILL), '2x3');
    assert.strictEqual(size(BuildingType.FARM), '3x3');
    assert.strictEqual(size(BuildingType.TOWN_HALL), '3x3');
    assert.strictEqual(size(BuildingType.CATHEDRAL), '4x4');
    assert.strictEqual(size(BuildingType.WONDER), '5x5');
    assert.strictEqual(size(BuildingType.AQUEDUCT), '3x1');
    // Legacy buildings shrink to a 1x1 that is its own door
    assert.deepStrictEqual({ ...getFootprint({ type: BuildingType.FARM, legacy1x1: true }) }, { w: 1, h: 1 });
});

test('Footprints: Town Hall is a 3x3 whose door is the village centre, every tile carries its id', () => {
    const { w } = makeFlatWorld(40);
    const v = new Village('human', 20, 20, w);
    const hall = v.getTownHall();
    assert.strictEqual(hall.legacy1x1, false);
    assert.deepStrictEqual(buildingDoorTile(hall), { x: 20, y: 20 }, 'hall door on the centre tile');
    for (const k of footprintKeys(hall)) {
        const [x, y] = k.split(',').map(Number);
        assert.strictEqual(w.getTile(x, y).buildingId, hall.id, `tile ${k} carries the hall id`);
        assert.strictEqual(w.getTile(x, y).blocked, !(x === 20 && y === 20), `only the door of ${k} is walkable`);
        assert.strictEqual(v.getBuildingAt(x, y), hall, `getBuildingAt(${k}) finds the hall`);
    }
    assert.ok(isTileWalkable(w, 20, 20), 'door walkable');
    assert.ok(!isTileWalkable(w, 20, 19), 'hall interior blocked');
});

test('Footprints: placement rejects overlap, water, foreign/unclaimed land and lane violations', () => {
    const { w } = makeFlatWorld(60);
    const v = new Village('human', 20, 20, w);
    for (let y = 8; y <= 32; y++) for (let x = 8; x <= 32; x++) v.claimTile(w, x, y);
    const H = BuildingType.HOUSE;
    assert.ok(v.canPlaceFootprint(w, H, 24, 23), 'free claimed block accepts a house');
    assert.ok(!v.canPlaceFootprint(w, H, 20, 19), 'overlapping the Town Hall is rejected');
    assert.ok(!v.canPlaceFootprint(w, H, 22, 21), 'touching the Town Hall (no lane) is rejected');
    assert.ok(!v.canPlaceFootprint(w, H, 32, 24), 'footprint sticking out of the village is rejected');
    w.getTile(40, 40).zoneOwner = null;
    assert.ok(!v.canPlaceFootprint(w, H, 40, 40), 'unclaimed land is rejected');
    w.getTile(25, 27).type = TileType.SHALLOW_WATER;
    assert.ok(!v.canPlaceFootprint(w, H, 24, 26), 'a footprint tile on water is rejected');
    w.getTile(25, 27).type = TileType.GRASS;
    const other = new Village('orc', 45, 45, w);
    w.getTile(26, 12).zoneOwner = other.id;
    assert.ok(!v.canPlaceFootprint(w, H, 25, 11), 'another kingdom\'s tile is rejected');
    // Place one, then the same spot and a lane-touching spot fail; one lane over succeeds
    const h1 = new Building(H, 24, 23, v.id, true);
    v.buildings.push(h1);
    occupyFootprint(w, h1);
    assert.ok(!v.canPlaceFootprint(w, H, 25, 23), 'overlap with a placed house is rejected');
    assert.ok(!v.canPlaceFootprint(w, H, 26, 23), 'house wall-to-wall with a house is rejected (1-tile lane)');
    assert.ok(v.canPlaceFootprint(w, H, 27, 23), 'house one lane over is accepted');
    // 1x1 props are walkable doors: allowed in lanes, never on another footprint
    assert.ok(v.canPlaceFootprint(w, BuildingType.WELL, 26, 23), 'well may stand in the lane');
    assert.ok(!v.canPlaceFootprint(w, BuildingType.WELL, 24, 23), 'well may not stand on the house');
});

test('Footprints: planned villages never overlap, stay inside their land and tag every footprint tile', () => {
    const { w, ai } = makeFlatWorld(80);
    const v = new Village('human', 40, 40, w);
    addVillages(ai, v);
    for (let y = 22; y <= 58; y++) for (let x = 22; x <= 58; x++) v.claimTile(w, x, y);
    v.population = 20;
    v.techLevel = 3;
    withRandom([0.13, 0.71, 0.42, 0.97, 0.05, 0.58, 0.33, 0.86], () => {
        for (let i = 0; i < 60; i++) {
            v.resources.wood = 400;
            v.resources.stone = 400;
            for (const b of v.buildings) if (!b.constructed) { b.constructed = true; b.progress = b.buildWork; }
            v.tryPlanBuilding(w);
        }
    });
    const multi = v.buildings.filter((b) => getFootprint(b).w * getFootprint(b).h > 1);
    assert.ok(v.buildings.length >= 15 && multi.length >= 8, `village grew (${v.buildings.length} buildings, ${multi.length} multi-tile)`);
    const seen = new Map();
    for (const b of v.buildings) {
        for (const k of footprintKeys(b)) {
            assert.ok(!seen.has(k), `tile ${k} shared by ${seen.get(k)?.type} and ${b.type}`);
            seen.set(k, b);
            const [x, y] = k.split(',').map(Number);
            const t = w.getTile(x, y);
            assert.strictEqual(t.zoneOwner, v.id, `${b.type} tile ${k} belongs to the village`);
            assert.strictEqual(t.buildingId, b.id, `${b.type} tile ${k} carries its building id`);
            assert.ok(t.isLand(), `${b.type} tile ${k} is land`);
        }
    }
    ai.step(0.05); // the per-tick resync must agree with incremental registration
    for (const [k, b] of seen) {
        const [x, y] = k.split(',').map(Number);
        assert.strictEqual(w.getTile(x, y).buildingId, b.id);
    }
});

test('Footprints: paths reach the door and never cross a non-door footprint tile', () => {
    const { w, ai } = makeFlatWorld(40);
    const v = new Village('human', 10, 10, w);
    addVillages(ai, v);
    for (let y = 4; y <= 36; y++) for (let x = 4; x <= 36; x++) v.claimTile(w, x, y);
    const temple = new Building(BuildingType.TEMPLE, 20, 20, v.id, true); // 3x3: x 20..22, y 20..22, door (21,22)
    v.buildings.push(temple);
    occupyFootprint(w, temple);
    const blockedKeys = new Set(footprintKeys(temple).filter((k) => k !== '21,22'));
    const door = buildingDoorTile(temple);
    assert.deepStrictEqual(door, { x: 21, y: 22 });
    // From behind (north) the route must walk around the building to the front door
    for (const [sx, sy] of [[21.5, 17.5], [17.5, 21.5], [25.5, 19.5], [21.5, 26.5]]) {
        const path = findPath(w, sx, sy, door.x + 0.5, door.y + 0.5, false, 400);
        assert.ok(path.length > 0, `path from (${sx},${sy})`);
        const last = path[path.length - 1];
        assert.deepStrictEqual([Math.floor(last.x), Math.floor(last.y)], [21, 22], 'path ends on the door');
        for (const p of path) assert.ok(!blockedKeys.has(`${Math.floor(p.x)},${Math.floor(p.y)}`), `waypoint ${p.x},${p.y} inside the temple`);
    }
    // Straight through the middle is impossible; the detour goes around
    const through = findPath(w, 21.5, 18.5, 21.5, 24.5, false, 400);
    assert.ok(through.length > 0);
    for (const p of through) assert.ok(!blockedKeys.has(`${Math.floor(p.x)},${Math.floor(p.y)}`), 'detour avoids the footprint');
    // A citizen told to go "to the building centre" walks to its edge/door and never enters
    const e = adult(ai, 'human', 21.5, 17.5, v.id);
    let entered = false;
    for (let i = 0; i < 400; i++) {
        e._moveToward(0.05, ai, 21.5, 21.5);
        if (blockedKeys.has(`${Math.floor(e.x)},${Math.floor(e.y)}`)) entered = true;
        e.pathCooldown = Math.max(0, e.pathCooldown - 0.05);
    }
    assert.ok(!entered, 'never steps onto a blocked footprint tile');
    assert.ok(distToBuilding(e.x, e.y, temple) <= 1.35, `arrives next to the temple (d=${distToBuilding(e.x, e.y, temple).toFixed(2)})`);
    // A unit caught inside a footprint walks out
    const trapped = adult(ai, 'human', 20.5, 20.5, v.id);
    const out = findPath(w, trapped.x, trapped.y, 30.5, 30.5, false, 400);
    assert.ok(out.length > 0, 'a unit inside a footprint can path out');
});

test('Footprints: ruin/destroy/god power clear every footprint tile', () => {
    const { w, ai } = makeFlatWorld(40);
    const v = new Village('human', 10, 10, w);
    addVillages(ai, v);
    const farm = new Building(BuildingType.FARM, 20, 20, v.id, true);
    v.buildings.push(farm);
    occupyFootprint(w, farm);
    const keys = footprintKeys(farm);
    ai.damageBuildingsInRadius(21.5, 21.5, 1, 9999);
    assert.ok(farm.ruined, 'first blast ruins the farm');
    for (const k of keys) {
        const [x, y] = k.split(',').map(Number);
        assert.strictEqual(w.getTile(x, y).buildingId, farm.id, 'ruins keep their lot');
    }
    ai.damageBuildingsInRadius(23.2, 23.2, 1.2, 9999); // reaches only the corner tile (22,22) of the footprint
    assert.ok(!v.buildings.includes(farm), 'second blast clears the ruin');
    for (const k of keys) {
        const [x, y] = k.split(',').map(Number);
        assert.strictEqual(w.getTile(x, y).buildingId, null, `tile ${k} freed`);
        assert.strictEqual(w.getTile(x, y).blocked, false);
    }
    // Buildings dropped from a list by any other path are cleared by the per-tick resync
    const house = new Building(BuildingType.HOUSE, 26, 20, v.id, true);
    v.buildings.push(house);
    ai.step(0.05);
    assert.strictEqual(w.getTile(27, 21).buildingId, house.id);
    v.buildings.splice(v.buildings.indexOf(house), 1);
    ai.step(0.05);
    assert.strictEqual(w.getTile(27, 21).buildingId, null, 'removed house frees its tiles on the next tick');
    assert.strictEqual(w.getTile(26, 20).blocked, false);
});

test('Footprints: v5 save with packed 1-tile buildings loads, misfits become legacy1x1, v6 keeps the flag', () => {
    const { w, ai } = makeFlatWorld(40);
    const v = new Village('human', 10, 10, w);
    addVillages(ai, v);
    const save = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(w, ai))));
    assert.strictEqual(save.version, SAVE_VERSION);
    assert.ok(SAVE_VERSION >= 6);
    // An old (v5) layout: 1-tile buildings side by side next to a 1-tile hall at the centre
    const sv = save.villages[0];
    sv.buildings = [
        { id: 'h', type: 'town_hall', x: 10, y: 10, hp: 320, progress: 40, constructed: true, ruined: false },
        { id: 'a', type: 'house', x: 11, y: 10, hp: 120, progress: 28, constructed: true, ruined: false },
        { id: 'b', type: 'house', x: 12, y: 10, hp: 120, progress: 28, constructed: true, ruined: false },
        { id: 'f', type: 'farm', x: 20, y: 20, hp: 80, progress: 24, constructed: true, ruined: false },
        { id: 't', type: 'watchtower', x: 21, y: 21, hp: 180, progress: 38, constructed: true, ruined: false },
    ].map((b, i) => ({ ...b, id: 9000 + i }));
    save.version = 5;
    for (const e of save.entities) { e.homeBuildingId = null; e.workBuildingId = null; }
    const w2 = new World(40, 40, 16);
    const ai2 = new AISystem(w2, null);
    SaveManager.deserialize(fakeEngine(w2, ai2), save);
    const bs = ai2.villages[0].buildings;
    const byType = (t, i = 0) => bs.filter((b) => b.type === t)[i];
    assert.strictEqual(byType('town_hall').legacy1x1, true, 'hall overlapping the house anchors stays 1x1');
    assert.strictEqual(byType('house', 0).legacy1x1, true, 'house whose 2x2 covers its neighbour stays 1x1');
    assert.strictEqual(byType('house', 1).legacy1x1, false, 'last house of the row has room for its 2x2');
    assert.strictEqual(byType('farm').legacy1x1, true, 'farm overlapping the tower anchor stays 1x1');
    assert.strictEqual(byType('watchtower').legacy1x1, false);
    const seen = new Set();
    for (const b of bs) for (const k of footprintKeys(b)) {
        assert.ok(!seen.has(k), `no overlap after load (${k})`);
        seen.add(k);
        const [x, y] = k.split(',').map(Number);
        assert.strictEqual(w2.getTile(x, y).buildingId, b.id, `tile ${k} indexed after load`);
    }
    // v6 round trip keeps legacy flags; rebuilding a legacy ruin restores its footprint once there is room
    const resaved = JSON.parse(JSON.stringify(SaveManager.serialize(fakeEngine(w2, ai2))));
    assert.strictEqual(resaved.version, SAVE_VERSION);
    const flags = resaved.villages[0].buildings.map((b) => Boolean(b.legacy1x1));
    assert.deepStrictEqual(flags, [true, true, false, true, false]);
    const w3 = new World(40, 40, 16);
    const ai3 = new AISystem(w3, null);
    SaveManager.deserialize(fakeEngine(w3, ai3), resaved);
    assert.deepStrictEqual(ai3.villages[0].buildings.map((b) => b.legacy1x1), flags);
    const v3 = ai3.villages[0];
    const farm3 = v3.buildings.find((b) => b.type === 'farm');
    const tower3 = v3.buildings.find((b) => b.type === 'watchtower');
    v3.buildings.splice(v3.buildings.indexOf(tower3), 1);
    ai3.step(0.05);
    farm3.takeDamage(1e6);
    farm3.resetForRebuild();
    assert.ok(restoreLegacyFootprint(w3, farm3), 'rebuilt farm takes its full 3x3');
    assert.strictEqual(farm3.legacy1x1, false);
    assert.strictEqual(w3.getTile(22, 22).buildingId, farm3.id);
});

console.log('\n=== SPRITE PIPELINE ===');

const px = (p, x, y) => Array.from(p.data.slice((y * p.w + x) * 4, (y * p.w + x) * 4 + 4));

test('Sprite compiler maps palette strings to RGBA pixels with the right anchor', () => {
    const def = { palette: { a: '#ff0000', b: 'rgba(0,0,255,0.5)' }, layers: [{ ox: -1, oy: -2, rows: ['a.', 'ob'] }] };
    const p = compileSprite(def, { base: resolvePalette('human') });
    assert.equal(p.w, 2); assert.equal(p.h, 2);
    assert.equal(p.ax, 1); assert.equal(p.ay, 2);
    assert.deepEqual(px(p, 0, 0), [255, 0, 0, 255]);
    assert.deepEqual(px(p, 1, 0), [0, 0, 0, 0], "'.' is transparent");
    assert.deepEqual(px(p, 0, 1), [...parseColor(resolvePalette('human').o)], "'o' is the shared ink outline");
    assert.deepEqual(px(p, 1, 1), [0, 0, 255, 128]);
    assert.throws(() => compileSprite({ layers: [{ ox: 0, oy: 0, rows: ['?'] }] }), /no colour/);
});

test('Sprite compiler: layers composite in order, optional layers & named offsets', () => {
    const def = { palette: { a: '#111111', b: '#222222' }, layers: [
        { ox: 0, oy: 0, rows: ['aa'] },
        { name: 'sway', ox: 0, oy: 0, rows: ['b'] },
        { when: 'extra', ox: 0, oy: 1, rows: ['b'] },
    ] };
    const base = compileSprite(def);
    assert.equal(base.h, 1, 'optional layer off by default');
    assert.deepEqual(px(base, 0, 0), [0x22, 0x22, 0x22, 255], 'later layer on top');
    const shifted = compileSprite(def, { offsets: { sway: [-1, 0] }, flags: { extra: true } });
    assert.equal(shifted.w, 3); assert.equal(shifted.h, 2);
    assert.equal(shifted.ax, 1, 'bbox grows left, anchor follows');
    assert.deepEqual(px(shifted, 0, 0), [0x22, 0x22, 0x22, 255]);
    assert.deepEqual(px(shifted, 1, 0), [0x11, 0x11, 0x11, 255]);
    // semi-transparent over opaque blends (source-over)
    const blend = compileSprite({ palette: { a: '#000000', b: 'rgba(255,255,255,0.5)' }, layers: [{ ox: 0, oy: 0, rows: ['a'] }, { ox: 0, oy: 0, rows: ['b'] }] });
    assert.deepEqual(px(blend, 0, 0), [128, 128, 128, 255]);
});

test('Sprite compiler: palette swap (kingdom colour, variants) & horizontal flip', () => {
    const def = { layers: [{ ox: -1, oy: -1, rows: ['KkQ'] }] };
    const red = compileSprite(def, { base: resolvePalette('orc', 'tribal', '#ff0000') });
    const blue = compileSprite(def, { base: resolvePalette('orc', 'tribal', '#0000ff') });
    assert.deepEqual(px(red, 0, 0), [255, 0, 0, 255]);
    assert.deepEqual(px(blue, 0, 0), [0, 0, 255, 255]);
    assert.ok(px(red, 1, 0)[0] < 255 && px(red, 2, 0)[1] > 0, 'dark/light kingdom ramp derived');
    assert.deepEqual(Object.keys(kingdomRamp('#123456')).sort(), Object.values(KINGDOM_CHARS).sort());
    const over = compileSprite(def, { base: resolvePalette('orc', 'tribal', '#ff0000'), palette: { K: '#00ff00' } });
    assert.deepEqual(px(over, 0, 0), [0, 255, 0, 255], 'per-call override wins');
    // flip mirrors pixels around the anchor
    const asym = compileSprite({ palette: { a: '#ff0000', b: '#00ff00' }, layers: [{ ox: -1, oy: 0, rows: ['ab.'] }] });
    const f = compileSprite({ palette: { a: '#ff0000', b: '#00ff00' }, layers: [{ ox: -1, oy: 0, rows: ['ab.'] }] }, { flip: true });
    assert.equal(f.w, 3); assert.equal(asym.ax, 1); assert.equal(f.ax, 2);
    assert.deepEqual(px(f, 2, 0), [255, 0, 0, 255]);
    assert.deepEqual(px(f, 1, 0), [0, 255, 0, 255]);
    assert.deepEqual(px(f, 0, 0), [0, 0, 0, 0]);
    assert.deepEqual(flipPixels(f).data, asym.data, 'double flip is identity');
    // skiff: facing left is the mirror of facing right
    const r = compileSkiff('elf', 1), l = compileSkiff('elf', -1);
    assert.equal(l.ax, r.w - r.ax);
    assert.deepEqual(px(l, l.w - 1 - 3, 2), px(r, 3, 2));
});

test('Sprite compiler: half-scale LOD dimensions, anchor, scale & box filter', () => {
    const p = compileSprite({ palette: { a: '#ff0000', b: '#0000ff' }, layers: [{ ox: -2, oy: -3, rows: ['aabb.', 'aabb.', 'a....'] }] });
    const lod = downsamplePixels(p);
    assert.equal(lod.w, 3); assert.equal(lod.h, 2);
    assert.equal(lod.ax, 1); assert.equal(lod.ay, 1.5);
    assert.equal(lod.scale, 2);
    assert.deepEqual(px(lod, 0, 0), [255, 0, 0, 255]);
    assert.deepEqual(px(lod, 1, 0), [0, 0, 255, 255]);
    assert.deepEqual(px(lod, 2, 0), [0, 0, 0, 0]);
    assert.deepEqual(px(lod, 0, 1), [255, 0, 0, 64], 'partial coverage keeps colour, alpha = coverage');
    const half = compileSprite({ scale: 0.5, palette: { a: '#fff' }, layers: [{ ox: 0, oy: 0, rows: ['aaaa', 'aaaa'] }] });
    const hl = downsamplePixels(half);
    assert.equal(hl.scale, 1, '32px art (scale 0.5) LOD is 16px (scale 1)');
    assert.equal(hl.w * hl.scale, half.w * half.scale, 'same world width');
});

test('Sprite helpers: stacking layers, direction fallback, palettes & era bands', () => {
    const body = { palette: { a: '#010101' }, layers: [{ ox: 0, oy: 0, rows: ['a'] }] };
    const hat = { palette: { b: '#020202' }, layers: [{ ox: 0, oy: -1, rows: ['b'] }] };
    const st = compileSprite(stackSprites(body, hat));
    assert.equal(st.h, 2); assert.deepEqual(px(st, 0, 0), [2, 2, 2, 255]);
    const set = { s: body, e: hat };
    assert.deepEqual(pickDirection(set, 'w'), { def: hat, flip: true });
    assert.deepEqual(pickDirection(set, 'n'), { def: body, flip: false });
    for (const race of ['human', 'elf', 'dwarf', 'orc']) {
        const pal = resolvePalette(race, 'classical', '#abcdef');
        for (const ch of ['o', 'W', 'w', 'x', 'R', 'K', 'k', 'Q', 'G', 'g', 'N']) assert.ok(pal[ch], `${race} palette has ${ch}`);
        for (const ramp of Object.values(RACE_PALETTES[race])) assert.equal(ramp.length, 3);
    }
    assert.equal(eraBand(1), 'tribal'); assert.equal(eraBand(4), 'classical'); assert.equal(eraBand(6), 'modern');
    assert.notEqual(resolvePalette('human', 'modern').G, resolvePalette('human', 'tribal').G);
});

test('Nature props compile at 32px for every variant and sway frame', () => {
    for (const name of Object.keys(NATURE_SPRITES)) {
        const nv = (NATURE_VARIANTS[name] || [{}]).length;
        assert.ok(nv <= 4, `${name}: NatureSpriteCache slots hold at most 4 variants`);
        for (let v = 0; v < nv; v++) for (const sw of [-1, 0, 1]) {
            const p = compileNature(name, v, sw);
            assert.equal(p.scale, 0.5, `${name}/${v}/${sw} scale`);
            assert.ok(p.w >= 8 && p.h >= 5 && p.data.length === p.w * p.h * 4, `${name}/${v}/${sw} size ${p.w}x${p.h}`);
        }
    }
    const oak = compileNature('oak');
    assert.ok(oak.ay >= 28, `oak is ${oak.ay}px tall above its anchor`);
    // Cherry canopy sways, trunk does not
    const c0 = compileNature('cherry', 0, 0), c1 = compileNature('cherry', 0, 1);
    const trunk = px(c0, c0.ax, c0.ay - 1);
    assert.equal(trunk[3], 255, 'trunk pixel just above the anchor');
    assert.deepEqual(px(c1, c1.ax, c1.ay - 1), trunk, 'trunk anchored');
    let swayed = false;
    for (let y = 0; y < c0.ay - 12 && !swayed; y++) {
        for (let x = -12; x <= 12; x++) {
            if (px(c0, c0.ax + x, y).join() !== px(c1, c1.ax + x, y).join()) { swayed = true; break; }
        }
    }
    assert.ok(swayed, 'canopy shifts with sway');
    // Season swap on the bush; berries only outside winter
    const summer = compileNature('bush', 1), winter = compileNature('bush', 3);
    const mid = (p) => px(p, p.ax, Math.floor(p.ay / 2));
    assert.equal(summer.w, winter.w);
    assert.notDeepEqual(mid(summer), mid(winter), 'canopy centre recoloured per season');
    const berry = [0xe6, 0x39, 0x46, 255].join();
    const hasBerry = (p) => { for (let i = 0; i < p.data.length; i += 4) if (Array.from(p.data.slice(i, i + 4)).join() === berry) return true; return false; };
    assert.ok(hasBerry(summer), 'summer bush has berries');
    assert.ok(!hasBerry(winter), 'winter bush has no berries');
    const dw = compileSkiff('dwarf', 1);
    assert.deepEqual(px(dw, dw.ax + 1, dw.ay - 8), [...parseColor(VESSEL_SPECS.dwarf.sail)], 'race sail swap');
});

test('Sprite atlas packs lazily, caches by key, evicts within limits (Node, fake canvas)', () => {
    let canvases = 0;
    const fakeCanvas = (w, h) => { canvases++; return { width: w, height: h, getContext: () => ({ putPixels() {} }) }; };
    const atlas = new SpriteAtlas({ pageSize: 64, maxPages: 2, createCanvas: fakeCanvas });
    let builds = 0;
    const sprite = (w, h) => () => { builds++; return { w, h, ax: 0, ay: 0, scale: 1, data: new Uint8ClampedArray(w * h * 4) }; };
    const k = spriteKey('tree', 'human', 'tribal', '#fff', 0);
    const a = atlas.get(k, sprite(30, 30));
    const b = atlas.get(k, sprite(30, 30));
    assert.equal(a, b); assert.equal(builds, 1, 'built once');
    assert.equal(canvases, 0 + 1, 'first page created lazily');
    const c = atlas.get('other', sprite(30, 30));
    assert.equal(c.canvas, a.canvas); assert.ok(c.sx >= a.sx + a.w, 'packed beside, with gutter');
    for (let i = 0; i < 12; i++) atlas.get('fill' + i, sprite(30, 30));
    assert.ok(atlas.pages.length <= 2, 'page limit respected');
    assert.ok(atlas.generation >= 1, 'eviction reset happened');
    assert.equal(atlas.get('empty', () => null), null, 'empty builds cached as null');
    const big = atlas.get('big', sprite(100, 10));
    assert.equal(big.sx, 0, 'oversized sprite gets its own canvas');
    const lod = atlas.getLod('lod', sprite(8, 6));
    assert.equal(lod.w, 4); assert.equal(lod.scale, 2);
});

test('World pass draws in bottom-edge order with stable ties', () => {
    const pass = new WorldPass();
    const log = [];
    const kind = pass.register('t', (ctx, ref) => log.push(ref));
    const ctx = { drawImage: (c, sx) => log.push('sprite' + sx), globalAlpha: 1 };
    pass.begin();
    pass.add(kind, 30, 'c');
    pass.add(kind, 10, 'a1');
    pass.addSprite({ canvas: null, sx: 7, sy: 0, w: 1, h: 1, ax: 0, ay: 0, scale: 1 }, 0, 0, 20);
    pass.add(kind, 10, 'a2');
    pass.flush(ctx);
    assert.deepEqual(log, ['a1', 'a2', 'sprite7', 'c']);
    assert.equal(pass.size, 0);
    assert.equal(footprintSortY(3, 16, 1), 56);
    assert.equal(footprintSortY(3, 16, 2), 72);
});

console.log('\n=== CHARACTER SPRITES ===');

const pLook = (race, role = 'worker', outfit = 'laborer', age = 'adult', o = {}) => ({
    race, era: o.era || 'classical', role, outfit, age, variant: o.variant ?? 0, gender: o.gender || 'm',
    weapon: o.weapon ?? (role === 'soldier' ? 'sword' : role === 'leader' ? 'scepter' : null), color: o.color || '#3a86ff',
});
const solidRows = (def) => {
    const L = def.layers[0];
    let top = Infinity, bottom = -Infinity;
    L.rows.forEach((row, j) => { if (/[^.a]/.test(row.replace(/[pL]/g, '.'))) { top = Math.min(top, L.oy + j); bottom = Math.max(bottom, L.oy + j); } });
    return { top, bottom, h: bottom - top + 1 };
};

test('Person heights follow the scale guide (adult 0.9 tile, child 0.6, dwarf 0.7, elf 1.0, orc 1.05)', () => {
    assert.equal(figureHeight('human'), 28);
    assert.equal(figureHeight('elf'), 32);
    assert.equal(figureHeight('dwarf'), 22);
    assert.equal(figureHeight('orc'), 34);
    assert.equal(figureHeight('human', 'child'), 19);
    assert.ok(figureHeight('human', 'elder') < 28);
    // the painted, outlined standing figure (no headgear) matches the metric, feet on FEET_Y
    for (const race of PERSON_RACES) {
        const r = solidRows(composePerson(pLook(race), { anim: 'idle', frame: 0, dir: 's' }));
        assert.equal(r.h, figureHeight(race), race);
        assert.equal(r.bottom, FEET_Y + 1, `${race} feet outline on the ground line`);
    }
});

test('Layer stacking: one trimmed layer, scale 0.5, frame fits 16x32-class bounds, outline is brown ink', () => {
    for (const race of PERSON_RACES) for (const age of AGES) for (const dir of ['s', 'n', 'e']) {
        const def = composePerson(pLook(race, 'worker', 'laborer', age), { anim: 'walk', frame: 1, dir });
        assert.equal(def.scale, 0.5);
        assert.equal(def.layers.length, 1);
        const L = def.layers[0];
        assert.ok(L.rows.every((r) => r.length === L.rows[0].length), 'rectangular rows');
        assert.ok(L.rows[0].length <= 20 && L.rows.length <= 40, `${race}/${age}/${dir} ${L.rows[0].length}x${L.rows.length}`);
        assert.ok(L.rows.join('').includes('o'), 'has outline');
    }
    const px = compilePerson(pLook('human'), { anim: 'idle', frame: 0, dir: 's' }, resolvePalette('human', 'classical', '#3a86ff'));
    let ink = 0, black = 0;
    for (let i = 0; i < px.data.length; i += 4) {
        if (px.data[i + 3] !== 255) continue;
        if (px.data[i] === 0x2b && px.data[i + 1] === 0x1d && px.data[i + 2] === 0x14) ink++;
        if (px.data[i] === 0 && px.data[i + 1] === 0 && px.data[i + 2] === 0) black++;
    }
    assert.ok(ink > 40);
    assert.equal(black, 0);
});

test('Every race x role x age x direction x animation frame composes and compiles', () => {
    const roles = [['worker', 'farmer', null], ['soldier', 'vanguard', 'sword'], ['soldier', 'archer', 'bow'], ['soldier', 'cavalry', 'spear'], ['scout', 'scout', null], ['leader', 'leader', 'scepter']];
    let n = 0;
    for (const race of [...PERSON_RACES, 'goblin']) for (const [role, outfit, weapon] of roles) for (const age of AGES) for (const dir of ['s', 'n', 'e', 'w']) {
        for (const [anim, count] of Object.entries(ANIM_FRAMES)) {
            for (let f = 0; f < count; f++) {
                const pose = { anim, frame: f, dir, kind: anim === 'work' ? WORK_KINDS[f % 5] : null, weapon: anim === 'attack' ? (weapon || 'club') : undefined, carry: anim === 'walk' ? CARRY_ITEMS[f] : null };
                const look = pLook(race, role, outfit, age, { weapon });
                const px = compilePerson(look, pose, resolvePalette(race in RACE_PALETTES ? race : 'human', 'classical', '#e63946'));
                assert.ok(px.w > 0 && px.h > 0 && px.data.length === px.w * px.h * 4);
                n++;
            }
        }
    }
    assert.ok(n > 2000);
});

test('Kingdom colour reaches the sprite through the palette swap (K band)', () => {
    const look = pLook('human', 'soldier', 'vanguard');
    const def = composePerson(look, { anim: 'idle', frame: 0, dir: 's' });
    assert.ok(def.layers[0].rows.join('').includes(KINGDOM_CHARS.mid));
    const count = (color) => {
        const px = compilePerson(look, { anim: 'idle', frame: 0, dir: 's' }, resolvePalette('human', 'classical', color));
        const [r, g, b] = parseColor(color);
        let k = 0;
        for (let i = 0; i < px.data.length; i += 4) if (px.data[i] === r && px.data[i + 1] === g && px.data[i + 2] === b) k++;
        return k;
    };
    assert.ok(count('#e63946') > 5);
    assert.equal(count('#e63946'), count('#2ec4b6'));
});

test('Palette keys: per-look overrides are cached, stable and vary by variant / age / era', () => {
    const a = personPalette(pLook('human'));
    assert.equal(a, personPalette(pLook('human')));
    assert.notEqual(personPalette(pLook('human', 'worker', 'laborer', 'adult', { variant: 1 })).h, a.h);
    assert.notEqual(personPalette(pLook('human', 'worker', 'laborer', 'elder')).h, a.h);
    assert.notEqual(personPalette(pLook('human', 'worker', 'laborer', 'adult', { era: 'modern' }))['5'], a['5']);
    const k1 = lookKey({ ...pLook('orc'), color: '#e63946' });
    assert.equal(k1, lookKey({ ...pLook('orc'), color: '#e63946' }));
    assert.notEqual(k1, lookKey({ ...pLook('orc'), color: '#3a86ff' }));
    assert.notEqual(k1, lookKey({ ...pLook('orc', 'worker', 'laborer', 'child') , color: '#e63946' }));
    // pose codes are unique across the pose space
    const seen = new Set();
    for (let a2 = 0; a2 < 7; a2++) for (let f = 0; f < 4; f++) for (const d of ['s', 'e', 'n', 'w']) for (const k of [null, ...WORK_KINDS]) for (const c of [null, ...CARRY_ITEMS]) for (const at of [false, true]) {
        seen.add(poseCode(['idle', 'walk', 'work', 'attack', 'hurt', 'death', 'sleep'][a2], f, d, k, c, at));
    }
    assert.equal(seen.size, 7 * 4 * 4 * 6 * 7 * 2);
});

test('Facing from the movement vector: 4 directions, hysteresis on diagonals, kept when idle', () => {
    assert.equal(facingFromVector(1, 0, 's'), 'e');
    assert.equal(facingFromVector(-1, 0.1, 's'), 'w');
    assert.equal(facingFromVector(0.1, 1, 'e'), 's');
    assert.equal(facingFromVector(0, -1, 'e'), 'n');
    assert.equal(facingFromVector(1, 1, 's'), 's');
    assert.equal(facingFromVector(1, 1, 'e'), 'e');
    assert.equal(facingFromVector(1, 1, 'n'), 'e');
    assert.equal(facingFromVector(0, 0, 'w'), 'w');
});

test('Frame selection by state: walk 4, idle 2 (blink), work 4, attack 3, hurt, sleep, death 3', () => {
    const base = { state: EntityState.IDLE, moving: false, t: 0, id: 0 };
    const frames = (s, n = 400) => { const set = new Set(); for (let i = 0; i < n; i++) { const p = selectPose({ ...s, t: i / 60 }); set.add(p.anim + p.frame); } return set; };
    assert.deepEqual([...frames({ ...base, moving: true })].sort(), ['walk0', 'walk1', 'walk2', 'walk3']);
    assert.deepEqual([...frames(base)].sort(), ['idle0', 'idle1']);
    assert.deepEqual([...frames({ ...base, state: EntityState.GATHER, atWork: true })].sort(), ['work0', 'work1', 'work2', 'work3']);
    assert.deepEqual([...frames({ ...base, state: EntityState.GATHER, atWork: false })].sort(), ['idle0', 'idle1']);
    assert.deepEqual([...frames({ ...base, state: EntityState.DEFEND })].sort(), ['attack0', 'attack1', 'attack2']);
    assert.deepEqual(selectPose({ ...base, hurt: true, state: EntityState.DEFEND }), { anim: 'hurt', frame: 0 });
    assert.deepEqual(selectPose({ ...base, state: EntityState.REST, restReason: 'sleep' }), { anim: 'sleep', frame: 0 });
    assert.equal(selectPose({ ...base, state: EntityState.REST, restReason: 'sleep', moving: true }).anim, 'walk');
    assert.deepEqual([0, 0.2, 1].map((d) => selectPose({ dead: true, deathT: d }).frame), [0, 1, 2]);
    // LOD halves the walk / work cycles and freezes idle
    assert.deepEqual([...frames({ ...base, moving: true, lod: true })].sort(), ['walk0', 'walk2']);
    assert.deepEqual([...frames({ ...base, lod: true })], ['idle0']);
});

test('Held tool / carried item / weapon / status icon mapping', () => {
    const tile = (type, extra = {}) => ({ type, isWater: () => type === TileType.SHALLOW_WATER || type === TileType.WATER, ...extra });
    assert.equal(workKindFor(EntityState.BUILD, null, null), 'build');
    assert.equal(workKindFor(EntityState.GATHER, 'wood', tile(TileType.FOREST)), 'chop');
    assert.equal(workKindFor(EntityState.GATHER, 'iron', tile(TileType.MOUNTAIN)), 'dig');
    assert.equal(workKindFor(EntityState.GATHER, 'food', tile(TileType.SHALLOW_WATER, { resource: 'fish' })), 'fish');
    assert.equal(workKindFor(EntityState.GATHER, 'food', tile(TileType.GRASS)), 'harvest');
    assert.equal(posePlan({ anim: 'work', frame: 0, dir: 'e', kind: 'chop' }).tool, 'axe');
    assert.equal(posePlan({ anim: 'work', frame: 0, dir: 'e', kind: 'fish' }).tool, 'rod');
    assert.equal(carryFor({ wood: 0, stone: 0, food: 0, herb: 0 }), null);
    assert.equal(carryFor({ wood: 4, stone: 1, food: 0 }), 'wood');
    assert.equal(carryFor({ food: 3 }, 'fisher'), 'fish');
    assert.equal(carryFor({ food: 3 }, 'farmer'), 'grain');
    assert.equal(carryFor({ iron: 2, gold: 2, stone: 3 }), 'ore');
    assert.equal(weaponFor('soldier', 'archer', 'classical'), 'bow');
    assert.equal(weaponFor('soldier', 'vanguard', 'tribal'), 'club');
    assert.equal(weaponFor('soldier', 'vanguard', 'modern'), 'sword');
    assert.equal(weaponFor('worker', 'miner', 'classical'), null);
    assert.equal(weaponFor('worker', 'miner', 'classical', true), 'pick');
    assert.equal(weaponFor('leader', 'leader', 'classical', true), 'sword');
    const e = { state: EntityState.REST, memory: { restReason: 'sleep' }, hp: 10, maxHp: 100, hunger: 90, routedTimer: 0 };
    assert.equal(statusFor(e), 'sleep');
    assert.equal(statusFor({ ...e, memory: { restReason: 'flee' } }), 'flee');
    assert.equal(statusFor({ ...e, state: EntityState.IDLE }), 'hurt');
    assert.equal(statusFor({ ...e, state: EntityState.IDLE, hp: 100 }), 'hungry');
    assert.equal(statusFor({ ...e, state: EntityState.IDLE, hp: 100, hunger: 0 }), null);
    for (const id of STATUS_ICONS) assert.ok(compileStatusIcon(id).w > 0);
    // tools rotate about their grip: the grip pixel stays at the origin
    for (const [id, t] of Object.entries(PERSON_TOOLS)) {
        for (const deg of [0, 45, 90, 135]) {
            const cells = rotatePart(t, deg);
            assert.ok(cells.some((c) => c.x === 0 && c.y === 0), `${id}@${deg}`);
        }
    }
});

test('Entity look: role / age / era / kingdom colour from the live entity', () => {
    const w = new World(30, 30, 16);
    w.generate('continents', 7);
    const v = new Village('orc', 10, 10, w);
    v.techLevel = 6;
    const fakeAi = { getVillage: (id) => (id === v.id ? v : null) };
    const e = new Entity(RaceId.ORC, 10, 10, v.id);
    e.role = 'soldier';
    e.unitClass = 'archer';
    e.age = e.maxAge * 0.5;
    const look = lookForEntity(e, fakeAi);
    assert.equal(look.era, 'modern');
    assert.equal(look.color, v.color);
    assert.equal(look.weapon, 'bow');
    assert.equal(look.age, 'adult');
    assert.equal(look, lookForEntity(e, fakeAi), 'interned');
    e.age = 0;
    const child = lookForEntity(e, fakeAi);
    assert.equal(child.age, 'child');
    assert.equal(child.role, 'worker');
    assert.equal(child.weapon, null);
});
(await import('./p4Sprites.mjs')).default(test);
(await import('./p6Buildings.mjs')).default(test);
(await import('./npcAiA1.mjs')).default(test);
(await import('./npcAiA2.mjs')).default(test);
(await import('./npcAiA3.mjs')).default(test);
(await import('./npcAiA4.mjs')).default(test);
(await import('./npcAiA5.mjs')).default(test);
(await import('./rlBrain.mjs')).default(test);
(await import('./rlCitizen.mjs')).default(test);
(await import('./rlCitizen.mjs')).registerTask4(test);
(await import('./rlCitizen.mjs')).registerTask6(test);
(await import('./rlSave.mjs')).default(test);
(await import('./rlTelemetry.mjs')).default(test);
(await import('./rlMlp.mjs')).default(test);
(await import('./rlSoak.mjs')).default(test);
(await import('./beastPressure.mjs')).default(test);
(await import('./dailyLife.mjs')).default(test);
(await import('./civIntelT1.mjs')).default(test);
(await import('./civSaveV8.mjs')).default(test);
(await import('./civIntelT2.mjs')).default(test);
(await import('./civIntelT3.mjs')).default(test);
(await import('./civIntelT4.mjs')).default(test);
(await import('./civIntelT5.mjs')).default(test);
(await import('./civIntelT6.mjs')).default(test);
(await import('./civIntelT7.mjs')).default(test);
(await import('./civSoak.mjs')).default(test);
(await import('./pixelIcons.mjs')).default(test);
(await import('./terrainPainter.mjs')).default(test);
(await import('./terrainBake.mjs')).default(test);
(await import('./vfxUpgrade.mjs')).default(test);
(await import('./vfxOverhaul.mjs')).default(test);
(await import('./audioUpgrade.mjs')).default(test);
(await import('./handoffFixes.mjs')).default(test);
(await import('./sfxBank.mjs')).default(test);
(await import('./musicComposer.mjs')).default(test);
(await import('./npcBehavior.mjs')).default(test);
(await import('./npcBehaviorSoak.mjs')).default(test);
(await import('./lastStand.mjs')).default(test);

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
