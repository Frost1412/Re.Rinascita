// revo_v29 Task 2: the RL brain inside the citizen loop — decision windows, macro-action → FSM
// mapping, interrupts, and the era harshness (T1 vision, flee threshold, monster misjudgement).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity, EntityState } from '../js/entity.js';
import { RaceId } from '../js/race.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint } from '../js/building.js';
import { setSimRandomOverride } from '../js/simContext.js';
import { MacroAction } from '../js/rlBrain.js';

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

function addVillage(ai, v, era = 3) {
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

function citizen(ai, x, y, v, profession = 'builder') {
    const e = new Entity('human', x, y, v.id);
    e.age = e.maxAge * 0.3;
    e.role = 'worker';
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
    e.frozenTimer = 1e9;
    return e;
}

function run(ai, list, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each && each(t) === false) return;
        ai._rebuildSpatialHash();
        for (const e of list) if (e.isAlive()) e.update(0.25, ai);
    }
}

function lcg(seed) {
    let x = seed >>> 0;
    return () => {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        return x / 4294967296;
    };
}

function withRandom(fn, value) {
    setSimRandomOverride(typeof value === 'function' ? value : () => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

export default function register(test) {
    console.log('\n=== revo_v29: RL BRAIN IN THE CITIZEN LOOP ===');

    test('RL loop: a citizen gets a brain and decides once per 3–5 s window', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 20, 20, w), 3);
            const e = citizen(ai, 22, 23, v);
            const wolf = creature(ai, RaceId.WOLF, 45, 45);
            assert.ok(e.rl, 'citizens carry a brain');
            assert.equal(wolf.rl, null, 'creatures do not');
            run(ai, [e], 20);
            assert.ok(e.rl.decisions >= 4 && e.rl.decisions <= 8, `decisions in 20 s: ${e.rl.decisions}`);
            assert.ok(e.rl.lastState >= 0 && e.rl.lastState < 216);
            assert.ok(e.rl.lastAction >= 0 && e.rl.lastAction < 9);
        }, lcg(3));
    });

    test('RL loop: FLEE_TO_SHELTER sends a civilian to shelter from the threat, BUILD_INFRA claims the build job', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 20, 20, w), 3);
            addBuilding(w, v, BuildingType.HOUSE, 12, 14);
            const e = citizen(ai, 22, 23, v);
            const bear = creature(ai, RaceId.BEAR, 25, 23);
            ai._rebuildSpatialHash();
            e._rlApply(ai, v, MacroAction.FLEE_TO_SHELTER, { threatId: bear.id });
            assert.equal(e.state, EntityState.REST);
            assert.equal(e.memory.restReason, 'shelter');
            assert.equal(e.memory.shelterFromId, bear.id);

            const f = citizen(ai, 22, 26, v, 'farmer');
            const site = addBuilding(w, v, BuildingType.HOUSE, 30, 30, false);
            v.taskBoard = [
                { id: 1, kind: 'farm', x: 24, y: 26, priority: 30, assigneeId: null, resourceType: 'food' },
                { id: 2, kind: 'build', x: 30, y: 30, priority: 10, assigneeId: null },
            ];
            f.rl.action = MacroAction.BUILD_INFRA;
            f.stateTimer = 0;
            f._stateIdle(0.25, ai, v);
            assert.equal(f.state, EntityState.BUILD, 'the build intent beats the farmer habit');
            assert.equal(f.target.buildingId, site.id);
        }, 0.99);
    });

    test('RL era vision: a T1 civilian misses a direwolf 4.5 tiles off that a T3 civilian runs from', () => {
        const flees = (era) => withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 20, 20, w), era);
            addBuilding(w, v, BuildingType.HOUSE, 12, 14);
            const e = citizen(ai, 22, 23, v);
            creature(ai, RaceId.DIREWOLF, 26.5, 23);
            ai._rebuildSpatialHash();
            e.update(0.25, ai);
            return e.state === EntityState.REST && e.memory.restReason === 'shelter';
        }, 0.99);
        assert.equal(flees(1), false, 'T1 sees only 3.5 tiles');
        assert.equal(flees(3), true, 'T3 sees 6.5 tiles');
    });

    test('RL era retreat: T3 civilians flee at 45% hp and heal at 42%, a T1 civilian works on until 22%', () => {
        const restAt = (era, ratio) => withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 20, 20, w), era);
            const e = citizen(ai, 22, 23, v);
            v.population = 10; // past the small-tribe protection, so only the reflex speaks
            e.hp = e.maxHp * ratio;
            ai._rebuildSpatialHash();
            e.update(0.25, ai);
            return e.state === EntityState.REST ? e.memory.restReason : null;
        }, 0.99);
        assert.equal(restAt(3, 0.44), 'flee');
        assert.equal(restAt(3, 0.3), 'heal');
        assert.equal(restAt(1, 0.32), null, 'T1 keeps working at 32%');
        assert.equal(restAt(1, 0.2), 'heal');
    });

    test('RL era misjudgement: a T1 civilian underrates a monster 35% of the time, once per monster', () => {
        const { w, ai } = flatWorld();
        const v1 = addVillage(ai, new Village('human', 20, 20, w), 1);
        const e = citizen(ai, 22, 23, v1);
        const bear = creature(ai, RaceId.BEAR, 26, 23);
        const full = ai.monsterThreatPower(bear);
        const low = withRandom(() => e._perceivedThreatPower(ai, v1, bear), 0.1);
        assert.equal(low, full * 0.5, 'misjudged: half the power');
        assert.equal(withRandom(() => e._perceivedThreatPower(ai, v1, bear), 0.9), full * 0.5, 'the first impression sticks');
        const bear2 = creature(ai, RaceId.BEAR, 27, 23);
        assert.equal(withRandom(() => e._perceivedThreatPower(ai, v1, bear2), 0.9), ai.monsterThreatPower(bear2), 'judged right');
        const v3 = addVillage(ai, new Village('human', 40, 40, w), 3);
        const g = citizen(ai, 41, 41, v3);
        assert.equal(withRandom(() => g._perceivedThreatPower(ai, v3, bear), 0.1), full, 'no misjudgement after T1');
    });

    test('RL interrupt: a heavy hit mid-work reopens the decision at once', () => {
        withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 20, 20, w), 3);
            const e = citizen(ai, 22, 23, v);
            run(ai, [e], 6);
            const before = e.rl.decisions;
            e.rl.action = MacroAction.FORAGE_SAFE;
            e.rl.evalTimer = 4;
            e.state = EntityState.GATHER;
            e.hp = e.maxHp * 0.6;
            ai._rebuildSpatialHash();
            e.update(0.25, ai);
            assert.equal(e.rl.decisions, before + 1, 'decided again without waiting for the window');
        }, lcg(5));
    });

    test('RL determinism: same seed, same (state, action) sequence', () => {
        const trace = () => withRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 20, 20, w), 2);
            addBuilding(w, v, BuildingType.HOUSE, 12, 14);
            const folk = [citizen(ai, 22, 23, v), citizen(ai, 23, 24, v, 'farmer'), citizen(ai, 21, 22, v, 'lumberjack')];
            const out = [];
            run(ai, folk, 40, () => {
                for (const e of folk) out.push(`${e.rl.lastState}:${e.rl.lastAction}`);
            });
            return out.join(',');
        }, lcg(11));
        assert.equal(trace(), trace());
    });
}
