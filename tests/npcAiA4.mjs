// NPC AI upgrade, phase A4 ("civilised NPC intelligence & improvisation") scenario tests: study
// sessions that really research, healers curing plague, a tech-gate-aware task board (stone / iron
// jobs), hungry soldiers eating, peacetime demobilisation, orc tactic variety, monster threat
// assessment (flee a dragon, raise militia against direwolves), fire avoidance + firefighting and
// plague quarantine / distancing. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity, EntityState, PLAGUE_DISTANCE } from '../js/entity.js';
import { RaceId } from '../js/race.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint } from '../js/building.js';
import { findPath } from '../js/pathfinding.js';
import { chooseOffensiveTactic, recordTacticOutcome } from '../js/warfare.js';
import { setSimRandomOverride } from '../js/simContext.js';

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
    w.getNightFactor = () => 0; // daytime: nobody goes to bed mid-scenario
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, v) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.resources.food = 300;
    return v;
}

function addBuilding(w, v, type, x, y) {
    const b = new Building(type, x, y, v.id, true);
    v.buildings.push(b);
    occupyFootprint(w, b);
    return b;
}

/** Adult citizen with no random personality / traits (they would skew the numbers). */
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

function withFixedRandom(fn) {
    setSimRandomOverride(() => 0.5);
    try {
        fn();
    } finally {
        setSimRandomOverride(null);
    }
}

export default function register(test) {
    console.log('\n=== NPC AI A4: CIVILISED INTELLIGENCE & IMPROVISATION ===');

    test('A4 study: the task board posts study at a library and a scholar session raises research (more than a plain worker)', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w));
            const lib = addBuilding(w, v, BuildingType.LIBRARY, 29, 22);
            v.refreshTaskBoard(w, ai);
            const job = v.taskBoard.find((j) => j.kind === 'study');
            assert.ok(job && job.buildingId === lib.id, 'study job at the library');

            const research = (e) => {
                v.techPoints = 0;
                e.memory.session = null;
                e._startSession(0.25, ai, v, job);
                run(ai, [e], 12);
                return v.techPoints;
            };
            const scholar = citizen(ai, 'human', 30, 26, v, 'worker', 'scholar');
            scholar.personality = 'scholar';
            const gainScholar = research(scholar);
            ai._removeEntity(scholar);
            const plain = citizen(ai, 'human', 30, 26, v, 'worker', 'builder');
            const gainPlain = research(plain);
            assert.ok(gainPlain > 1, `a plain worker's study adds research (${gainPlain.toFixed(2)})`);
            assert.ok(gainScholar > gainPlain * 2, `scholar studies faster (${gainScholar.toFixed(2)} vs ${gainPlain.toFixed(2)})`);
        });
    });

    test('A4 healer: an infected citizen gets a heal job and the healer cures the plague', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w));
            v.resources.herb = 4;
            const patient = citizen(ai, 'human', 21, 25, v);
            patient.infected = true;
            patient.hp = 60;
            patient.frozenTimer = 1e9;
            const healer = citizen(ai, 'human', 24, 28, v, 'worker', 'healer');
            v.refreshTaskBoard(w, ai);
            const job = v.taskBoard.find((j) => j.kind === 'heal' && j.targetEntityId === patient.id);
            assert.ok(job, 'heal job for the infected patient');
            assert.ok(job.priority >= 90, 'plague cases come first');
            let curedAt = -1;
            run(ai, [healer], 20, (t) => {
                if (!patient.infected) {
                    curedAt = t;
                    return false;
                }
            });
            assert.ok(curedAt >= 0, 'patient cured within 20 s');
            assert.ok(patient.hp > 60, 'and healed');
            assert.ok(v.resources.herb < 4, 'an herb was used');
        });
    });

    test('A4 economy: a village short of stone / iron for its next era posts quarry and mining jobs; dwarves mine more ore', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 25, 25, w));
        v.techLevel = 2;
        v.population = 16;
        v.resources.wood = 200;
        v.resources.stone = 0;
        v.resources.iron = 0;
        for (let y = 18; y < 32; y++) w.getTile(36, y).type = TileType.MOUNTAIN;
        w.getTile(36, 24).resource = 'iron';
        w.getTile(36, 27).resource = 'iron';
        const gate = v.getGateNeeds();
        assert.ok(gate.short.stone > 0 && gate.short.iron > 0, 'the T3 gate is short of stone and iron');
        v.refreshTaskBoard(w, ai);
        const iron = v.taskBoard.filter((j) => j.kind === 'mine_ore' && j.resourceType === 'iron');
        const stone = v.taskBoard.filter((j) => j.kind === 'quarry' && j.resourceType === 'stone');
        assert.ok(iron.length >= 1 && iron.every((j) => w.getTile(Math.floor(j.x), Math.floor(j.y)).resource === 'iron'), 'mining jobs on the iron nodes');
        assert.ok(stone.length >= 1 && stone.every((j) => w.getTile(Math.floor(j.x), Math.floor(j.y)).type === TileType.MOUNTAIN), 'quarry jobs on mountain rock');
        assert.ok(iron[0].priority >= 88 && stone[0].priority >= 88, 'gate jobs are high priority');

        // A stocked village does not chase them.
        const rich = addVillage(ai, new Village('human', 10, 40, w));
        rich.techLevel = 2;
        Object.assign(rich.resources, { wood: 300, stone: 300, iron: 40 });
        rich.refreshTaskBoard(w, ai);
        assert.ok(!rich.taskBoard.some((j) => j.kind === 'quarry' || (j.kind === 'mine_ore' && j.priority >= 88)), 'no gate jobs when stocked');

        // A miner claims the iron job and brings ore; a dwarf's gatherSpeed applies to ore too.
        const yieldOf = (race) => {
            const m = citizen(ai, race, 34.5, 24.5, v, 'worker', 'miner');
            m.target = { kind: 'resource', resourceType: 'iron', x: 36.5, y: 24.5 };
            m.state = EntityState.GATHER;
            m.x = 36.5;
            m.y = 24.5;
            m.stateTimer = 0;
            w.getTile(36, 24).resource = 'iron';
            ai._rebuildSpatialHash();
            m._stateGather(0.25, ai, v);
            const got = m.inventory.iron;
            ai._removeEntity(m);
            return got;
        };
        const human = yieldOf('human');
        const dwarf = yieldOf('dwarf');
        assert.ok(human >= 1, `human mined ${human}`);
        assert.ok(dwarf > human, `dwarf mined more ore (${dwarf} vs ${human})`);
    });

    test('A4 job claims weigh distance: of two equal jobs the nearer one is taken', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 25, 25, w));
        const e = citizen(ai, 'human', 10, 10, v);
        v.taskBoard = [
            { id: 1, kind: 'chop_wood', x: 40, y: 40, priority: 80, assigneeId: null },
            { id: 2, kind: 'chop_wood', x: 12, y: 11, priority: 80, assigneeId: null },
        ];
        assert.strictEqual(v.claimJob(e, []).id, 2);
    });

    test('A4 soldiers: a hungry soldier breaks off to eat unless in immediate combat', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w));
            const s = citizen(ai, 'human', 22.5, 22.5, v, 'soldier');
            const wolf = creature(ai, RaceId.WOLF, 29.5, 22.5);
            wolf.frozenTimer = 1e9;
            s.state = EntityState.DEFEND;
            s.target = { kind: 'entity', entityId: wolf.id, x: wolf.x, y: wolf.y };
            s.hunger = 92;
            run(ai, [s], 0.25);
            assert.strictEqual(s.state, EntityState.REST, 'went to eat');
            assert.strictEqual(s.memory.restReason, 'eat');

            // Same hunger, but the wolf is on him: he keeps fighting.
            const s2 = citizen(ai, 'human', 22.5, 30.5, v, 'soldier');
            const wolf2 = creature(ai, RaceId.WOLF, 23.3, 30.5);
            wolf2.frozenTimer = 1e9;
            s2.state = EntityState.DEFEND;
            s2.target = { kind: 'entity', entityId: wolf2.id, x: wolf2.x, y: wolf2.y };
            s2.hunger = 92;
            run(ai, [s2], 0.25);
            assert.strictEqual(s2.state, EntityState.DEFEND, 'kept fighting the adjacent wolf');
        });
    });

    test('A4 soldiers: at peace the surplus soldiers demobilise back to work; a disbanded campaign gets a ration', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w));
            for (let i = 0; i < 12; i++) citizen(ai, 'human', 20 + (i % 6) * 1.5, 30 + Math.floor(i / 6) * 1.5, v, i < 8 ? 'soldier' : 'worker');
            const soldiers = () => ai.entities.filter((e) => e.villageId === v.id && e.role === 'soldier').length;
            assert.strictEqual(soldiers(), 8);
            for (let i = 0; i < 40; i++) ai.step(0.25); // 10 s (before any settlers leave)
            const left = soldiers();
            assert.ok(left <= 5, `demobilised down to ${left}`);
            assert.ok(left >= 2, `a peacetime garrison remains (${left})`);

            // Campaign disband: members fed a field ration, tactic remembered.
            const m = ai.entities.find((e) => e.villageId === v.id && e.isAlive());
            m.campaignId = 77;
            m.hunger = 95;
            ai.campaigns.set(77, { id: 77, villageId: v.id, targetVillageId: 999, tacticId: 'human_pincer', memberIds: [m.id] });
            ai._disbandCampaign(77, 'win');
            assert.ok(m.hunger <= 50, 'ration on disband');
            assert.strictEqual(v.lastTacticId, 'human_pincer');
            assert.deepStrictEqual(v.tacticHistory, ['human_pincer']);
            assert.strictEqual(v.tacticRecord.human_pincer.win, 1);
        });
    });

    test('A4 orcs: over 8 campaigns an orc warband uses at least 3 distinct tactics', () => {
        const { w, ai } = flatWorld(80);
        const orc = addVillage(ai, new Village('orc', 15, 15, w));
        const target = addVillage(ai, new Village('human', 60, 60, w));
        orc.population = 40;
        target.population = 20;
        target.isCapital = true;
        const used = [];
        for (let i = 0; i < 8; i++) {
            const tac = chooseOffensiveTactic(orc, target, ai, orc.lastTacticId);
            used.push(tac.id);
            recordTacticOutcome(orc, tac.id, i % 3 === 0 ? 'win' : 'loss');
        }
        assert.ok(new Set(used).size >= 3, `tactics used: ${used.join(', ')}`);
    });

    test('A4 monsters: civilians flee a dragon to shelter (no militia), while direwolves in town raise a militia that fights them', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld(60);
            const v = addVillage(ai, new Village('human', 20, 20, w));
            addBuilding(w, v, BuildingType.HOUSE, 12, 14);
            addBuilding(w, v, BuildingType.HOUSE, 12, 25);
            const folk = [];
            for (let i = 0; i < 6; i++) folk.push(citizen(ai, 'human', 22 + i * 0.8, 23.5, v));
            const dragon = creature(ai, RaceId.DRAGON, 25.5, 26.5);
            dragon.frozenTimer = 1e9;
            ai._rebuildSpatialHash();
            ai._updateWarfareCampaigns(1);
            assert.strictEqual(v.activeDefense, 'dispersed_evacuation', 'a dragon is beyond the village: evacuate');
            assert.ok(!folk.some((e) => e.isMilitia), 'nobody drafted against a dragon');
            run(ai, folk, 4);
            assert.ok(!folk.some((e) => e.state === EntityState.DEFEND && e.target?.entityId === dragon.id), 'nobody charges the dragon');
            const fled = folk.filter((e) => e.memory.restReason === 'shelter' || e.sheltered);
            assert.ok(fled.length >= 5, `civilians took shelter (${fled.length}/6)`);
            const meanD = folk.reduce((s, e) => s + Math.hypot(e.x - dragon.x, e.y - dragon.y), 0) / folk.length;
            assert.ok(meanD > 6, `moved away from the dragon (mean ${meanD.toFixed(1)} tiles)`);

            // Direwolves (hunt humans) in a second village of 10 workers + 1 soldier.
            const v2 = addVillage(ai, new Village('human', 45, 45, w));
            const people = [citizen(ai, 'human', 45, 48, v2, 'soldier')];
            for (let i = 0; i < 10; i++) people.push(citizen(ai, 'human', 42 + (i % 5), 49 + Math.floor(i / 5), v2));
            const wolves = [creature(ai, RaceId.DIREWOLF, 49.5, 43.5), creature(ai, RaceId.DIREWOLF, 50.5, 44.5)];
            const deer = creature(ai, RaceId.DEER, 47.5, 41.5);
            for (const x of [...wolves, deer]) x.frozenTimer = 1e9;
            ai._rebuildSpatialHash();
            ai._updateWarfareCampaigns(1);
            assert.strictEqual(v2.activeDefense, 'militia_levy');
            const militia = people.filter((e) => e.isMilitia);
            assert.ok(militia.length >= 3 && militia.length <= 6, `militia sized to the threat (${militia.length})`);
            assert.ok(wolves.every((x) => v2.monsterEngageIds?.has(x.id)), 'village engages the direwolves');
            assert.ok(!v2.monsterThreatIds.has(deer.id), 'a passing deer is not a threat');
            run(ai, people, 3);
            const fighting = militia.filter((e) => e.state === EntityState.DEFEND && wolves.some((x) => x.id === e.target?.entityId));
            assert.ok(fighting.length >= 3, `militia fights the direwolves (${fighting.length})`);
        });
    });

    test('A4 fire: paths route around burning tiles, citizens step off flames, firefighters put a town fire out', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld();
            // A wall of fire with a gap at y=30.
            for (let y = 10; y < 30; y++) w.igniteTile(w.getTile(20, y), 500);
            const path = findPath(w, 15.5, 20.5, 25.5, 20.5, false, 600);
            assert.ok(path.length > 0, 'a path exists');
            assert.ok(!path.some((p) => w.getTile(Math.floor(p.x), Math.floor(p.y)).isBurning), 'path avoids every burning tile');

            const v = addVillage(ai, new Village('human', 35, 35, w));
            const stander = citizen(ai, 'human', 20.5, 15.5, v);
            run(ai, [stander], 1);
            assert.ok(!w.getTile(Math.floor(stander.x), Math.floor(stander.y)).isBurning, 'stepped off the burning tile');
            for (let y = 10; y < 30; y++) w.extinguishTile(w.getTile(20, y));

            const house = addBuilding(w, v, BuildingType.HOUSE, 30, 35);
            const fire = [w.getTile(30, 34), w.getTile(31, 34), w.getTile(29, 35), w.getTile(29, 36)];
            for (const t of fire) w.igniteTile(t, 500);
            v.refreshTaskBoard(w, ai);
            const jobs = v.taskBoard.filter((j) => j.kind === 'firefight');
            assert.ok(jobs.length >= 3 && jobs[0].priority >= 90, 'firefighting jobs posted first');
            const crew = [citizen(ai, 'human', 36, 38, v), citizen(ai, 'human', 37, 37, v)];
            let outAt = -1;
            run(ai, crew, 25, (t) => {
                if (Math.floor(t * 4) % 4 === 0) v.refreshTaskBoard(w, ai);
                if (fire.every((f) => !f.isBurning)) {
                    outAt = t;
                    return false;
                }
            });
            assert.ok(outAt >= 0, 'the fire was put out within 25 s');
            assert.ok(!house.ruined, 'house saved');
        });
    });

    test('A4 plague: the infected self-quarantine on the outskirts and the healthy keep their distance', () => {
        withFixedRandom(() => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('human', 25, 25, w));
            const sick = citizen(ai, 'human', 26.5, 27.5, v);
            sick.infected = true;
            sick.hp = sick.maxHp;
            run(ai, [sick], 10);
            assert.strictEqual(sick.state, EntityState.REST);
            assert.strictEqual(sick.memory.restReason, 'quarantine');
            const d = Math.hypot(sick.x - 25.5, sick.y - 25.5);
            assert.ok(d >= 4, `isolated away from the centre (${d.toFixed(1)} tiles)`);

            // Distancing: a healthy neighbour standing next to an infected one moves off.
            const a = citizen(ai, 'human', 15.5, 40.5, v);
            const b = citizen(ai, 'human', 16.3, 40.5, v);
            b.infected = true;
            b.frozenTimer = 1e9;
            ai._infectedCivCount = 1;
            run(ai, [a], 2);
            assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= PLAGUE_DISTANCE - 0.4, 'healthy citizen keeps its distance');
        });
    });
}
