// NPC behaviour suite (docs/npc-review.md): deterministic scenario tests of what citizens and
// creatures do — eating, foraging, fleeing to shelter, fighting with hysteresis, sleeping, building,
// delivering, creatures hunting and fleeing — plus RL policy sanity in canonical states per era and
// the blood-lesson filter. Long headless runs (population, stuck / ping-pong / starvation health)
// live in tests/npcBehaviorSoak.mjs. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import {
    Entity, EntityState, SOLDIER_RETREAT_HP, RETREAT_RECOVER_MARGIN, FIGHT_ODDS_HYSTERESIS, CHASE_FASTER_CONTACT,
    BEAST_REGROUP_SECONDS,
} from '../js/entity.js';
import { RaceId } from '../js/race.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint, distToBuilding } from '../js/building.js';
import { setSimRandomOverride } from '../js/simContext.js';
import {
    MacroAction, MEAL_HUNGER, computeBiologicalBias, decodeState, encodeState, isQuietState, applyBloodLesson,
    createCulturalBrain, profileFor, selectAction, bucketHp, bucketHunger, N_STATES, N_ACTIONS,
} from '../js/rlBrain.js';

function flatWorld(size = 50) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.resource = null;
            t.zoneOwner = null;
        }
    }
    w.tickCount = 0;
    w.getNightFactor = () => 0;
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, v, era = 1) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.resources.food = 300;
    v.techLevel = era;
    return v;
}

function addBuilding(w, v, type, x, y, constructed = true) {
    const b = new Building(type, x, y, v.id, constructed);
    v.buildings.push(b);
    occupyFootprint(w, b);
    return b;
}

function citizen(ai, race, x, y, v, role = 'worker', profession = 'builder') {
    const e = new Entity(race, x, y, v.id);
    e.age = e.maxAge * 0.3;
    e.role = role;
    e.profession = profession;
    e.personality = null;
    e.traits = [];
    e.hunger = 0;
    e.fatigue = 0;
    ai._registerEntity(e);
    v.population = (v.population || 0) + 1;
    return e;
}

function creature(ai, race, x, y) {
    const e = ai.spawnEntity(race, x, y);
    assert.ok(e, `spawned ${race}`);
    e.age = e.maxAge * 0.3;
    e.hp = e.maxHp;
    return e;
}

function run(ai, list, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each && each(t) === false) return;
        ai._rebuildSpatialHash();
        for (const e of list) if (e.isAlive()) e.update(0.25, ai);
    }
}

function withRandom(fn, value = 0.5) {
    setSimRandomOverride(() => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Context for selectAction in a canonical state (blank culture, no personal Q, the era's MLP prior off). */
function canon(era, o) {
    const c = {
        era, hpRatio: 1, hunger: 10, threat: 0, urgency: 0, decreeFit: 1, crisis: false, taskBoardEmpty: false,
        hasConstruction: true, atShelter: false, canSkirmish: false, villagePop: 20, noFood: false, personality: null,
        qCult: null, cultureShare: -1, personalQ: null, mlp: null, ...o,
    };
    c.state = encodeState({ hp: bucketHp(c.hpRatio), hunger: bucketHunger(c.hunger), threat: c.threat, urgency: c.urgency, decreeFit: c.decreeFit });
    return c;
}

export default function register(test) {
    console.log('\n=== NPC BEHAVIOUR (review suite) ===');

    // ------------------------------------------------------------------ needs
    test('NPC needs: a hungry citizen walks to the pantry and eats; a peckish one keeps working', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            addBuilding(w, v, BuildingType.HOUSE, 22, 22);
            const hungry = citizen(ai, 'human', 33, 30, v);
            hungry.hunger = 80;
            const peckish = citizen(ai, 'human', 17, 20, v);
            peckish.hunger = MEAL_HUNGER - 8;
            const food0 = v.resources.food;
            let peckishAte = false;
            let minHunger = hungry.hunger;
            run(ai, [hungry, peckish], 30, () => {
                peckish.hunger = MEAL_HUNGER - 8; // held just under the threshold
                minHunger = Math.min(minHunger, hungry.hunger);
                if (peckish.state === EntityState.REST && peckish.memory.restReason === 'eat') peckishAte = true;
            });
            assert.ok(minHunger < 30, `the hungry one ate (lowest hunger ${minHunger.toFixed(0)})`);
            assert.ok(v.resources.food < food0, 'from the pantry');
            assert.ok(!peckishAte, 'a citizen below the meal threshold does not walk off to eat');
        });
    });

    test('NPC needs: a hungry citizen eats at the nearest tavern, not the first one built across town', () => {
        withRandom(() => {
            const { w, ai } = flatWorld(60);
            const v = addVillage(ai, new Village('human', 30, 30, w), 3);
            const far = addBuilding(w, v, BuildingType.TAVERN, 8, 8);
            const near = addBuilding(w, v, BuildingType.TAVERN, 44, 44);
            const e = citizen(ai, 'human', 47.5, 40.5, v);
            e.hunger = 80;
            let ateAt = null;
            run(ai, [e], 10, () => {
                if (!ateAt && e.hunger < 40) ateAt = { x: e.x, y: e.y };
            });
            assert.ok(ateAt, 'ate within 10 s');
            assert.ok(distToBuilding(ateAt.x, ateAt.y, near) < 2.5, `at the near tavern (${distToBuilding(ateAt.x, ateAt.y, near).toFixed(1)} tiles off)`);
        });
    });

    test('NPC needs: the meal instinct starts at MEAL_HUNGER and turns to foraging when there is nothing to eat', () => {
        const at = (hunger, noFood) => canon(3, { hunger, noFood });
        assert.equal(computeBiologicalBias(at(MEAL_HUNGER - 1, false), MacroAction.REST_RECOVER), 0, 'no meal pull below the threshold');
        assert.ok(computeBiologicalBias(at(MEAL_HUNGER, false), MacroAction.REST_RECOVER) > 0, 'a meal pull from the threshold');
        assert.equal(computeBiologicalBias(at(80, true), MacroAction.REST_RECOVER), 0, 'no meal pull with nothing to eat');
        assert.ok(computeBiologicalBias(at(80, true), MacroAction.FORAGE_SAFE) > computeBiologicalBias(at(80, false), MacroAction.REST_RECOVER),
            'empty pantry: foraging pulls harder than a meal would');
    });

    test('NPC needs: with the pantry empty a hungry citizen forages instead of resting, and eats what it finds', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 1);
            v.resources.food = 0;
            for (let y = 30; y < 33; y++) for (let x = 30; x < 33; x++) {
                const t = w.getTile(x, y);
                t.resource = 'berry';
                t.resourceAmount = 6;
            }
            const e = citizen(ai, 'human', 26, 26, v, 'worker', 'farmer');
            e.hunger = 80;
            let foraged = false;
            let rested = 0;
            run(ai, [e], 60, () => {
                if (e.state === EntityState.GATHER) foraged = true;
                if (e.state === EntityState.REST && e.memory.restReason === 'eat') rested++;
            });
            assert.ok(foraged, 'went foraging');
            assert.ok(rested < 8, `did not sit at an empty table (${rested} rest:eat updates)`);
            assert.ok(e.hunger < 80 || v.resources.food > 0, `found food (hunger ${e.hunger.toFixed(0)}, pantry ${v.resources.food})`);
        });
    });

    test('NPC needs: a starving hunter eats the meat it carries when the pantry is empty', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 1);
            v.resources.food = 0;
            // Far out on the hunt: walking the meat home first would starve it on the way.
            const e = citizen(ai, 'human', 45, 45, v, 'worker', 'hunter');
            e.inventory.meat = 3;
            e.hunger = 92;
            e._enterRest('eat');
            let minHunger = e.hunger;
            run(ai, [e], 3, () => {
                minHunger = Math.min(minHunger, e.hunger);
            });
            assert.ok(e.inventory.meat < 3, 'ate from its own catch');
            assert.ok(minHunger < 80, `on the spot (lowest hunger ${minHunger.toFixed(0)})`);
        });
    });

    test('NPC needs: tired citizens turn in at night and get up rested', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            addBuilding(w, v, BuildingType.HOUSE, 22, 22);
            const e = citizen(ai, 'human', 30, 30, v);
            e.memory.fatigue = 70;
            w.getNightFactor = () => 1;
            run(ai, [e], 3);
            assert.equal(e.state, EntityState.REST, 'resting');
            assert.equal(e.memory.restReason, 'sleep', 'asleep');
            run(ai, [e], 120, () => e.state !== EntityState.REST ? false : undefined);
            assert.ok((e.memory.fatigue ?? 0) < 20 || e.state === EntityState.REST, 'only gets up once rested');
        });
    });

    // ------------------------------------------------------------------ work
    test('NPC work: builders raise a blueprint and woodcutters deliver wood to the village', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            v.resources.wood = 200;
            v.resources.stone = 200;
            const site = addBuilding(w, v, BuildingType.HOUSE, 30, 22, false);
            v.refreshTaskBoard(w, ai);
            const builders = [citizen(ai, 'human', 27, 26, v), citizen(ai, 'human', 28, 27, v)];
            run(ai, builders, 30);
            assert.ok(site.progress > 0, `the site advanced (${site.progress.toFixed(1)}/${site.buildWork})`);

            const { w: w2, ai: ai2 } = flatWorld();
            const v2 = addVillage(ai2, new Village('human', 25, 25, w2), 1);
            for (let y = 18; y < 22; y++) for (let x = 30; x < 34; x++) w2.getTile(x, y).type = TileType.FOREST;
            v2.resources.wood = 0;
            v2.refreshTaskBoard(w2, ai2);
            const cutters = [citizen(ai2, 'human', 27, 25, v2, 'worker', 'woodcutter'), citizen(ai2, 'human', 26, 26, v2, 'worker', 'woodcutter')];
            run(ai2, cutters, 90, () => (v2.resources.wood > 0 ? false : undefined));
            assert.ok(v2.resources.wood > 0, `wood delivered (${v2.resources.wood})`);
        });
    });

    // ------------------------------------------------------------------ danger
    test('NPC danger: a civilian runs from a direwolf to the shelter it reaches first and survives', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            // T3: a T1 civilian may underrate the beast and stand (decisions.md, T1 harshness).
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            const near = addBuilding(w, v, BuildingType.HOUSE, 20, 25);
            addBuilding(w, v, BuildingType.HOUSE, 34, 34);
            const e = citizen(ai, 'human', 22.5, 27.5, v);
            const wolf = creature(ai, RaceId.DIREWOLF, 23.5, 28.8);
            wolf.frozenTimer = 1e9;
            ai._rebuildSpatialHash();
            e.memory.shelterFromId = wolf.id;
            const chosen = e._pickShelter(ai, v);
            assert.equal(chosen?.id, near.id, 'the house two steps away, though the wolf stands within 4 tiles of it');
            e.memory.shelterFromId = null;
            let hid = false;
            run(ai, [e], 8, () => {
                if (e.sheltered || (e.state === EntityState.REST && e.memory.restReason === 'shelter')) hid = true;
            });
            assert.ok(e.isAlive(), 'alive');
            assert.ok(hid, `took shelter (${e.state}/${e.memory.restReason})`);
            assert.equal(e.memory.shelterId, near.id, 'in the near house');
        });
    });

    test('NPC danger: from a boss the shelter is the one far from it, never next to it', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            const byDragon = addBuilding(w, v, BuildingType.HOUSE, 22, 25);
            const far = addBuilding(w, v, BuildingType.HOUSE, 34, 34);
            const e = citizen(ai, 'human', 24.5, 27.5, v);
            const dragon = creature(ai, RaceId.DRAGON, 21.5, 28.5);
            dragon.frozenTimer = 1e9;
            e.memory.shelterFromId = dragon.id;
            ai._rebuildSpatialHash();
            const chosen = e._pickShelter(ai, v);
            assert.notEqual(chosen?.id, byDragon.id, 'not the house the dragon stands at');
            assert.equal(chosen?.id, far.id);
        });
    });

    test('NPC danger: soldiers engage a direwolf raid and a wounded soldier retreats, then waits to recover before going back', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            addBuilding(w, v, BuildingType.HOUSE, 20, 20);
            const soldiers = [citizen(ai, 'human', 26, 27, v, 'soldier'), citizen(ai, 'human', 27, 27, v, 'soldier'), citizen(ai, 'human', 26, 28, v, 'soldier')];
            for (const s of soldiers) s.unitClass = 'infantry';
            const wolf = creature(ai, RaceId.DIREWOLF, 31.5, 29.5);
            wolf.frozenTimer = 1e9;
            ai._rebuildSpatialHash();
            ai._updateWarfareCampaigns(1);
            run(ai, soldiers, 3);
            const engaged = soldiers.filter((s) => s.state === EntityState.DEFEND && s.target?.entityId === wolf.id);
            assert.ok(engaged.length >= 2, `soldiers engage the raider (${engaged.length}/3)`);

            const hurt = soldiers[0];
            hurt.hp = hurt.maxHp * (SOLDIER_RETREAT_HP - 0.05);
            run(ai, [hurt], 1);
            assert.equal(hurt.state, EntityState.REST, 'retreats below SOLDIER_RETREAT_HP');
            // Patched up a little, still below the recovery line: it does not turn back.
            hurt.hp = hurt.maxHp * (SOLDIER_RETREAT_HP + RETREAT_RECOVER_MARGIN * 0.5);
            let reengaged = false;
            run(ai, [hurt], 4, () => {
                hurt.hp = hurt.maxHp * (SOLDIER_RETREAT_HP + RETREAT_RECOVER_MARGIN * 0.5);
                if (hurt.state === EntityState.DEFEND) reengaged = true;
            });
            assert.ok(!reengaged, 'no re-engaging until recovered past the margin');
            let back = false;
            run(ai, [hurt], 4, () => {
                hurt.hp = hurt.maxHp * Math.min(0.95, SOLDIER_RETREAT_HP + RETREAT_RECOVER_MARGIN + 0.05);
                if (hurt.state === EntityState.DEFEND) back = true;
            });
            assert.ok(back, 'recovered past the margin, it rejoins the fight');
        });
    });

    test('NPC danger: soldiers who lose their beast regroup toward the core and take up the next one without standing down', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            const soldiers = [citizen(ai, 'human', 30, 27, v, 'soldier'), citizen(ai, 'human', 31, 27, v, 'soldier'), citizen(ai, 'human', 30, 28, v, 'soldier')];
            for (const s of soldiers) s.unitClass = 'infantry';
            const worker = citizen(ai, 'human', 31, 28, v, 'worker');
            const wolf = creature(ai, RaceId.DIREWOLF, 33.5, 28.5);
            wolf.frozenTimer = 1e9;
            ai._rebuildSpatialHash();
            ai._updateWarfareCampaigns(1);
            run(ai, soldiers, 2);
            const s = soldiers.find((x) => x.state === EntityState.DEFEND && x.target?.entityId === wolf.id);
            assert.ok(s, 'a soldier engages the direwolf');
            // The wolf is gone (killed or vanished): the soldier stays on guard, falling back to the core.
            wolf.hp = 0;
            wolf.dead = true;
            const states = [];
            run(ai, [s], 1, () => { states.push(s.state); });
            assert.equal(s.state, EntityState.DEFEND);
            assert.equal(s.target?.kind, 'regroup');
            // The next wolf of the pack is taken up from the regroup, never through idle.
            const wolf2 = creature(ai, RaceId.DIREWOLF, s.x + 2.5, s.y + 0.5);
            wolf2.frozenTimer = 1e9;
            run(ai, [s], 1, () => { states.push(s.state); });
            assert.equal(s.target?.entityId, wolf2.id, 'engages the next beast');
            assert.ok(states.every((x) => x === EntityState.DEFEND), `no stand-down in between (${[...new Set(states)].join(',')})`);
            // Nothing left: it falls back toward the core and stands down after BEAST_REGROUP_SECONDS.
            wolf2.hp = 0;
            wolf2.dead = true;
            const core = { x: v.centerX + 0.5, y: v.centerY + 0.5 };
            const from = d(s, core);
            let idleAt = null;
            run(ai, [s], BEAST_REGROUP_SECONDS + 1.5, (t) => {
                if (idleAt == null && s.state === EntityState.IDLE) idleAt = t;
            });
            assert.ok(idleAt != null && idleAt >= BEAST_REGROUP_SECONDS - 0.5, `stands down after the regroup (${idleAt})`);
            assert.ok(d(s, core) < from, 'fell back toward the core');
            // A civilian who fought a beast just goes back to its day.
            worker.state = EntityState.DEFEND;
            worker.target = { kind: 'entity', entityId: wolf.id, beast: true };
            run(ai, [worker], 0.5);
            assert.notEqual(worker.target?.kind, 'regroup');
            // A prowler heading back to the wild at dawn, after nobody, is let go.
            const leaving = creature(ai, RaceId.DIREWOLF, s.x + 4, s.y);
            leaving.frozenTimer = 1e9;
            leaving.prowlLeaving = true;
            s.state = EntityState.IDLE;
            s.target = null;
            run(ai, [s], 1);
            assert.notEqual(s.target?.entityId, leaving.id, 'a leaving prowler is not chased');
        });
    });

    test('NPC danger: a fight verdict holds for the beast already engaged (no fight/hold flapping at the odds line)', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            const s = citizen(ai, 'human', 26, 26, v, 'soldier');
            const bear = creature(ai, RaceId.BEAR, 28.5, 26.5);
            bear.frozenTimer = 1e9;
            ai._rebuildSpatialHash();
            // Find the HP at which a fresh look says "hold" and an engaged look still says "fight".
            const verdict = () => s._assessMonster(ai, v, bear, true, null);
            let found = false;
            for (let hp = s.maxHp; hp > 1; hp -= s.maxHp / 40) {
                s.hp = hp;
                s.state = EntityState.IDLE;
                s.target = null;
                const fresh = verdict();
                s.state = EntityState.DEFEND;
                s.target = { kind: 'entity', entityId: bear.id };
                const engaged = verdict();
                assert.ok(!(fresh === 'fight' && engaged !== 'fight'), 'engaged never weaker than fresh');
                if (fresh !== 'fight' && engaged === 'fight') found = true;
            }
            assert.ok(found, `a band of odds where the engaged soldier keeps fighting (hysteresis ${FIGHT_ODDS_HYSTERESIS})`);
        });
    });

    // ------------------------------------------------------------------ creatures
    test('NPC creatures: a wolf hunts a sheep, the sheep runs, and a bear does not chase a faster fox across the map', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const wolf = creature(ai, RaceId.WOLF, 20.5, 20.5);
            const sheep = creature(ai, RaceId.SHEEP, 24.5, 21.5);
            // Predators spare the last three of a wild species: give the flock a few more.
            for (let i = 0; i < 3; i++) creature(ai, RaceId.SHEEP, 40.5 + i, 40.5);
            ai._rebuildSpatialHash();
            let wolfChased = false;
            let sheepFled = false;
            const start = { x: sheep.x, y: sheep.y };
            run(ai, [wolf, sheep], 8, () => {
                if (wolf.combatTargetId === sheep.id || wolf.target?.entityId === sheep.id) wolfChased = true;
                if (sheep.isAlive() && d(sheep, wolf) > d(start, wolf) + 0.5) sheepFled = true;
            });
            assert.ok(wolfChased, 'the wolf goes for the sheep');
            assert.ok(sheepFled || !sheep.isAlive(), 'the sheep runs (or is caught)');

            const bear = creature(ai, RaceId.BEAR, 30.5, 35.5);
            const fox = creature(ai, RaceId.FOX, 30.5 + 2 + CHASE_FASTER_CONTACT + 3, 35.5);
            ai._rebuildSpatialHash();
            assert.ok(fox.getSpeed(ai) > bear.getSpeed(ai), 'the fox is faster');
            assert.equal(bear._canPursue(ai, fox, d(bear, fox)), false, 'no hopeless chase of a faster non-prey creature');
            assert.equal(bear._canPursue(ai, fox, bear.getReachTo(fox, ai) * 0.5), true, 'in reach it still strikes');
        });
    });

    // ------------------------------------------------------------------ RL brain
    test('NPC brain: canonical states give the instinctive choice at every era (no exploration, blank culture)', () => {
        withRandom(() => {
            for (let era = 1; era <= 6; era++) {
                const pick = (o) => selectAction(canon(era, o)).action;
                assert.equal(pick({ threat: 3, hpRatio: 0.2 }), MacroAction.FLEE_TO_SHELTER, `T${era}: hurt and outmatched → flee`);
                assert.equal(pick({ hunger: 85 }), MacroAction.REST_RECOVER, `T${era}: starving with food → eat`);
                assert.equal(pick({ hunger: 85, noFood: true }), MacroAction.FORAGE_SAFE, `T${era}: starving, nothing to eat → forage`);
                assert.equal(pick({ threat: 0 }), MacroAction.FOLLOW_DECREE, `T${era}: nothing wrong → follow the decree`);
            }
        }, 0.99);
    });

    test('NPC brain: decodeState inverts encodeState; blood lessons only for telling states', () => {
        for (let s = 0; s < N_STATES; s++) assert.equal(encodeState(decodeState(s)), s);
        const quiet = encodeState({ hp: 0, hunger: 1, threat: 0, urgency: 0, decreeFit: 1 });
        const threatened = encodeState({ hp: 0, hunger: 0, threat: 2, urgency: 0, decreeFit: 1 });
        const hurt = encodeState({ hp: 2, hunger: 1, threat: 0, urgency: 0, decreeFit: 1 });
        const starving = encodeState({ hp: 1, hunger: 2, threat: 0, urgency: 0, decreeFit: 0 });
        assert.ok(isQuietState(quiet) && !isQuietState(threatened) && !isQuietState(hurt) && !isQuietState(starving));
        const c = createCulturalBrain('human');
        assert.equal(applyBloodLesson(c, quiet, MacroAction.FOLLOW_DECREE, 3), false, 'a quiet choice teaches nothing');
        assert.equal(c.qTable[quiet * N_ACTIONS + MacroAction.FOLLOW_DECREE], 0);
        assert.equal(applyBloodLesson(c, threatened, MacroAction.ENGAGE_COMBAT, 3), true, 'a choice under threat teaches');
        assert.ok(c.qTable[threatened * N_ACTIONS + MacroAction.ENGAGE_COMBAT] < 0);
        assert.equal(profileFor(1).epsilon > profileFor(6).epsilon, true, 'exploration falls with the eras');
    });
}
