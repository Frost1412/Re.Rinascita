// NPC AI upgrade, phase A1 ("survival bugs") regression tests: eat/rest arrival at multi-tile
// footprints, critical hunger waking sleepers, home validation across villages, map-clamped rest /
// walk targets, straight-line walkers routing around footprints + the no-progress safeguard, adult
// founders and child-safe role assignment. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { EntityState, CRITICAL_HUNGER } from '../js/entity.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint, getFootprint } from '../js/building.js';
import { setSimRandomOverride } from '../js/simContext.js';

function flatWorld(size = 40) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.zoneOwner = null;
        }
    }
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, v) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    return v;
}

function addHouse(w, v, x, y) {
    const b = new Building(BuildingType.HOUSE, x, y, v.id, true);
    v.buildings.push(b);
    occupyFootprint(w, b);
    return b;
}

/** Runs only the entity's own update (no village bookkeeping), `secs` seconds in 0.25 s steps. */
function runEntity(e, ai, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each) each();
        ai._rebuildSpatialHash?.();
        e.update(0.25, ai);
        if (!e.isAlive()) break;
    }
}

export default function register(test) {
    console.log('\n=== NPC AI A1: SURVIVAL BUGS ===');

    test('A1 eat: a homeless citizen with food in stock eats at the Town Hall from every side (multi-tile footprint)', () => {
        setSimRandomOverride(() => 0.5);
        try {
            const { w, ai } = flatWorld(40);
            const v = addVillage(ai, new Village('human', 20, 20, w));
            const hall = v.getTownHall();
            const f = getFootprint(hall);
            v.resources.food = 50;
            // Stand around the hall: on each edge and corner, so every rest angle / approach side is tried.
            const spots = [];
            for (let k = 0; k < 12; k++) {
                const a = (k / 12) * Math.PI * 2;
                spots.push({ x: hall.x + f.w / 2 + Math.cos(a) * (f.w / 2 + 0.6), y: hall.y + f.h / 2 + Math.sin(a) * (f.h / 2 + 0.6) });
            }
            for (const s of spots) {
                const e = ai.spawnEntity('human', s.x, s.y, v.id);
                assert.ok(e, 'spawned');
                e.homeBuildingId = null;
                e.hunger = 96;
                e.state = EntityState.REST;
                e.memory.restReason = 'eat';
                runEntity(e, ai, 6, () => { e.homeBuildingId = null; });
                assert.ok(e.isAlive(), 'still alive');
                assert.ok(e.hunger < 60, `ate within 6 s from (${s.x.toFixed(1)},${s.y.toFixed(1)}): hunger ${e.hunger.toFixed(0)}`);
            }
        } finally {
            setSimRandomOverride(null);
        }
    });

    test('A1 eat: a citizen whose home belongs to another village still eats (no foreign-home deadlock)', () => {
        const { w, ai } = flatWorld(60);
        const a = addVillage(ai, new Village('human', 15, 15, w));
        const b = addVillage(ai, new Village('human', 45, 45, w));
        const foreign = addHouse(w, b, 48, 40);
        a.resources.food = 30;
        const e = ai.spawnEntity('human', 17.5, 13.2, a.id);
        e.homeBuildingId = foreign.id;
        e.hunger = 95;
        e.state = EntityState.REST;
        e.memory.restReason = 'eat';
        runEntity(e, ai, 8);
        assert.ok(e.isAlive() && e.hunger < 60, `ate: hunger ${e.hunger.toFixed(0)}`);
        assert.ok(Math.hypot(e.x - 20, e.y - 20) > 0, 'sanity');
    });

    test('A1 eat: critical hunger wakes a sleeper to eat; mild hunger does not downgrade sleep', () => {
        const { w, ai } = flatWorld(30);
        const v = addVillage(ai, new Village('human', 15, 15, w));
        v.resources.food = 20;
        const e = ai.spawnEntity('human', 12.5, 15.5, v.id);
        e.state = EntityState.REST;
        e.memory.restReason = 'sleep';
        e.hunger = 75;
        e._enterRest('eat');
        assert.strictEqual(e.memory.restReason, 'sleep', 'hunger 75 keeps sleeping');
        e.hunger = CRITICAL_HUNGER + 1;
        e._enterRest('eat');
        assert.strictEqual(e.memory.restReason, 'eat', 'critical hunger switches sleep -> eat');
    });

    test('A1 homes: inherited spouse/parent homes from another village are rejected and reassigned', () => {
        const { w, ai } = flatWorld(60);
        const a = addVillage(ai, new Village('human', 15, 15, w));
        const b = addVillage(ai, new Village('human', 45, 45, w));
        const homeA = addHouse(w, a, 18, 12);
        const homeB = addHouse(w, b, 48, 40);
        const m = ai.spawnEntity('human', 14.5, 17.5, a.id);
        const spouse = ai.spawnEntity('human', 15.5, 17.5, a.id);
        const kid = ai.spawnEntity('human', 16.5, 17.5, a.id);
        m.spouseId = spouse.id;
        spouse.spouseId = m.id;
        kid.parentIds = [spouse.id, m.id];
        // Couple carried a home id over from village B (e.g. after migrating / colonising).
        m.homeBuildingId = homeB.id;
        spouse.homeBuildingId = homeB.id;
        kid.homeBuildingId = null;
        ai.step(0.05);
        for (const e of [m, spouse, kid]) {
            assert.strictEqual(e.homeBuildingId, homeA.id, `entity ${e.id} lives in its own village's house`);
        }
        // Dead (removed) home id with no house left at all: cleared, not kept.
        const c = addVillage(ai, new Village('human', 30, 50, w));
        c.buildings.length = 0; // no hall, no houses
        const loner = ai.spawnEntity('human', 30.5, 51.5, c.id);
        loner.homeBuildingId = 987654;
        for (let i = 0; i < 25; i++) ai.step(0.05);
        assert.strictEqual(loner.homeBuildingId, null, 'stale home id is dropped when the village has no homes');
    });

    test('A1 homes: joining / founding / colonising a village resets home and workplace', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, new Village('human', 20, 20, w));
        const stray = ai.spawnEntity('human', 24.5, 22.5, null);
        stray.homeBuildingId = 4242;
        stray.workBuildingId = 4343;
        ai._tryFoundVillages();
        assert.strictEqual(stray.villageId, v.id);
        assert.strictEqual(stray.homeBuildingId, null);
        assert.strictEqual(stray.workBuildingId, null);
    });

    test('A1 clamp: rest spots and hand-picked walk targets stay on the map', () => {
        const { w, ai } = flatWorld(30);
        const v = addVillage(ai, new Village('human', 1, 1, w));
        const e = ai.spawnEntity('human', 3.5, 3.5, v.id);
        for (let k = 0; k < 16; k++) {
            const ang = (k / 16) * Math.PI * 2;
            const g1 = e._restGoal(ai, v, null, ang);
            const g2 = e._restGoal(ai, v, v.getTownHall(), ang);
            for (const g of [g1, g2]) {
                assert.ok(g.x >= 0.5 && g.x <= w.width - 0.5 && g.y >= 0.5 && g.y <= w.height - 0.5, `rest goal on map at angle ${k}: (${g.x},${g.y})`);
            }
        }
        assert.ok(e._walkTo(ai, -6, -4));
        const p = e.path[0];
        assert.ok(p.x >= 0.5 && p.y >= 0.5, `walk target clamped: (${p.x},${p.y})`);
        e.path = [];
        e._moveToward(0.25, ai, -10, 3.5);
        assert.ok(!e.pathGoal || (e.pathGoal.x >= 0.5 && e.pathGoal.y >= 0.5), 'route goal clamped');
    });

    test('A1 walk: a straight-line walker blocked by a footprint routes around it instead of freezing', () => {
        const { w, ai } = flatWorld(40);
        // A wide 3x3 farm sits between the walker and its stroll target; no village (no re-decisions).
        const farm = new Building(BuildingType.FARM, 18, 18, null, true);
        occupyFootprint(w, farm);
        const e = ai.spawnEntity('human', 19.5, 15.5, null);
        e.hunger = 0;
        e.state = EntityState.IDLE;
        e.stateTimer = 999;
        assert.ok(e._walkTo(ai, 19.5, 23.5));
        let reached = false;
        runEntity(e, ai, 12, () => {
            if (Math.hypot(e.x - 19.5, e.y - 23.5) < 0.6) reached = true;
        });
        assert.ok(reached, `reached the far side: now at (${e.x.toFixed(2)},${e.y.toFixed(2)})`);
    });

    test('A1 walk: an unreachable straight-line target is dropped and an idle citizen re-decides', () => {
        const { w, ai } = flatWorld(40);
        // Target on an islet ringed by deep water.
        for (let y = 5; y <= 15; y++) for (let x = 25; x <= 35; x++) w.getTile(x, y).type = TileType.DEEP_WATER;
        w.getTile(30, 10).type = TileType.GRASS;
        const e = ai.spawnEntity('human', 20.5, 10.5, null);
        e.state = EntityState.IDLE;
        e.stateTimer = 999;
        e.path = [{ x: 30.5, y: 10.5 }];
        runEntity(e, ai, 8);
        // Without the fix the walker freezes at the shore holding its waypoint until stateTimer (999 s) runs out.
        assert.ok(e.stateTimer < 900, `re-decided instead of freezing (stateTimer ${e.stateTimer.toFixed(1)})`);
    });

    test('A1 walk: no-progress safeguard re-plans a citizen that keeps trying to move without moving', () => {
        const { w, ai } = flatWorld(30);
        const e = ai.spawnEntity('human', 10.5, 10.5, null);
        e.state = EntityState.IDLE;
        e.stateTimer = 999;
        e.path = [{ x: 20.5, y: 10.5 }];
        e.pathGoal = { x: 20.5, y: 10.5 };
        let replanned = false;
        for (let i = 0; i < 16 && !replanned; i++) {
            e._triedMove = true;
            e._trackProgress(0.25);
            if (e.path.length === 0 && e.stateTimer === 0) replanned = true;
        }
        assert.ok(replanned, 'route dropped and idle citizen forced to re-decide within ~3 s');
        // Real movement resets the counter.
        e.x += 1;
        e._triedMove = true;
        e._trackProgress(0.25);
        assert.strictEqual(e.memory.noProgress, 0);
    });

    test('A1 ages: founders and other spawned citizens start as adults; births start as children', () => {
        const w = new World(120, 120, 16);
        w.generate('continents', 11);
        const ai = new AISystem(w, null);
        ai.seedStarterWorld();
        const civ = ai.entities.filter((e) => e.raceDef.isCivilized);
        assert.ok(civ.length >= 12, `founders spawned (${civ.length})`);
        for (const e of civ) {
            assert.ok(!e.isChild(), `founder ${e.id} (${e.race}) is an adult`);
            assert.ok(!e.isElder(), `founder ${e.id} is not an elder`);
        }
        assert.ok(new Set(civ.map((e) => e.age.toFixed(3))).size > civ.length / 2, 'ages are randomised');
    });

    test('A1 roles: children are never drafted, appointed scout, elected leader or heir', () => {
        const { w, ai } = flatWorld(50);
        const v = addVillage(ai, new Village('human', 25, 25, w));
        const other = addVillage(ai, new Village('orc', 5, 5, w));
        v.setRelation(other.id, 'war');
        other.setRelation(v.id, 'war');
        const kids = [];
        for (let i = 0; i < 8; i++) {
            const k = ai.spawnEntity('human', 22.5 + (i % 4), 23.5 + Math.floor(i / 4) * 4, v.id);
            k.age = 0;
            kids.push(k);
        }
        // Pre-existing child in adult roles (e.g. an old save) gets demoted.
        kids[0].role = 'soldier';
        kids[1].role = 'scout';
        kids[2].role = 'leader';
        v.leaderId = kids[2].id;
        for (let i = 0; i < 40; i++) ai.step(0.05);
        for (const k of kids) {
            if (!k.isAlive()) continue;
            assert.ok(!['soldier', 'scout', 'leader'].includes(k.role), `child ${k.id} holds role ${k.role}`);
        }
        assert.ok(v.leaderId === null || !ai.getEntity(v.leaderId)?.isChild(), 'no child leader');
        // An adult arrives: becomes the ruler, children still never take adult roles.
        const adult = ai.spawnEntity('human', 26.5, 27.5, v.id);
        assert.ok(!adult.isChild());
        for (let i = 0; i < 40; i++) ai.step(0.05);
        assert.strictEqual(v.leaderId, adult.id, 'the only adult is elected');
        for (const k of kids) if (k.isAlive()) assert.ok(!['soldier', 'scout', 'leader'].includes(k.role), `child ${k.id} holds role ${k.role}`);
        // Direct election with only children yields no ruler.
        const lone = new Village('elf', 40, 40, w);
        assert.strictEqual(lone.electNewLeader(kids.filter((k) => k.isAlive()), w, false), null);
        assert.strictEqual(lone.leaderId, null);
    });
}
