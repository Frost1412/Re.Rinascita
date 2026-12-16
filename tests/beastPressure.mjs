// Era beast pressure (js/beastPressure.js): at dusk, direwolf packs prowl T1 (every night) and T2
// (some nights) villages and hunt the citizens outside; none from T3 on. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { RaceId } from '../js/race.js';
import { Village } from '../js/village.js';
import { SaveManager } from '../js/saveManager.js';
import {
    BEAST_PRESSURE_BY_ERA, DAY_TICKS, DUSK_TICK, PROWL_TICKS, PROWL_LEAVE_TICKS, PROWL_MIN_POP, PROWL_SPAWN_MIN,
    PROWL_SPAWN_SPAN, PROWL_ALARM_DIST, prowlPackSize, sendProwlPack, updateBeastPressure,
} from '../js/beastPressure.js';
import { setSimRandomOverride } from '../js/simContext.js';

function flatWorld(size = 60) {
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
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, w, race, era, pop) {
    const v = new Village(race, 30, 30, w);
    v.techLevel = era;
    v.population = pop;
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    return v;
}

function citizen(ai, race, x, y, v) {
    const e = new Entity(race, x, y, v.id);
    e.age = e.maxAge * 0.3;
    ai._registerEntity(e);
    return e;
}

const prowlers = (ai) => ai.entities.filter((e) => e.prowlVillageId != null);
const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

/** Runs updateBeastPressure from `from` to `to` (inclusive), setting the world clock each tick. */
function runClock(ai, w, from, to) {
    for (let t = from; t <= to; t++) {
        w.tickCount = t;
        updateBeastPressure(ai);
    }
}

export default function register(test) {
    test('Beast pressure: pack size grows with population at T1, smaller at T2, none at T3+ or below the minimum', () => {
        assert.equal(prowlPackSize(1, PROWL_MIN_POP - 1), 0);
        assert.equal(prowlPackSize(1, PROWL_MIN_POP), BEAST_PRESSURE_BY_ERA[1].base);
        assert.ok(prowlPackSize(1, 40) > prowlPackSize(1, 10));
        assert.ok(prowlPackSize(1, 1000) <= BEAST_PRESSURE_BY_ERA[1].max);
        assert.ok(prowlPackSize(2, 40) < prowlPackSize(1, 40));
        for (const era of [3, 4, 5, 6]) assert.equal(prowlPackSize(era, 50), 0);
        assert.ok(BEAST_PRESSURE_BY_ERA[1].chance > BEAST_PRESSURE_BY_ERA[2].chance);
    });

    test('Beast pressure: a T1 village gets a pack at dusk in the prowl band; it leaves at dawn and is gone after the leave window', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w, 'human', 1, 20);
        runClock(ai, w, 1, DUSK_TICK - 1);
        assert.equal(prowlers(ai).length, 0, 'nothing before dusk');
        runClock(ai, w, DUSK_TICK, DUSK_TICK);
        const pack = prowlers(ai);
        assert.equal(pack.length, prowlPackSize(1, 20));
        for (const e of pack) {
            assert.equal(e.race, BEAST_PRESSURE_BY_ERA[1].race);
            assert.equal(e.prowlVillageId, v.id);
            const d = Math.hypot(e.x - (v.centerX + 0.5), e.y - (v.centerY + 0.5));
            assert.ok(d >= PROWL_SPAWN_MIN - 2 && d <= PROWL_SPAWN_MIN + PROWL_SPAWN_SPAN + 2, `spawned ${d.toFixed(1)} tiles out`);
            assert.ok(e.breedCooldown > 1000, 'a raiding pack does not breed');
        }
        runClock(ai, w, DUSK_TICK + 1, DUSK_TICK + PROWL_TICKS + 20);
        assert.equal(prowlers(ai).length, 0, 'dawn: no wolf prowls any more');
        assert.ok(pack.every((e) => !ai.entities.includes(e) || e.prowlLeaving), 'the pack is leaving');
        // Leave window over (the next dusk is later than this): the pack is removed.
        runClock(ai, w, DUSK_TICK + PROWL_TICKS + 21, DUSK_TICK + PROWL_TICKS + PROWL_LEAVE_TICKS + 20);
        assert.ok(pack.every((e) => !ai.entities.includes(e)), 'leaving wolves removed');
    });

    test('Beast pressure: T3+ villages and tiny villages draw no pack; T2 only some nights', () => {
        const { w, ai } = flatWorld();
        addVillage(ai, w, 'human', 3, 40);
        runClock(ai, w, 1, DAY_TICKS * 3);
        assert.equal(ai.entities.length, 0, 'T3: no wolves');
        const tiny = flatWorld();
        addVillage(tiny.ai, tiny.w, 'human', 1, PROWL_MIN_POP - 1);
        runClock(tiny.ai, tiny.w, 1, DAY_TICKS);
        assert.equal(tiny.ai.entities.length, 0, 'tiny T1 village spared');
        // T2: a roll at or above the chance skips the night, below it sends the pack.
        const t2 = flatWorld();
        addVillage(t2.ai, t2.w, 'human', 2, 30);
        try {
            setSimRandomOverride(() => 0.99);
            runClock(t2.ai, t2.w, DUSK_TICK, DUSK_TICK);
            assert.equal(prowlers(t2.ai).length, 0);
        } finally {
            setSimRandomOverride(null);
        }
        t2.w.tickCount = DUSK_TICK + DAY_TICKS;
        try {
            let n = 0;
            setSimRandomOverride(() => (n++ === 0 ? 0.01 : 0.5));
            updateBeastPressure(t2.ai);
        } finally {
            setSimRandomOverride(null);
        }
        assert.equal(prowlers(t2.ai).length, prowlPackSize(2, 30));
    });

    test('Beast pressure: a prowler hunts its village\'s citizens of any race inside the territory; they fight back; others are unaffected', () => {
        const { w, ai } = flatWorld();
        const dv = addVillage(ai, w, 'dwarf', 1, 10);
        const ov = addVillage(ai, w, 'dwarf', 1, 10);
        const dwarf = citizen(ai, 'dwarf', 31, 31, dv);
        const other = citizen(ai, 'dwarf', 33, 31, ov);
        const [wolf] = sendProwlPack(ai, dv, 1, 0, RaceId.DIREWOLF);
        assert.ok(wolf);
        assert.equal(ai._isHostilePair(wolf, dwarf), true, 'prowler → its village (dwarves are not direwolf prey)');
        assert.equal(ai._isHostilePair(dwarf, wolf), true, 'citizen fights back');
        assert.equal(ai._isHostilePair(wolf, other), false, 'another village is not its quarry');
        // Inside a territory: a plain predator leaves people alone, a prowler does not.
        w.getTile(31, 31).zoneOwner = dv.id;
        wolf.x = 34;
        wolf.y = 31;
        assert.equal(wolf._canPursue(ai, dwarf, 3), true);
        wolf.prowlVillageId = null;
        const human = citizen(ai, 'human', 31, 31, dv);
        assert.equal(wolf._canPursue(ai, human, 3), false, 'plain direwolf keeps out of the territory');
    });

    test('Beast pressure: the village only raises the monster alarm once a prowler reaches its core', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w, 'dwarf', 1, 10);
        const [wolf] = sendProwlPack(ai, v, 1, 0, RaceId.DIREWOLF);
        wolf.x = v.centerX + 0.5 + PROWL_ALARM_DIST + 3;
        wolf.y = v.centerY + 0.5;
        ai._rebuildSpatialHash();
        assert.equal(ai._monstersThreatening(v, 14).length, 0, 'stalking the outskirts unnoticed');
        wolf.x = v.centerX + 0.5 + PROWL_ALARM_DIST - 2;
        ai._rebuildSpatialHash();
        assert.deepEqual(ai._monstersThreatening(v, 14).map((m) => m.id), [wolf.id]);
    });

    test('Beast pressure: save/load keeps a prowling pack on its village', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w, 'human', 1, 20);
        citizen(ai, 'human', 31, 31, v);
        w.tickCount = DUSK_TICK;
        updateBeastPressure(ai);
        const n = prowlers(ai).length;
        assert.ok(n > 0);
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const re = flatWorld();
        SaveManager.deserialize(engine(re.w, re.ai), save);
        const back = prowlers(re.ai);
        assert.equal(back.length, n);
        const rv = re.ai.villages[0];
        for (const e of back) {
            assert.equal(e.prowlVillageId, rv.id);
            assert.equal(e.prowlUntil, DUSK_TICK + PROWL_TICKS);
            assert.equal(e.prowlLeaving, false);
        }
    });
}
