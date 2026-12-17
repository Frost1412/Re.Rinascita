// NPC AI upgrade, phase A5 ("race identity") scenario tests: doctrine from aggression, personality
// fields that now do something (build speed, coups, patrol / rare-ore preferences), homeland terrain,
// elven forest keeping, dwarven mines and smithing, human peace-buying / alliances / walls, orc raid
// parties, colonies keeping their culture, and the refugee exodus / diaspora that keeps a people
// alive. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem, ALLIANCE_DETERRENCE, RAID_COOLDOWN_TICKS } from '../js/simulationAI.js';
import { Entity, SMITH_SECONDS_PER_BAR } from '../js/entity.js';
import { RACE_CULTURE, RaceId, homelandScore, pickDoctrine } from '../js/race.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint } from '../js/building.js';
import { chooseDefensiveDoctrine, DEFENSIVE_DOCTRINES, RAID_MIN_PARTY } from '../js/warfare.js';
import { setSimRandomOverride } from '../js/simContext.js';

function flatWorld(size = 50, type = TileType.GRASS) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = type;
            t.resource = null;
            t.zoneOwner = null;
        }
    }
    w.tickCount = 0;
    w.getNightFactor = () => 0;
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

function run(ai, list, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each && each(t) === false) return;
        ai._rebuildSpatialHash();
        for (const e of list) if (e.isAlive()) e.update(0.25, ai);
    }
}

function withRandom(fn, value = 0.5) {
    setSimRandomOverride(typeof value === 'function' ? value : () => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

/** Deterministic spread of values in [0, 1) (site searches need more than one sample point). */
function lcg(seed = 7) {
    let x = seed;
    return () => {
        x = (x * 1103515245 + 12345) % 2147483648;
        return x / 2147483648;
    };
}

function atWar(a, b) {
    a.setRelation(b.id, 'war');
    b.setRelation(a.id, 'war');
}

export default function register(test) {
    console.log('\n=== NPC AI A5: RACE IDENTITY ===');

    test('A5 doctrine follows aggression: orcs hegemons, elves diplomats, humans never hegemons', () => {
        assert.equal(pickDoctrine(RaceId.ORC), 'blood_hegemon');
        assert.equal(pickDoctrine(RaceId.ELF), 'diplomatic');
        const seen = { human: new Set(), dwarf: new Set() };
        for (let i = 0; i < 20; i++) {
            const r = i / 20;
            withRandom(() => {
                seen.human.add(pickDoctrine(RaceId.HUMAN));
                seen.dwarf.add(pickDoctrine(RaceId.DWARF));
            }, r);
        }
        assert.ok(!seen.human.has('blood_hegemon'), 'trade-first humans never found a hegemony');
        assert.ok(seen.human.has('expansionist') && seen.human.has('diplomatic'));
        assert.ok(seen.dwarf.has('blood_hegemon') && seen.dwarf.has('diplomatic'), 'dwarves span the range');
    });

    test('A5 personality: build speed (diligent / lazy / wise), guardian patrols, greedy digs rare ore', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 25, 25, w));
        const e = citizen(ai, 'human', 20, 20, v);
        const plain = e._buildMult(v);
        e.personality = 'diligent';
        const diligent = e._buildMult(v);
        e.personality = 'lazy';
        const lazy = e._buildMult(v);
        e.personality = null;
        e.traits = ['wise'];
        const wise = e._buildMult(v);
        assert.ok(diligent > plain && lazy < plain, `diligent ${diligent} > plain ${plain} > lazy ${lazy}`);
        assert.ok(wise > plain, 'the wise trait speeds work');

        // Of two equal jobs the nearer wins, unless the personality favours the farther one.
        const g = citizen(ai, 'dwarf', 10, 10, v, 'soldier', 'builder');
        v.taskBoard = [
            { id: 1, kind: 'build', x: 11, y: 10, priority: 70, assigneeId: null },
            { id: 2, kind: 'patrol', x: 18, y: 10, priority: 70, assigneeId: null },
        ];
        assert.equal(v.claimJob(g, []).id, 1);
        v.taskBoard.forEach((j) => { j.assigneeId = null; });
        g.personality = 'guardian';
        assert.equal(v.claimJob(g, []).id, 2, 'a guardian takes the patrol');

        const m = citizen(ai, 'human', 10, 10, v, 'worker', 'miner');
        v.taskBoard = [
            { id: 3, kind: 'mine_ore', resourceType: 'iron', x: 11, y: 10, priority: 70, assigneeId: null },
            { id: 4, kind: 'mine_ore', resourceType: 'gold', x: 18, y: 10, priority: 70, assigneeId: null },
        ];
        assert.equal(v.claimJob(m, []).id, 3);
        v.taskBoard.forEach((j) => { j.assigneeId = null; });
        m.personality = 'greedy';
        assert.equal(v.claimJob(m, []).id, 4, 'a greedy miner goes for gold');
    });

    test('A5 race job bias: dwarves prefer the mine, elves the sapling over the axe', () => {
        const { w, ai } = flatWorld();
        const board = () => [
            { id: 1, kind: 'build', x: 11, y: 10, priority: 70, assigneeId: null },
            { id: 2, kind: 'mine_ore', resourceType: 'iron', x: 14, y: 10, priority: 70, assigneeId: null },
            { id: 3, kind: 'chop_wood', x: 11, y: 11, priority: 70, assigneeId: null },
            { id: 4, kind: 'replant_tree', x: 14, y: 11, priority: 70, assigneeId: null },
        ];
        const dv = addVillage(ai, new Village('dwarf', 25, 25, w));
        const d = citizen(ai, 'dwarf', 10, 10, dv);
        dv.taskBoard = board();
        assert.equal(dv.claimJob(d, []).kind, 'mine_ore');
        const ev = addVillage(ai, new Village('elf', 40, 40, w));
        const e = citizen(ai, 'elf', 10, 10, ev);
        ev.taskBoard = board().filter((j) => j.kind !== 'mine_ore' && j.kind !== 'build');
        assert.equal(ev.claimJob(e, []).kind, 'replant_tree');
    });

    test('A5 defence: a hopeless town with no allies disperses to the shelters; humans call allies first', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('elf', 25, 25, w));
        const attackers = Array.from({ length: 8 }, () => ({}));
        const doc = withRandom(() => chooseDefensiveDoctrine(v, attackers, [{}], ai));
        assert.equal(doc.id, 'dispersed_evacuation');
        assert.ok(DEFENSIVE_DOCTRINES.dispersed_evacuation.maxPerShelter > 0);
        // A human town with a trade partner (coalition) calls for relief instead.
        const h = addVillage(ai, new Village('human', 10, 10, w));
        const friend = addVillage(ai, new Village('dwarf', 40, 10, w));
        friend.population = 20;
        h.adjustTrust(friend.kingdomId, 40);
        assert.ok(ai._isCoalitionPartner(h, friend), 'a trader\'s trade pact is a coalition');
        const hd = withRandom(() => chooseDefensiveDoctrine(h, attackers, [{}, {}, {}], ai), 0.2);
        assert.equal(hd.id, 'allied_reinforcement');
    });

    test('A5 homeland terrain: dwarves seek mountains, elves the woods, humans open grass with trees', () => {
        const { w } = flatWorld(40);
        const block = (x0, y0, type) => {
            for (let y = y0; y < y0 + 12; y++) for (let x = x0; x < x0 + 12; x++) w.getTile(x, y).type = type;
        };
        block(0, 0, TileType.MOUNTAIN);
        block(20, 0, TileType.FOREST);
        for (let y = 2; y < 6; y++) for (let x = 24; x < 28; x++) w.getTile(x, y).type = TileType.GRASS; // a glade
        for (let y = 20; y < 32; y++) w.getTile(30, y).type = TileType.FOREST; // grass with a tree line
        for (let y = 20; y < 32; y++) w.getTile(31, y).type = TileType.FOREST;
        const mountain = { x: 6, y: 6 };
        const glade = { x: 26, y: 4 };
        const meadow = { x: 28, y: 26 };
        const best = (race) => [mountain, glade, meadow]
            .map((p) => ({ p, s: homelandScore(race, w, p.x, p.y) }))
            .sort((a, b) => b.s - a.s)[0].p;
        assert.equal(best(RaceId.DWARF), mountain);
        assert.equal(best(RaceId.ELF), glade);
        assert.equal(best(RaceId.HUMAN), meadow);
    });

    test('A5 elves: build in glades, never clear forest for roads, and owe a tree for every one felled', () => {
        const { w, ai } = flatWorld(50, TileType.FOREST);
        for (let y = 18; y < 24; y++) for (let x = 30; x < 36; x++) w.getTile(x, y).type = TileType.GRASS;
        const v = addVillage(ai, new Village('elf', 25, 25, w));
        const wooded = v._scoreUrbanTile(w, 20, 26, BuildingType.LIBRARY, 'civic');
        const glade = v._scoreUrbanTile(w, 31, 19, BuildingType.LIBRARY, 'civic');
        assert.ok(glade > wooded + 10, `glade ${glade.toFixed(1)} beats wooded ${wooded.toFixed(1)}`);

        // Roads wind through the wood: planned road tiles stay forest for a keeper.
        const forestBefore = [...v.tiles].filter((k) => { const [x, y] = k.split(',').map(Number); return w.getTile(x, y).type === TileType.FOREST; }).length;
        v._maintainUrbanRoadsAndClearing(w);
        const forestAfter = [...v.tiles].filter((k) => { const [x, y] = k.split(',').map(Number); return w.getTile(x, y).type === TileType.FOREST; }).length;
        assert.equal(forestAfter, forestBefore, 'no forest cleared for roads');

        // A house on wooded land records a tree debt, which the task board turns into replanting.
        v.population = 12;
        v.maxPop = 12;
        Object.assign(v.resources, { wood: 200, stone: 200 });
        withRandom(() => v.tryPlanBuilding(w), 0.3);
        assert.ok(v.treeDebt > 0, `tree debt ${v.treeDebt}`);
        v.refreshTaskBoard(w, ai);
        assert.ok(v.taskBoard.some((j) => j.kind === 'replant_tree'), 'replant jobs to pay the debt');
        assert.ok(!v.taskBoard.some((j) => j.kind === 'chop_wood' && (w.getTile(Math.floor(j.x), Math.floor(j.y)).resourceAmount ?? 0) < 2), 'never fells a spent tree');
    });

    test('A5 dwarves: mines from the first age dig the ore veins beside them', () => {
        const { w, ai } = flatWorld();
        const d = addVillage(ai, new Village('dwarf', 25, 25, w));
        const h = addVillage(ai, new Village('human', 10, 40, w));
        assert.ok(d.allowsBuilding(BuildingType.MINE) && !h.allowsBuilding(BuildingType.MINE), 'mines at T1 for dwarves only');
        assert.ok(RACE_CULTURE.dwarf.miningCulture);
        const mine = addBuilding(w, d, BuildingType.MINE, 30, 25);
        for (const [x, y] of [[29, 24], [33, 25], [30, 28]]) {
            const t = w.getTile(x, y);
            t.type = TileType.MOUNTAIN;
            t.resource = 'gold';
            t.resourceAmount = 6;
        }
        assert.equal(d.mineVeinKind(w, mine), 'gold');
        d.resources.gold = 0;
        const got = { gold: 0, stone: 0 };
        withRandom(() => {
            for (let i = 0; i < 20; i++) {
                const out = d.runMines(w, 1.0, i * 20);
                got.gold += out.gold;
                got.stone += out.stone;
            }
        }, 0.01);
        assert.ok(got.gold >= 10, `gold dug ${got.gold}`);
        assert.ok(got.stone > 0, 'and stone');
        assert.equal(d.resources.gold, got.gold);
    });

    test('A5 dwarves: a smith works spare iron into gold at the smithy, never the iron the era gate needs', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('dwarf', 25, 25, w));
        v.techLevel = 3;
        Object.assign(v.resources, { iron: 40, gold: 0, stone: 200, wood: 200 });
        const forge = addBuilding(w, v, BuildingType.SMITHY, 29, 22);
        v.refreshTaskBoard(w, ai);
        const job = v.taskBoard.find((j) => j.kind === 'smith');
        assert.ok(job && job.buildingId === forge.id, 'smith job at the smithy');
        const s = citizen(ai, 'dwarf', 30, 26, v, 'worker', 'miner');
        s._startSession(0.25, ai, v, job);
        run(ai, [s], 12);
        assert.ok(v.resources.gold >= 2, `gold ${v.resources.gold}`);
        assert.equal(v.resources.iron + v.resources.gold, 40, 'one gold per iron bar');
        assert.ok(SMITH_SECONDS_PER_BAR > 0);

        v.resources.iron = 2; // below the T4 gate's iron: no smithing
        v.refreshTaskBoard(w, ai);
        assert.ok(!v.taskBoard.some((j) => j.kind === 'smith'), 'no smith job while the gate needs the iron');
    });

    test('A5 humans: windmills and markets an era early; walls and towers when threatened', () => {
        const { w, ai } = flatWorld();
        const h = addVillage(ai, new Village('human', 25, 25, w));
        const e = addVillage(ai, new Village('elf', 10, 40, w));
        h.techLevel = 2;
        e.techLevel = 2;
        assert.ok(h.allowsBuilding(BuildingType.WINDMILL) && h.allowsBuilding(BuildingType.MARKET));
        assert.ok(!e.allowsBuilding(BuildingType.WINDMILL));
        assert.equal(h.feelsThreatened(), false);
        h.bloodFeuds.add(e.kingdomId);
        assert.equal(h.feelsThreatened(), true);
    });

    test('A5 humans buy peace from a bigger enemy, and the truce holds', () => {
        const { w, ai } = flatWorld(80);
        const h = addVillage(ai, new Village('human', 15, 15, w));
        const o = addVillage(ai, new Village('orc', 60, 60, w));
        h.population = 10;
        o.population = 30;
        Object.assign(h.resources, { gold: 60, food: 100, iron: 0, stone: 0 });
        o.resources.gold = 0;
        atWar(h, o);
        const bought = withRandom(() => ai._tryBuyPeace(h, 1), 0.1);
        assert.ok(bought, 'tribute accepted');
        assert.equal(h.isAtWarWith(o.id), false);
        assert.ok(o.resources.gold > 0 && h.resources.gold < 60, 'gold changed hands');
        assert.ok(ai._hasTruce(h.kingdomId, o.kingdomId) && ai._hasTruce(o.kingdomId, h.kingdomId), 'truce on both sides');

        // A bigger side does not pay.
        atWar(h, o);
        h.population = 50;
        assert.equal(withRandom(() => ai._tryBuyPeace(h, 1), 0.1), false);
    });

    test('A5 alliances deter: an aggressor facing a bigger coalition is far less likely to march', () => {
        const { w, ai } = flatWorld(80);
        const o = addVillage(ai, new Village('orc', 10, 10, w));
        const d = addVillage(ai, new Village('dwarf', 40, 40, w));
        const h = addVillage(ai, new Village('human', 70, 70, w));
        o.population = 30;
        d.population = 15;
        h.population = 20;
        assert.equal(ai._allianceDeterrence(o, d), 1, 'alone, the dwarves deter nobody');
        d.adjustTrust(h.kingdomId, 40); // trade pact with a trade-first realm
        assert.equal(ai._allianceDeterrence(o, d), ALLIANCE_DETERRENCE);
    });

    test('A5 orc raid party: launches from free soldiers, plunders, carries loot home, leaves tactic memory alone', () => {
        const { w, ai } = flatWorld(80);
        const o = addVillage(ai, new Village('orc', 15, 15, w));
        const h = addVillage(ai, new Village('human', 45, 15, w));
        atWar(o, h);
        h.resources.food = 120;
        const soldiers = Array.from({ length: 5 }, (_, i) => citizen(ai, 'orc', 16 + i * 0.5, 17, o, 'soldier'));
        const camp = ai._tryLaunchRaid(o, soldiers, 0);
        assert.ok(camp && camp.isRaid && camp.memberIds.length >= RAID_MIN_PARTY, 'raid party formed');
        assert.equal(camp.targetVillageId, h.id);
        assert.equal(o.raidCooldownUntil, ai.aiTick + RAID_COOLDOWN_TICKS);
        assert.equal(ai._tryLaunchRaid(o, soldiers, 0), null, 'one raid per cooldown');
        assert.equal(ai._tryLaunchRaid(h, [], 0), null, 'only raiding cultures raid');

        // At the target: plunder (food first, no market), then home.
        for (const id of camp.memberIds) {
            const e = ai.entityMap.get(id);
            e.x = 44;
            e.y = 16;
        }
        camp.phase = 'marching';
        ai._advanceRaid(camp.id, camp, o, h, 1.5);
        assert.equal(camp.phase, 'raiding');
        for (let i = 0; i < 20 && camp.phase === 'raiding'; i++) {
            camp.timer += 1.5;
            ai._advanceRaid(camp.id, camp, o, h, 1.5);
        }
        assert.equal(camp.phase, 'returning');
        assert.ok(camp.loot.food > 0 && h.resources.food < 120, `plundered ${camp.loot.food}`);
        const record = JSON.stringify(o.tacticRecord || null);
        const food0 = o.resources.food;
        ai._disbandCampaign(camp.id, 'raid_home');
        assert.ok(o.resources.food > food0 && o.raidLoot > 0, 'loot delivered');
        assert.equal(JSON.stringify(o.tacticRecord || null), record, 'raids keep no wave-tactic memory');
    });

    test('A5 colonies carry their mother city\'s doctrine, grudges and dynasty', () => {
        const { w, ai } = flatWorld(80);
        const home = addVillage(ai, new Village('dwarf', 15, 15, w));
        home.doctrine = 'blood_hegemon';
        home.dynastyName = 'Stonehelm';
        home.bloodFeuds.add(999);
        home.trust.set(777, -40);
        home.tacticHistory = ['dwarf_shield_wall'];
        const colony = ai._settleExpedition({ targetLand: { x: 60, y: 60 }, passengers: [] }, home);
        assert.ok(colony, 'colony founded');
        assert.equal(colony.doctrine, 'blood_hegemon');
        assert.equal(colony.dynastyName, 'Stonehelm');
        assert.ok(colony.bloodFeuds.has(999));
        assert.equal(colony.getTrust(777), -40);
        assert.deepEqual(colony.tacticHistory, ['dwarf_shield_wall']);
        assert.notEqual(colony.trust, home.trust, 'its own copy');
    });

    test('A5 a people outlives its towns: refugees flee the last town, and a scattered people refounds a homeland', () => {
        const { w, ai } = flatWorld(80);
        const o = addVillage(ai, new Village('orc', 10, 10, w));
        const e = addVillage(ai, new Village('elf', 30, 30, w));
        atWar(o, e);
        const adults = Array.from({ length: 4 }, (_, i) => citizen(ai, 'elf', 30 + i * 0.3, 31, e));
        const kid = citizen(ai, 'elf', 31, 31, e);
        kid.age = 0;
        e.captureProgress = 30;
        const refuge = withRandom(() => ai._tryExodus(e, 6), lcg(3));
        assert.ok(refuge && refuge.race === 'elf' && refuge.id !== e.id, 'refuge founded');
        assert.ok(kid.villageId === refuge.id, 'the children go');
        assert.equal(adults.filter((a) => a.villageId === refuge.id).length, 2, 'half the grown-ups go');
        assert.equal(ai._tryExodus(e, 6), null, 'once');

        // No elf town at all, elves living among humans: they found a homeland of their own.
        const { w: w2, ai: ai2 } = flatWorld(80);
        const hv = addVillage(ai2, new Village('human', 15, 15, w2));
        const exiles = Array.from({ length: 3 }, (_, i) => citizen(ai2, 'elf', 15 + i, 16, hv));
        const home = withRandom(() => ai2._tryDiasporaHomeland(), lcg(5));
        assert.ok(home && home.race === 'elf', 'homeland founded');
        assert.ok(exiles.every((x) => x.villageId === home.id));
        assert.ok(ai2.villages.every((v) => v === home || !home.isAtWarWith(v.id)), 'at peace with all');
    });
}
