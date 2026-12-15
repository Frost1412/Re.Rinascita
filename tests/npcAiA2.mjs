// NPC AI upgrade, phase A2 ("creature core") regression tests: one-directional bear / golem
// hostility, melee reach vs separation (wolf and Crabzilla land their hits), giving up on unreachable
// prey, habitat-driven movement (sharks swim the deep sea, crabs stay on the shore), wildlife breeding
// within carrying capacity, slime split limit, all-race population stats, headless meteor impact and
// calendar-consistent animal ageing. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World, TICKS_PER_YEAR } from '../js/world.js';
import { AISystem, SLIME_MAX_SPLITS } from '../js/simulationAI.js';
import { EntityState, SHORE_LEASH } from '../js/entity.js';
import { RACES, RaceId, HABITAT, WILD_BREEDING_RACES } from '../js/race.js';
import { isTileWalkable, SWIM_ONLY } from '../js/pathfinding.js';
import { GodPowers } from '../js/godPowers.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint } from '../js/building.js';

function flatWorld(size = 40, type = TileType.GRASS) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = type;
            t.resource = null;
            t.zoneOwner = null;
        }
    }
    return { w, ai: new AISystem(w, null) };
}

/** Runs the given entities' own updates (no ecosystem / village bookkeeping) in 0.25 s steps. */
function runEntities(ai, list, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each && each(t) === false) return;
        ai._rebuildSpatialHash();
        for (const e of list) if (e.isAlive()) e.update(0.25, ai);
    }
}

/** Spawns an adult of `race` (spawned wildlife gets a random age; tests want deterministic adults). */
function adult(ai, race, x, y) {
    const e = ai.spawnEntity(race, x, y);
    assert.ok(e, `spawned ${race} at ${x},${y}`);
    e.age = e.maxAge * 0.3;
    return e;
}

/** Parks 3 frozen conspecifics far away so the "spare the last 3 wild animals" restraint stays off. */
function decoys(ai, race, size) {
    for (const [x, y] of [[1.5, 1.5], [size - 1.5, 1.5], [1.5, size - 1.5]]) adult(ai, race, x, y).frozenTimer = 1e9;
}

export default function register(test) {
    console.log('\n=== NPC AI A2: CREATURE CORE ===');

    test('A2 hostility: bear / golem rules are one-directional (predators keep to their prey lists)', () => {
        const { ai } = flatWorld(30);
        const at = (r, x) => adult(ai, r, x, 15);
        const bear = at(RaceId.BEAR, 5);
        const golem = at(RaceId.GOLEM, 7);
        for (const r of [RaceId.WOLF, RaceId.FOX, RaceId.SCORPION, RaceId.DIREWOLF]) {
            const p = at(r, 10);
            assert.strictEqual(ai._isHostilePair(p, bear), false, `${r} must not hunt bears`);
            assert.strictEqual(ai._isHostilePair(p, golem), false, `${r} must not hunt golems`);
            assert.strictEqual(ai._isHostilePair(bear, p), true, `bear still fights ${r}`);
            assert.strictEqual(ai._isHostilePair(golem, p), true, `golem still fights ${r}`);
        }
        // Prey-null monsters still attack bears and golems.
        const demon = at(RaceId.DEMON, 20);
        assert.strictEqual(ai._isHostilePair(demon, bear), true, 'demon attacks bears');
        assert.strictEqual(ai._isHostilePair(demon, golem), true, 'demon attacks golems');
        // Citizens only fight creatures that prey on their kind: foxes (chickens / rabbits) are left alone.
        const human = at(RaceId.HUMAN, 22);
        const fox = at(RaceId.FOX, 23);
        const wolf = at(RaceId.WOLF, 24);
        assert.strictEqual(ai._isHostilePair(human, fox), false, 'humans do not hunt down foxes as threats');
        assert.strictEqual(ai._isHostilePair(human, wolf), true, 'humans defend against wolves');
    });

    test('A2 hostility: a wolf with a bear closer than a sheep targets the sheep', () => {
        const { ai } = flatWorld(30);
        decoys(ai, RaceId.SHEEP, 30);
        const wolf = adult(ai, RaceId.WOLF, 15, 15);
        adult(ai, RaceId.BEAR, 16.5, 15).frozenTimer = 1e9;
        const sheep = adult(ai, RaceId.SHEEP, 15, 19);
        sheep.frozenTimer = 1e9;
        ai._rebuildSpatialHash();
        assert.strictEqual(ai.findNearestEnemyFor(wolf, 7.5)?.id, sheep.id, 'sheep chosen over the nearer bear');
        // A3: a lone wolf retreats from a bear (threat power > own power x courage); with two packmates
        // close by it holds its ground, so this checks target choice rather than threat response.
        for (const dy of [-1, 1]) adult(ai, RaceId.WOLF, 14, 15 + dy).frozenTimer = 1e9;
        runEntities(ai, [wolf], 1);
        assert.strictEqual(wolf.combatTargetId, sheep.id, 'wolf hunts the sheep');
    });

    test('A2 reach: a wolf kills a pinned sheep in < 8 s; Crabzilla lands hits on a pinned sheep', () => {
        for (const pred of [RaceId.WOLF, RaceId.CRABZILLA]) {
            const { ai } = flatWorld(40);
            decoys(ai, RaceId.SHEEP, 40);
            const hunter = adult(ai, pred, 15, 20);
            const sheep = adult(ai, RaceId.SHEEP, 19, 20);
            runEntities(ai, [hunter, sheep], 8, () => {
                sheep.x = 19;
                sheep.y = 20;
                sheep.frozenTimer = 1;
                return sheep.isAlive();
            });
            assert.ok(!sheep.isAlive(), `${pred} killed the pinned sheep within 8 s (hp left ${sheep.hp.toFixed(0)})`);
        }
    });

    test('A2 reach: reach covers both body radii and separation never pushes a fighter off its target', () => {
        const { ai } = flatWorld(30);
        const wolf = adult(ai, RaceId.WOLF, 10, 10);
        const sheep = adult(ai, RaceId.SHEEP, 11, 10);
        const crabzilla = adult(ai, RaceId.CRABZILLA, 20, 20);
        const human = adult(ai, RaceId.HUMAN, 25, 25);
        const sep = (a, b) => 0.52 + a.getBodyRadius() + b.getBodyRadius();
        assert.ok(wolf.getReachTo(sheep) > sep(wolf, sheep), 'wolf reach exceeds the wolf/sheep separation gap');
        assert.ok(crabzilla.getReachTo(human) > sep(crabzilla, human), 'Crabzilla reach exceeds its separation gap');
        assert.ok(human.getReachTo(crabzilla) > sep(crabzilla, human), 'a citizen can reach Crabzilla past its body');
        assert.strictEqual(human.getReachTo(sheep), human.getAttackRange(), 'citizen reach vs ordinary foes unchanged');
        // Wolf standing 0.6 tiles from its target: separation must not push it back.
        wolf.x = 10.4;
        sheep.x = 11;
        wolf.state = EntityState.DEFEND;
        wolf.combatTargetId = sheep.id;
        ai._rebuildSpatialHash();
        wolf._applySeparation(0.25, ai);
        assert.strictEqual(wolf.x, 10.4, 'no push-apart from the current target');
        wolf.combatTargetId = null;
        wolf._applySeparation(0.25, ai);
        assert.ok(wolf.x < 10.4, 'other neighbours still separate');
    });

    test('A2 pursuit: prey across a deep river is dropped within 10 s and blacklisted', () => {
        const { w, ai } = flatWorld(40);
        for (let y = 0; y < 40; y++) for (let x = 19; x < 22; x++) w.getTile(x, y).type = TileType.DEEP_WATER;
        decoys(ai, RaceId.SHEEP, 40);
        const wolf = adult(ai, RaceId.WOLF, 16.5, 20.5);
        const sheep = adult(ai, RaceId.SHEEP, 23.5, 20.5);
        sheep.frozenTimer = 1e9;
        let gaveUpAt = null;
        runEntities(ai, [wolf], 12, (t) => {
            if (wolf._isSkippedTarget(`e:${sheep.id}`)) {
                gaveUpAt = t;
                return false;
            }
            return true;
        });
        assert.ok(gaveUpAt !== null && gaveUpAt <= 10, `wolf gave up on the unreachable sheep (at ${gaveUpAt}s)`);
        assert.ok(isTileWalkable(w, Math.floor(wolf.x), Math.floor(wolf.y), false, false), 'wolf stayed on land');
        // While blacklisted the sheep is not re-picked: the wolf goes back to wandering.
        runEntities(ai, [wolf], 2);
        assert.strictEqual(wolf.state, EntityState.IDLE, 'wolf idles / wanders instead of locking on');
        assert.notStrictEqual(wolf.combatTargetId, sheep.id);
    });

    test('A2 habitat: one habitat field per race drives every water rule', () => {
        const valid = new Set(Object.values(HABITAT));
        for (const [id, def] of Object.entries(RACES)) assert.ok(valid.has(def.habitat), `${id} has a habitat`);
        assert.strictEqual(RACES.reef_shark.habitat, HABITAT.AQUATIC);
        assert.strictEqual(RACES.sea_serpent.habitat, HABITAT.AQUATIC);
        assert.strictEqual(RACES.kraken.habitat, HABITAT.AQUATIC);
        assert.strictEqual(RACES.crab.habitat, HABITAT.AMPHIBIOUS);
        assert.strictEqual(RACES.turtle.habitat, HABITAT.AMPHIBIOUS);
        const { w, ai } = flatWorld(20);
        w.getTile(5, 5).type = TileType.DEEP_WATER;
        const shark = ai.spawnEntity(RaceId.REEF_SHARK, 5.5, 5.5);
        const griffin = adult(ai, RaceId.GRIFFIN, 10, 10);
        const crab = adult(ai, RaceId.CRAB, 12, 12);
        const wolf = adult(ai, RaceId.WOLF, 14, 14);
        assert.ok(shark && shark.isAquatic(), 'shark spawns in deep water and is aquatic');
        assert.strictEqual(shark.canSail(ai), SWIM_ONLY);
        assert.strictEqual(isTileWalkable(w, 6, 6, false, SWIM_ONLY), false, 'swimmers cannot enter land');
        assert.strictEqual(isTileWalkable(w, 5, 5, false, SWIM_ONLY), true, 'swimmers enter deep water');
        assert.strictEqual(griffin.canSail(ai), true, 'flyers cross deep water');
        assert.strictEqual(crab.canSail(ai), true, 'amphibians cross deep water');
        assert.strictEqual(wolf.canSail(ai), false, 'land animals do not');
        // An aquatic creature dropped on land flops back into the water.
        const stranded = ai.spawnEntity(RaceId.REEF_SHARK, 8.5, 5.5);
        runEntities(ai, [stranded], 4);
        assert.ok(w.getTile(Math.floor(stranded.x), Math.floor(stranded.y)).isWater(), 'stranded shark returned to water');
    });

    test('A2 habitat: sharks and serpents keep swimming in deep water (idle < 40%), never on land', () => {
        for (const race of [RaceId.REEF_SHARK, RaceId.SEA_SERPENT]) {
            const { w, ai } = flatWorld(40, TileType.DEEP_WATER);
            for (let y = 0; y < 40; y++) for (let x = 0; x < 6; x++) w.getTile(x, y).type = TileType.GRASS;
            const e = adult(ai, race, 25.5, 20.5);
            let still = 0;
            let samples = 0;
            let onLand = 0;
            let lx = e.x;
            let ly = e.y;
            const x0 = e.x;
            const y0 = e.y;
            let far = 0;
            runEntities(ai, [e], 60, (t) => {
                if (Math.round(t * 4) % 4 === 0) {
                    samples++;
                    if (Math.hypot(e.x - lx, e.y - ly) < 0.05) still++;
                    lx = e.x;
                    ly = e.y;
                    if (!w.getTile(Math.floor(e.x), Math.floor(e.y)).isWater()) onLand++;
                    far = Math.max(far, Math.hypot(e.x - x0, e.y - y0));
                }
                return true;
            });
            assert.strictEqual(onLand, 0, `${race} never on land`);
            assert.ok(still / samples < 0.4, `${race} idle share ${(still / samples).toFixed(2)} < 0.4`);
            assert.ok(far > 4, `${race} roams (max ${far.toFixed(1)} tiles from start)`);
        }
    });

    test(`A2 habitat: a crab wanders but stays within ${SHORE_LEASH + 1} tiles of the shore`, () => {
        const { w, ai } = flatWorld(60);
        for (let y = 0; y < 60; y++) {
            for (let x = 0; x < 60; x++) {
                w.getTile(x, y).type = x < 25 ? TileType.GRASS : x < 28 ? TileType.SAND : x < 31 ? TileType.SHALLOW_WATER : TileType.DEEP_WATER;
            }
        }
        for (const race of [RaceId.CRAB, RaceId.TURTLE]) {
            const e = adult(ai, race, 26.5, 30.5);
            let worst = 0;
            let minX = e.x;
            let maxX = e.x;
            runEntities(ai, [e], 120, () => {
                // Shore line lies between x = 27 (sand) and x = 28 (shallow water).
                worst = Math.max(worst, Math.abs(e.x - 28));
                minX = Math.min(minX, e.x);
                maxX = Math.max(maxX, e.x);
                return true;
            });
            assert.ok(worst <= SHORE_LEASH + 1, `${race} max distance from shore ${worst.toFixed(1)}`);
            assert.ok(maxX - minX > 1, `${race} still moves around (${minX.toFixed(1)}..${maxX.toFixed(1)})`);
        }
    });

    test('A2 ecology: wildlife breeds in pairs with a cooldown and never exceeds carrying capacity', () => {
        const { w, ai } = flatWorld(60);
        for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) if ((x * 7 + y * 3) % 5 === 0) w.getTile(x, y).type = TileType.FOREST;
        const a = adult(ai, RaceId.DEER, 30, 30);
        const b = adult(ai, RaceId.DEER, 31, 30);
        const cap = ai.getWildCapacity(RaceId.DEER);
        assert.ok(cap >= 2 && cap <= RACES.deer.wildCap, `deer capacity ${cap}`);
        let maxSeen = 0;
        let firstBirthCall = null;
        for (let call = 0; call < 200; call++) {
            const known = new Set(ai.entities.map((e) => e.id));
            ai._updateWildlifeEcosystem();
            const n = ai.entities.filter((e) => e.race === RaceId.DEER && e.isAlive()).length;
            // Newborns start at age 0 (migrants arrive as young adults).
            const born = ai.entities.filter((e) => !known.has(e.id) && e.race === RaceId.DEER && e.age === 0);
            if (born.length > 0 && firstBirthCall === null) {
                firstBirthCall = call;
                assert.ok(a.breedCooldown > 0 && b.breedCooldown > 0, 'both parents get a breeding cooldown');
            }
            maxSeen = Math.max(maxSeen, n);
            // let the young grow up so they can breed too
            for (const e of ai.entities) if (e.race === RaceId.DEER) e.age = Math.max(e.age, e.maxAge * 0.2);
        }
        assert.ok(firstBirthCall !== null, 'a mature pair produced young');
        assert.ok(maxSeen <= cap, `deer population ${maxSeen} stays within capacity ${cap}`);
        assert.ok(maxSeen >= Math.min(cap, 4), `population grew toward capacity (${maxSeen}/${cap})`);
        // A lone animal never breeds.
        const { ai: ai2 } = flatWorld(30);
        adult(ai2, RaceId.BEAR, 15, 15);
        for (let i = 0; i < 20; i++) ai2._updateWildlifeEcosystem();
        assert.ok(ai2.entities.filter((e) => e.race === RaceId.BEAR).length <= RACES.bear.wildFloor, 'lone bear: only migration up to the floor');
    });

    test('A2 ecology: capacities fit the wildlife budget; corral livestock has its own budget', () => {
        const { w, ai } = flatWorld(120);
        for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) w.getTile(x, y).type = [TileType.GRASS, TileType.FOREST, TileType.SAND, TileType.SNOW, TileType.MOUNTAIN][(x >> 3) % 5];
        let sum = 0;
        for (const r of WILD_BREEDING_RACES) {
            const c = ai.getWildCapacity(r);
            assert.ok(c >= (RACES[r].wildFloor ?? 2), `${r} capacity >= floor`);
            sum += c;
        }
        assert.ok(sum <= ai.maxWildlifeEntities, `sum of capacities ${sum} within the wildlife budget`);
        // Livestock never takes wildlife slots (nor citizens').
        const v = new Village('human', 60, 60, w);
        ai.villages.push(v);
        ai.villageMap.set(v.id, v);
        const corral = new Building(BuildingType.CORRAL, 50, 50, v.id, true);
        v.buildings.push(corral);
        occupyFootprint(w, corral);
        ai.maxWildlifeEntities = 1;
        assert.ok(ai.spawnEntity(RaceId.SHEEP, 10.5, 10.5), 'one wild sheep fits');
        assert.strictEqual(ai.spawnEntity(RaceId.SHEEP, 11.5, 10.5), null, 'wildlife budget full');
        const stock = ai.spawnEntity(RaceId.SHEEP, 12.5, 10.5, null, corral.id);
        assert.ok(stock && stock.corralId === corral.id, 'livestock still spawns into its own budget');
        assert.strictEqual(ai._getCategoryCounts().livestock, 1);
    });

    test(`A2 ecology: a slime lineage splits at most ${SLIME_MAX_SPLITS} times and never on old age`, () => {
        const { w, ai } = flatWorld(40);
        w.laws.aging = false;
        adult(ai, RaceId.SLIME, 20, 20);
        const generations = [];
        for (let round = 0; round < 4; round++) {
            const slimes = ai.entities.filter((e) => e.race === RaceId.SLIME && e.isAlive());
            generations.push(slimes.length);
            for (const s of slimes) s.takeDamage(9999, { trueDamage: true });
            ai.step(0.05);
        }
        assert.deepStrictEqual(generations, [1, 2, 4, 0], `slimes per round: ${generations}`);
        const old = adult(ai, RaceId.SLIME, 10, 10);
        old.age = old.maxAge; // dies of old age
        old.dead = true;
        ai.step(0.05);
        assert.strictEqual(ai.entities.filter((e) => e.race === RaceId.SLIME && e.isAlive()).length, 0, 'no split on old age');
    });

    test('A2 stats: population by race covers every race', () => {
        const { ai } = flatWorld(30);
        adult(ai, RaceId.UNICORN, 10, 10);
        adult(ai, RaceId.FOX, 12, 10);
        const pop = ai.getPopulationByRace();
        for (const id of Object.keys(RACES)) assert.ok(id in pop, `${id} counted`);
        assert.strictEqual(pop.unicorn, 1);
        assert.strictEqual(pop.fox, 1);
    });

    test('A2 god powers: meteor damage lands in the simulation without any renderer / VFX', () => {
        const { w, ai } = flatWorld(40);
        globalThis.performance ??= { now: () => Date.now() };
        const gp = new GodPowers(w, ai, null, null);
        const victim = adult(ai, RaceId.SHEEP, 20.5, 20.5);
        const hp0 = victim.hp;
        assert.ok(gp.apply('meteor', 20, 20, 1));
        assert.strictEqual(victim.hp, hp0, 'impact waits for the fall');
        for (let i = 0; i < 25; i++) ai.step(0.05);
        assert.ok(!victim.isAlive() || victim.hp < hp0, 'meteor damaged the sheep headless');
        assert.strictEqual(w.getTile(20, 20).type, TileType.LAVA, 'crater formed');
    });

    test('A2 ageing: wild animals age one calendar year per TICKS_PER_YEAR ticks; spawned wildlife has varied ages', () => {
        const { ai } = flatWorld(30);
        const deer = ai.spawnEntity(RaceId.DEER, 10, 10);
        deer.age = 5;
        // 120 ticks of 0.05 s, applied as the staggered AI does (every 5th tick with 5 x dt).
        for (let i = 0; i < TICKS_PER_YEAR / 5; i++) deer.update(0.25, ai);
        assert.ok(Math.abs(deer.age - 6) < 1e-6, `deer aged ${(deer.age - 5).toFixed(3)} years in one calendar year`);
        const w2 = new World(80, 80, 16);
        w2.generate('continents', 777);
        const ai2 = new AISystem(w2, null);
        ai2.seedStarterWorld();
        const wild = ai2.entities.filter((e) => !e.raceDef.isCivilized);
        const ages = new Set(wild.map((e) => (e.age / e.maxAge).toFixed(2)));
        assert.ok(ages.size > wild.length / 2, 'seeded wildlife ages are randomised (no single cohort)');
        assert.ok(wild.every((e) => e.age < e.maxAge * 0.5), 'seeded wildlife starts below half its lifespan');
    });
}
