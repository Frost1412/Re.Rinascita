// Civ-intelligence Task 1: politics / diplomacy correctness fixes (hereditary succession, province
// births, local crisis pacts, exhaustion truce, kingdom-wide rebellion, kingdom-scoped trust, the
// war<->peace extortion loop, harbour trade). Save v8 is covered in civSaveV8.mjs.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem, CRISIS_PACT_RADIUS, HARBOR_TRADE_FOOD, HARBOR_TRADE_GOLD } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village, treatyKey } from '../js/village.js';
import { Building, BuildingType, occupyFootprint } from '../js/building.js';
import { setSimRandomOverride } from '../js/simContext.js';

function flatWorld(size = 80) {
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

function addVillage(ai, v, pop = 10) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.population = pop;
    v.resources.food = 300;
    return v;
}

/** A colony of `home`'s kingdom (same kingdom id, its own village). */
function colonyOf(ai, home, x, y, w) {
    const c = addVillage(ai, new Village(home.race, x, y, w));
    c.kingdomId = home.kingdomId;
    c.kingdomName = home.kingdomName;
    c.isCapital = false;
    c.trust = new Map(home.trust);
    return c;
}

function citizen(ai, race, x, y, v, gender = 'm') {
    const e = new Entity(race, x, y, v.id);
    e.age = e.maxAge * 0.3;
    e.gender = gender;
    e.hunger = 0;
    ai._registerEntity(e);
    return e;
}

function withRandom(fn, value = 0.5) {
    setSimRandomOverride(typeof value === 'function' ? value : () => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

function atWar(ai, a, b) {
    ai._setKingdomRelation(a.kingdomId, b.kingdomId, 'war');
}

export default function register(test) {
    console.log('\n=== CIV INTEL T1: POLITICS & DIPLOMACY FIXES ===');

    test('T1 bug 1: a dead ruler is remembered, so the blood heir wins the succession', () => {
        const { w, ai } = flatWorld(40);
        const v = addVillage(ai, new Village('human', 20, 20, w));
        const king = citizen(ai, 'human', 20, 21, v);
        const heir = citizen(ai, 'human', 21, 21, v);
        const rival = citizen(ai, 'human', 19, 21, v);
        heir.parentIds = [king.id];
        Object.assign(heir.leaderStats, { wisdom: 5, stewardship: 5 });
        Object.assign(rival.leaderStats, { wisdom: 6, stewardship: 5 }); // better, but no royal blood
        Object.assign(king.leaderStats, { wisdom: 9, stewardship: 9 });
        king.level = heir.level = rival.level = 1;
        v.electNewLeader([king, heir, rival], w, false);
        assert.equal(v.leaderId, king.id);
        king.hp = 0;
        withRandom(() => ai.step(0.05), 0.99);
        assert.equal(v.lastLeaderId, king.id, 'the fallen ruler is remembered');
        assert.equal(v.leaderId, heir.id, 'hereditary bonus crowns the child of the dead king');
    });

    test('T1 bug 2: births take the parents\' race (mother first), not the village race', () => {
        const { w, ai } = flatWorld(40);
        const v = addVillage(ai, new Village('orc', 20, 20, w)); // a province that changed hands
        v.maxPop = 50;
        const father = citizen(ai, 'human', 20, 21, v, 'm');
        const mother = citizen(ai, 'elf', 21, 21, v, 'f');
        father.spouseId = mother.id;
        mother.spouseId = father.id;
        const before = new Set(ai.entities.map((e) => e.id));
        withRandom(() => ai._updateFamilies(), 0.9);
        const born = ai.entities.filter((e) => !before.has(e.id));
        assert.equal(born.length, 1, 'one child born');
        assert.equal(born[0].race, 'elf', "the mother's race");
        assert.deepEqual(born[0].parentIds.sort(), [father.id, mother.id].sort());
    });

    test('T1 bug 3: only kingdoms near a living boss join a crisis pact', () => {
        const { w, ai } = flatWorld(120);
        const a = addVillage(ai, new Village('human', 10, 10, w));
        const b = addVillage(ai, new Village('dwarf', 30, 10, w));
        const c = addVillage(ai, new Village('elf', 10, 100, w));
        const d = addVillage(ai, new Village('dwarf', 30, 100, w));
        atWar(ai, a, b);
        atWar(ai, c, d);
        const dragon = new Entity('dragon', 20.5, 14.5, null);
        ai._registerEntity(dragon);
        assert.ok(Math.hypot(20 - 10, 14 - 10) <= CRISIS_PACT_RADIUS && Math.hypot(20 - 30, 14 - 100) > CRISIS_PACT_RADIUS);
        withRandom(() => ai._updateDiplomacy(), 0.99); // envoys fail: only the pact can make peace
        assert.equal(c.isAtWarWith(d.id), true, 'a far-away war goes on');
        assert.equal(a.isAtWarWith(b.id), false, 'menaced kingdoms make peace');
        assert.ok(ai._hasTruce(a.kingdomId, b.kingdomId), 'with a truce');
    });

    test('T1 bug 4: exhaustion peace signs a truce, so a hegemon cannot march again at once', () => {
        const { w, ai } = flatWorld(80);
        const o = addVillage(ai, new Village('orc', 15, 15, w), 5); // collapsing: cannot refuse peace
        const d = addVillage(ai, new Village('dwarf', 40, 15, w), 6);
        o.doctrine = 'blood_hegemon';
        d.doctrine = 'blood_hegemon';
        o.techLevel = 2;
        atWar(ai, o, d);
        o.warTimer = 95;
        d.warTimer = 0;
        ai.wars.get(treatyKey(o.kingdomId, d.kingdomId)).since = ai.aiTick - 95 * 20; // the war has run 95 s
        Object.assign(d.resources, { gold: 0, iron: 0, food: 0, stone: 0 }); // cannot buy peace
        withRandom(() => ai._updateImperialGeopolitics(), 0.0);
        assert.equal(o.isAtWarWith(d.id), false, 'exhaustion peace');
        assert.ok(ai._hasTruce(o.kingdomId, d.kingdomId), 'exhaustion peace grants a truce');
        o.population = 30; // recovered, and still a hegemon
        ai.aiTick += 200;
        withRandom(() => ai._updateImperialGeopolitics(), 0.0);
        assert.equal(o.isAtWarWith(d.id), false, 'the truce holds');
    });

    test('T1 bug 5: rebels are at war with every village of the kingdom they left', () => {
        const { w, ai } = flatWorld(80);
        const capital = addVillage(ai, new Village('human', 40, 40, w));
        const colony = colonyOf(ai, capital, 70, 70, w);
        const foreign = addVillage(ai, new Village('elf', 10, 70, w));
        capital.stability = 5;
        const members = Array.from({ length: 12 }, (_, i) => citizen(ai, 'human', 40 + (i % 4) * 0.5, 41, capital));
        withRandom(() => ai._tryRebellion(capital, members, 1), 0.0);
        const rebels = ai.villages.find((v) => ![capital, colony, foreign].includes(v));
        assert.ok(rebels, 'rebel village founded');
        assert.ok(rebels.isAtWarWith(capital.id) && capital.isAtWarWith(rebels.id));
        assert.ok(rebels.isAtWarWith(colony.id) && colony.isAtWarWith(rebels.id), 'the colony is at war with the rebels too');
        assert.equal(rebels.isAtWarWith(foreign.id), false);
    });

    test('T1 bug 6: trust is kingdom-wide — colonies see what their capital sees', () => {
        const { w, ai } = flatWorld(100);
        const capital = addVillage(ai, new Village('human', 15, 15, w));
        const colony = colonyOf(ai, capital, 15, 60, w);
        const dwarf = addVillage(ai, new Village('dwarf', 60, 15, w));
        withRandom(() => ai._updateDiplomacy(), 0.0); // the envoys succeed
        const t = capital.getTrust(dwarf.kingdomId);
        assert.ok(t > 0, 'trust grew');
        assert.equal(colony.getTrust(dwarf.kingdomId), t, 'the colony holds the same trust');
        assert.equal(ai._kingdomTrust(capital.kingdomId, dwarf.kingdomId), t);
        ai._adjustKingdomTrust(dwarf.kingdomId, capital.kingdomId, -40);
        assert.equal(ai._kingdomTrust(dwarf.kingdomId, capital.kingdomId), dwarf.getTrust(capital.kingdomId));
        // A kingdom whose founding village is gone is read from its first remaining village.
        ai._removeVillage(capital);
        assert.equal(ai._kingdomTrust(colony.kingdomId, dwarf.kingdomId), t);
        ai._adjustKingdomTrust(colony.kingdomId, dwarf.kingdomId, 10);
        assert.equal(colony.getTrust(dwarf.kingdomId), t + 10);
    });

    test('T1 bug 7: no war<->peace flapping — a tributary keeps its truce instead of a war every truce', () => {
        const { w, ai } = flatWorld(80);
        const h = addVillage(ai, new Village('human', 15, 15, w), 10);
        const hc = colonyOf(ai, h, 15, 45, w);
        hc.population = 6;
        const o = addVillage(ai, new Village('orc', 60, 30, w), 40);
        o.doctrine = 'blood_hegemon';
        o.techLevel = 2;
        h.resources.gold = 2000;
        let flips = 0;
        let prev = h.isAtWarWith(o.id);
        const truceBroken = [];
        for (let pass = 0; pass < 60; pass++) { // 60 diplomacy passes = 12000 ticks = 6 truces
            ai.aiTick += 200;
            const hadTruce = ai._hasTruce(h.kingdomId, o.kingdomId);
            withRandom(() => {
                ai._updateTreaties();
                ai._updateImperialGeopolitics();
            }, 0.1);
            const now = h.isAtWarWith(o.id);
            if (hadTruce && now) truceBroken.push(pass);
            assert.equal(hc.isAtWarWith(o.id), now, 'the colony follows its kingdom');
            if (now !== prev) flips++;
            prev = now;
        }
        assert.deepEqual(truceBroken, [], 'no war while a truce holds');
        assert.ok(flips <= 2, `one war then a lasting peace, got ${flips} flips`);
        assert.equal(h.isAtWarWith(o.id), false);
        assert.ok(o.resources.gold > 100, 'the tribute keeps being paid');
    });

    test('T1 bug 8: harbour trade picks a foreign partner and is paid from its stock', () => {
        const { w, ai } = flatWorld(80);
        const harbor = (v, x, y) => {
            const b = new Building(BuildingType.HARBOR, x, y, v.id, true);
            v.buildings.push(b);
            occupyFootprint(w, b);
        };
        const a = addVillage(ai, new Village('human', 15, 15, w));
        const sister = colonyOf(ai, a, 15, 45, w);
        const f = addVillage(ai, new Village('dwarf', 60, 30, w));
        harbor(a, 18, 18);
        harbor(sister, 18, 48);
        harbor(f, 63, 33);
        a.resources.gold = 0;
        sister.resources.gold = 50;
        f.resources.gold = 10;
        const wealth = () => [a, sister, f].reduce((n, v) => n + v.resources.gold + v.resources.food, 0);
        const before = wealth();
        assert.ok(ai._tryHarborTrade(a));
        assert.equal(sister.resources.gold, 50, 'no trade inside the kingdom');
        assert.equal(f.resources.gold, 10 - HARBOR_TRADE_GOLD, 'the foreign buyer pays');
        assert.equal(a.resources.gold, HARBOR_TRADE_GOLD);
        assert.equal(f.resources.food, 300 + HARBOR_TRADE_FOOD);
        assert.equal(wealth(), before, 'nothing created from nothing');
        assert.ok(ai._kingdomTrust(a.kingdomId, f.kingdomId) > 0 && ai._kingdomTrust(f.kingdomId, a.kingdomId) > 0, 'trade builds trust');
        f.resources.gold = 0;
        assert.equal(ai._tryHarborTrade(a), false, 'a buyer without gold: no sale');
    });
}
