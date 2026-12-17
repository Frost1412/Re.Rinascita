// Civ-intelligence Task 4: the state apparatus — government forms (chosen by race and era, reformed from
// the fourth era; they steer succession, decrees, coups, rebellions and tax tolerance), the treasury
// (taxes, army upkeep, wave cost, tribute, public works), stability dynamics, and occupation (unrest,
// governors, uprisings). Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { Building, BuildingType } from '../js/building.js';
import { SaveManager } from '../js/saveManager.js';
import { DICTIONARY } from '../js/i18n.js';
import { setSimRandomOverride } from '../js/simContext.js';
import {
    GOVERNMENTS, DECREE_IDS, decreeWeights, governmentFor, reformFor, TAX_PER_WORKER, ERA_PRODUCTIVITY,
    SOLDIER_UPKEEP, WAVE_COST_PER_SOLDIER, UNPAID_MORALE, UNPAID_LEVY, OCCUPATION_UNREST, CESSION_UNREST,
    ANNEX_UNREST, UPRISING_UNREST, STAB_WAR_DEATH, STAB_TOWN_LOST, DEAD_REALM, STATE_DAY_SECONDS,
} from '../js/statecraft.js';

function flatWorld(size = 120) {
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

function addVillage(ai, v, pop = 10) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.population = pop;
    v.resources.food = 300;
    return v;
}

function colonyOf(ai, home, x, y, w, pop = 8) {
    const c = addVillage(ai, new Village(home.race, x, y, w), pop);
    c.kingdomId = home.kingdomId;
    c.kingdomName = home.kingdomName;
    c.isCapital = false;
    c.trust = new Map(home.trust);
    return c;
}

/** `n` adult citizens of `v` with the given role (their race defaults to the village's). */
function people(ai, v, n, role = 'worker', race = v.race) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const e = new Entity(race, v.centerX + (i % 4) * 0.5, v.centerY + 1 + Math.floor(i / 4) * 0.5, v.id);
        e.age = e.maxAge * 0.3;
        e.role = role;
        e.hunger = 0;
        ai._registerEntity(e);
        out.push(e);
    }
    return out;
}

const membersOf = (ai, v) => ai.entities.filter((e) => e.villageId === v.id && e.isAlive());

function withRandom(fn, value = 0.5) {
    setSimRandomOverride(typeof value === 'function' ? value : () => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

/** Runs `n` state days on `v` (randomness pinned high so no reform / uprising fires by chance). */
function days(ai, v, n, rnd = 0.99) {
    withRandom(() => {
        for (let i = 0; i < n; i++) ai._stateDay(v, membersOf(ai, v));
    }, rnd);
}

const eventKeys = (w) => w.majorEvents.concat(w.activityEvents).map((e) => e.textKey);
const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

function reload(save, size = 120) {
    const { w, ai } = flatWorld(size);
    ai.aiTick = 5000;
    SaveManager.deserialize(engine(w, ai), JSON.parse(JSON.stringify(save)));
    return ai;
}

export default function register(test) {
    console.log('\n=== CIV INTEL T4: STATE APPARATUS ===');

    test('T4 governments: tribal at T1, race-flavoured at T2-T3, kingdom-wide; decree weights are one table over the 7 decrees', () => {
        assert.equal(governmentFor('human', 1), 'tribal_chiefdom');
        assert.deepEqual(['human', 'elf', 'dwarf', 'orc'].map((r) => governmentFor(r, 2)), ['monarchy', 'elder_council', 'guild_thane', 'warlord']);
        assert.equal(governmentFor('orc', 3), 'warlord');
        for (const id of Object.keys(GOVERNMENTS)) {
            const wts = decreeWeights(id);
            assert.deepEqual(Object.keys(wts).sort(), [...DECREE_IDS].sort(), `${id} weighs every decree`);
            assert.ok(Object.values(wts).every((x) => Number.isFinite(x) && x > 0));
            assert.ok(wts.expand_realm >= wts.golden_renaissance, `${id}: growth before leisure`);
        }
        assert.ok(decreeWeights('warlord').prepare_war > decreeWeights('elder_council').prepare_war);

        const { w, ai } = flatWorld();
        const cap = addVillage(ai, new Village('dwarf', 20, 20, w));
        const col = colonyOf(ai, cap, 20, 70, w);
        assert.equal(cap.government, 'tribal_chiefdom', 'a new village starts as a chiefdom');
        cap.techLevel = 2;
        days(ai, cap, 1);
        assert.equal(cap.government, 'guild_thane');
        assert.ok(eventKeys(w).includes('event.government'));
        days(ai, col, 1);
        assert.equal(col.government, 'guild_thane', 'colonies live under their kingdom\'s government');
    });

    test('T4 decrees: the government weighs the discretionary decrees (a warlord arms against a rival, an elder council grows)', () => {
        const { w, ai } = flatWorld();
        const orc = addVillage(ai, new Village('orc', 20, 20, w));
        const elf = addVillage(ai, new Village('elf', 80, 80, w));
        for (const v of [orc, elf]) {
            v.trust.set(999, -40); // a rival
            v.population = v.maxPop; // and a full town that wants to expand
        }
        orc.government = 'warlord';
        elf.government = 'elder_council';
        assert.equal(orc.evaluateDecree(w, null), 'prepare_war');
        assert.equal(elf.evaluateDecree(w, null), 'expand_realm');
        elf.government = 'tribal_chiefdom'; // the old fixed priority: a rival comes first
        assert.equal(elf.evaluateDecree(w, null), 'prepare_war');
        // Emergencies stay emergencies under every government; each decree sets its tax.
        elf.government = 'theocratic_conclave';
        elf.resources.food = 0;
        assert.equal(elf.evaluateDecree(w, null), 'survive_famine');
        assert.equal(elf.taxRate, 'low');
    });

    test('T4 tax -> treasury -> stability: workers x tax rate x era productivity fill the treasury; high tax costs stability', () => {
        const { w, ai } = flatWorld();
        const make = (tax, x) => {
            const v = addVillage(ai, new Village('human', x, 20, w));
            v.techLevel = 3;
            v.government = 'monarchy';
            v.stability = 60;
            v.taxRate = tax;
            people(ai, v, 10);
            return v;
        };
        const low = make('low', 10);
        const normal = make('normal', 40);
        const high = make('high', 70);
        for (const v of [low, normal, high]) days(ai, v, 1);
        for (const [v, tax] of [[low, 'low'], [normal, 'normal'], [high, 'high']]) {
            assert.ok(Math.abs(v.treasury - 10 * TAX_PER_WORKER[tax] * ERA_PRODUCTIVITY[3]) < 1e-9, `${tax} tax income`);
        }
        assert.ok(high.treasury > normal.treasury && normal.treasury > low.treasury);
        for (const v of [low, normal, high]) days(ai, v, 30);
        assert.ok(high.stability < normal.stability && normal.stability < low.stability, 'high tax lowers stability, low tax raises it');
        assert.ok(high.stability < 60, 'a high tax drags the realm below where it started');

        // Era productivity: the same town yields more in a later era; unrest lowers it.
        const t1 = make('normal', 100);
        t1.techLevel = 1;
        t1.government = 'tribal_chiefdom';
        days(ai, t1, 1);
        const t5 = make('normal', 100);
        t5.centerY = 80;
        t5.techLevel = 5;
        t5.government = 'monarchy';
        days(ai, t5, 1);
        assert.ok(t5.treasury > t1.treasury * 2);
        const restless = make('normal', 100);
        restless.centerY = 50;
        restless.unrest = 80;
        days(ai, restless, 1);
        assert.ok(restless.treasury < 10 * TAX_PER_WORKER.normal * ERA_PRODUCTIVITY[3] * 0.7, 'unrest lowers productivity');
        // A government that tolerates tax well loses less to it.
        const tolerant = make('high', 100);
        tolerant.centerY = 100;
        tolerant.government = 'absolute_monarchy';
        days(ai, tolerant, 30);
        assert.ok(GOVERNMENTS.absolute_monarchy.taxTolerance > GOVERNMENTS.monarchy.taxTolerance);
    });

    test('T4 upkeep: soldiers are paid daily; an empty treasury leaves them unpaid (morale, levy, stability) and waves cost gold', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('orc', 30, 30, w));
        v.techLevel = 2;
        v.government = 'warlord';
        v.stability = 60;
        v.taxRate = 'normal';
        people(ai, v, 4);
        const army = people(ai, v, 8, 'soldier');
        const prod = ERA_PRODUCTIVITY[2];
        v.treasury = 100;
        days(ai, v, 1);
        const expect = 100 + 4 * TAX_PER_WORKER.normal * prod - 8 * SOLDIER_UPKEEP * prod;
        assert.ok(Math.abs(v.treasury - expect) < 1e-9, 'income in, upkeep out');
        assert.equal(v.unpaidArmy, false);

        v.treasury = 0;
        for (const s of army) s.memory.morale = 70;
        days(ai, v, 1);
        assert.equal(v.treasury, 0);
        assert.equal(v.unpaidArmy, true, 'the treasury could not pay the army');
        assert.ok(army.every((s) => s.memory.morale === 70 - UNPAID_MORALE), 'unpaid soldiers lose heart');
        // The levy shrinks while the army is unpaid.
        const foe = addVillage(ai, new Village('human', 90, 90, w));
        ai._setKingdomRelation(v.kingdomId, foe.kingdomId, 'war');
        assert.ok(Math.abs(ai._levyRatio(v) - 0.42 * UNPAID_LEVY) < 1e-9);
        v.unpaidArmy = false;
        assert.ok(Math.abs(ai._levyRatio(v) - 0.42) < 1e-9);
        // Unpaid days cost stability against a paid twin.
        const twin = addVillage(ai, new Village('orc', 30, 90, w));
        Object.assign(twin, { techLevel: 2, government: 'warlord', stability: 60, taxRate: 'normal', treasury: 1000 });
        people(ai, twin, 4);
        people(ai, twin, 8, 'soldier');
        v.stability = 60;
        for (let i = 0; i < 10; i++) {
            v.treasury = 0;
            days(ai, v, 1);
            days(ai, twin, 1);
        }
        assert.ok(v.stability < twin.stability - 2, 'an unpaid army unsettles the realm');

        // A wave costs WAVE_COST_PER_SOLDIER a head (era-scaled); unpaid waves march angry.
        v.treasury = 100;
        const wave = army.slice(0, 6);
        assert.equal(ai._payWave(v, wave), true);
        assert.ok(Math.abs(v.treasury - (100 - 6 * WAVE_COST_PER_SOLDIER * prod)) < 1e-9);
        v.treasury = 1;
        for (const s of wave) s.memory.morale = 70;
        assert.equal(ai._payWave(v, wave), false);
        assert.equal(v.treasury, 0);
        assert.ok(wave.every((s) => s.memory.morale < 70));
    });

    test('T4 treasury: a launched campaign is paid from the treasury; tribute is paid from it first', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('orc', 20, 20, w), 20);
        const b = addVillage(ai, new Village('human', 60, 20, w), 6);
        ai._setKingdomRelation(a.kingdomId, b.kingdomId, 'war');
        people(ai, a, 12, 'soldier');
        a.treasury = 200;
        ai._rebuildSpatialHash();
        withRandom(() => ai._updateWarfareCampaigns(1.5), 0.5);
        const camp = Array.from(ai.campaigns.values()).find((c) => c.villageId === a.id && !c.isRaid);
        assert.ok(camp, 'a wave marched');
        assert.ok(Math.abs(a.treasury - (200 - camp.memberIds.length * WAVE_COST_PER_SOLDIER * ERA_PRODUCTIVITY[1])) < 1e-9);

        // Tribute: the treasury counts as gold the payer can spare and is spent first.
        Object.assign(b.resources, { gold: 0, iron: 0, food: 0, stone: 0 });
        b.treasury = 0;
        assert.equal(ai._tributeBill(b, 1), null, 'nothing to pay with');
        b.treasury = 500;
        const bill = ai._tributeBill(b, 1);
        assert.ok(bill && bill.pay.gold === bill.price);
        const goldA = a.resources.gold;
        ai._payTribute(b, a, bill);
        assert.equal(b.treasury, 500 - bill.price);
        assert.equal(a.resources.gold, goldA + bill.price);
    });

    test('T4 treasury: a surplus above the reserve pays for public works on a blueprint', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('dwarf', 30, 30, w));
        people(ai, v, 4);
        const bp = new Building(BuildingType.HOUSE, 36, 30, v.id, false);
        v.buildings.push(bp);
        v.treasury = 5;
        days(ai, v, 1);
        assert.equal(bp.progress, 0, 'no works below the reserve');
        v.treasury = 1000;
        days(ai, v, 1);
        assert.ok(bp.progress > 0, 'the treasury hires builders');
        assert.ok(v.treasury < 1000);
    });

    test('T4 stability: war deaths and lost towns shake a realm; famine and unrest erode it; festivals lift it', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('human', 20, 20, w));
        const a2 = colonyOf(ai, a, 20, 70, w);
        const b = addVillage(ai, new Village('orc', 70, 20, w));
        ai._setKingdomRelation(a.kingdomId, b.kingdomId, 'war');
        a.stability = 60;
        const victim = people(ai, a, 1)[0];
        victim.lastHitVillageId = b.id;
        ai._recordWarDeath(victim);
        assert.ok(Math.abs(a.stability - (60 - STAB_WAR_DEATH)) < 1e-9, 'a war death costs stability');
        a.stability = 60;
        a2.stability = 60;
        const town = colonyOf(ai, a, 100, 100, w, 4);
        ai._conquerVillage(town, b, membersOf(ai, town));
        assert.equal(a.stability, 60 - STAB_TOWN_LOST, 'a town lost shakes the whole kingdom');
        assert.equal(a2.stability, 60 - STAB_TOWN_LOST);

        const fed = addVillage(ai, new Village('elf', 100, 20, w));
        const starving = addVillage(ai, new Village('elf', 100, 60, w));
        const restless = addVillage(ai, new Village('elf', 60, 100, w));
        for (const v of [fed, starving, restless]) {
            Object.assign(v, { techLevel: 2, government: 'elder_council', stability: 50, taxRate: 'normal' });
            people(ai, v, 6);
        }
        starving.resources.food = 0;
        restless.unrest = 90;
        days(ai, fed, 10);
        days(ai, starving, 10);
        days(ai, restless, 10);
        assert.ok(starving.stability < fed.stability - 3, 'famine');
        assert.ok(restless.stability < fed.stability - 3, 'unrest');
        // A seasonal festival lifts the town.
        const before = fed.stability;
        ai._shiftStability(fed, 3);
        assert.equal(fed.stability, before + 3);
        // Clamped to [0, 100].
        starving.stability = 0.2;
        days(ai, starving, 5);
        assert.ok(starving.stability >= 0);
    });

    test('T4 coups: low stability makes the existing coup threshold reachable; the government sets who can be toppled', () => {
        const run = (gov, rating) => {
            const { w, ai } = flatWorld(60);
            const v = addVillage(ai, new Village('orc', 30, 30, w), 8);
            v.government = gov;
            const folk = people(ai, v, 8);
            const king = folk[0];
            king.role = 'leader';
            v.leaderId = king.id;
            Object.assign(king.leaderStats, { stewardship: rating, wisdom: rating, warfare: rating, diplomacy: rating });
            v.stability = 10;
            ai._rebuildSpatialHash();
            withRandom(() => ai.step(0.05), 0.0);
            return eventKeys(w).includes('event.coup');
        };
        assert.equal(run('warlord', 5), true, 'a warlord rated 5 can be overthrown');
        assert.equal(run('elder_council', 5), false, 'an elder rated 5 is safe');
        assert.ok(GOVERNMENTS.warlord.coupRating > GOVERNMENTS.elder_council.coupRating);
        assert.ok(GOVERNMENTS.warlord.coupMult > GOVERNMENTS.theocratic_conclave.coupMult);
    });

    test('T4 succession goes through the government: a merchant republic elects (no blood), an absolute monarchy crowns the heir', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, new Village('human', 30, 30, w));
        const [king, heir, rival] = people(ai, v, 3);
        heir.parentIds = [king.id];
        Object.assign(king.leaderStats, { wisdom: 9, stewardship: 9, warfare: 5, diplomacy: 5 });
        Object.assign(heir.leaderStats, { wisdom: 5, stewardship: 5, warfare: 5, diplomacy: 5 });
        Object.assign(rival.leaderStats, { wisdom: 6, stewardship: 6, warfare: 5, diplomacy: 6 });
        heir.level = rival.level = 1;
        v.lastLeaderId = king.id;
        v.government = 'merchant_republic';
        assert.equal(v.electNewLeader([heir, rival], w, false).id, rival.id, 'the republic elects the abler candidate');
        v.lastLeaderId = king.id;
        v.leaderId = null;
        heir.role = rival.role = 'worker';
        v.government = 'absolute_monarchy';
        assert.equal(v.electNewLeader([heir, rival], w, false).id, heir.id, 'the crown passes in the blood');
    });

    test('T4 reform: from T4 a race-flavoured government reforms by stability and ruler traits (an event, kingdom-wide)', () => {
        const steady = { leaderStats: { stewardship: 8, wisdom: 6, warfare: 3, diplomacy: 8 }, kills: 0, personality: 'kind' };
        const tyrant = { leaderStats: { stewardship: 3, wisdom: 4, warfare: 9, diplomacy: 2 }, kills: 4, personality: 'ambitious' };
        assert.equal(reformFor('monarchy', 75, steady), 'merchant_republic');
        assert.equal(reformFor('monarchy', 30, tyrant), 'absolute_monarchy');
        assert.equal(reformFor('elder_council', 70, steady), 'theocratic_conclave');
        assert.equal(reformFor('guild_thane', 70, steady), 'guild_republic');
        assert.equal(reformFor('warlord', 50, tyrant), 'horde_empire');
        assert.equal(reformFor('merchant_republic', 70, steady), null, 'reformed governments stay');
        assert.equal(reformFor('tribal_chiefdom', 70, steady), null);

        const { w, ai } = flatWorld();
        const cap = addVillage(ai, new Village('human', 20, 20, w));
        const col = colonyOf(ai, cap, 20, 80, w);
        const [ruler] = people(ai, cap, 1);
        Object.assign(ruler, steady, { leaderStats: { ...steady.leaderStats } });
        ruler.role = 'leader';
        cap.leaderId = ruler.id;
        cap.government = col.government = 'monarchy';
        cap.stability = 75;
        cap.techLevel = 3;
        days(ai, cap, 30, 0.0);
        assert.equal(cap.government, 'monarchy', 'no reform before the fourth era');
        cap.techLevel = 4;
        days(ai, cap, 1, 0.0);
        assert.equal(cap.government, 'merchant_republic');
        assert.equal(col.government, 'merchant_republic', 'the whole kingdom reforms');
        assert.equal(eventKeys(w).filter((k) => k === 'event.reform').length, 1);
    });

    test('T4 occupation: a conquered province gets unrest, its former kingdom and a governor from the captor; the old ruler is gone', () => {
        const { w, ai } = flatWorld();
        const captor = addVillage(ai, new Village('orc', 15, 15, w), 12);
        captor.government = 'warlord';
        const capFolk = people(ai, captor, 6);
        for (const e of capFolk) Object.assign(e.leaderStats, { stewardship: 3, wisdom: 3, diplomacy: 3 });
        capFolk[2].leaderStats.stewardship = 10;
        const elves = addVillage(ai, new Village('elf', 15, 60, w));
        const town = colonyOf(ai, elves, 100, 100, w, 6);
        const locals = people(ai, town, 6);
        locals[0].role = 'leader';
        town.leaderId = locals[0].id;
        ai._setKingdomRelation(captor.kingdomId, elves.kingdomId, 'war');
        const formerK = town.kingdomId;
        ai._conquerVillage(town, captor, locals);
        assert.ok(ai.villages.includes(town), 'a province');
        assert.equal(town.unrest, OCCUPATION_UNREST);
        assert.equal(town.formerKingdomId, formerK);
        assert.equal(town.government, 'warlord', 'ruled under the captor\'s government');
        assert.equal(locals[0].role, 'worker', 'the old ruler is removed');
        const gov = ai.entityMap.get(town.governorId);
        assert.ok(gov && gov.race === 'orc' && gov.villageId === town.id && gov.role === 'leader', 'a governor from the captor');
        assert.equal(town.leaderId, gov.id);
        assert.equal(gov.id, capFolk[2].id, 'the ablest steward governs');
        assert.ok(locals.every((e) => e.race === 'elf'), 'the conquered keep their race');
        assert.ok(eventKeys(w).includes('event.governor'));
        assert.deepEqual(ai.checkInvariants(), []);
    });

    test('T4 occupation: unrest decays with time, garrison and low tax; it ends the occupation at zero', () => {
        const { w, ai } = flatWorld();
        const mk = (x, soldiers, tax) => {
            const v = addVillage(ai, new Village('orc', x, 30, w));
            Object.assign(v, { techLevel: 2, government: 'warlord', taxRate: tax, unrest: 80, formerKingdomId: 9999, stability: 50 });
            people(ai, v, 5, 'worker', 'elf');
            people(ai, v, soldiers, 'soldier');
            return v;
        };
        const bare = mk(10, 0, 'normal');
        const held = mk(50, 5, 'normal');
        const mild = mk(90, 0, 'low');
        const harsh = mk(110, 0, 'high');
        for (const v of [bare, held, mild, harsh]) days(ai, v, 20);
        assert.ok(bare.unrest < 80, 'time heals');
        assert.ok(held.unrest < bare.unrest, 'a garrison calms');
        assert.ok(mild.unrest < bare.unrest, 'low tax calms');
        assert.ok(harsh.unrest > bare.unrest, 'high tax angers');
        held.unrest = 0.1;
        days(ai, held, 1);
        assert.equal(held.unrest, 0);
        assert.equal(held.formerKingdomId, null, 'assimilated');
    });

    test('T4 uprising: a restless province secedes back to its living former kingdom, else becomes independent', () => {
        const setup = (keepFormer) => {
            const { w, ai } = flatWorld();
            const captor = addVillage(ai, new Village('orc', 15, 15, w), 12);
            people(ai, captor, 6);
            const elves = addVillage(ai, new Village('elf', 15, 100, w));
            people(ai, elves, 3);
            const town = colonyOf(ai, elves, 100, 100, w, 8);
            people(ai, town, 8);
            ai._setKingdomRelation(captor.kingdomId, elves.kingdomId, 'war');
            const formerK = town.kingdomId;
            ai._conquerVillage(town, captor, membersOf(ai, town));
            if (!keepFormer) ai._removeVillage(elves);
            town.unrest = 100;
            return { w, ai, captor, elves, town, formerK };
        };
        {
            const { w, ai, captor, elves, town, formerK } = setup(true);
            const gov = ai.entityMap.get(town.governorId);
            days(ai, town, 1, 0.0);
            assert.equal(town.kingdomId, formerK, 'back to the former kingdom');
            assert.equal(town.kingdomName, elves.kingdomName);
            assert.equal(town.formerKingdomId, null);
            assert.equal(town.governorId, null);
            assert.equal(gov.villageId, captor.id, 'the governor flees home');
            assert.ok(town.unrest < UPRISING_UNREST);
            assert.ok(eventKeys(w).includes('event.uprising'));
            assert.ok(membersOf(ai, town).every((e) => e.race === 'elf'));
            assert.ok(membersOf(ai, town).some((e) => e.role === 'leader'), 'a local ruler again');
            assert.deepEqual(ai.checkInvariants(), []);
        }
        {
            const { ai, captor, town } = setup(false);
            days(ai, town, 1, 0.0);
            assert.equal(town.kingdomId, town.id, 'independent');
            assert.equal(town.isCapital, true);
            assert.equal(town.race, 'elf', 'the free town is its people\'s again');
            assert.ok(town.isAtWarWith(captor.id), 'at war with its old masters');
            assert.deepEqual(ai.checkInvariants(), []);
        }
        // No uprising below the threshold or with the dice against it.
        {
            const { ai, captor, town } = setup(true);
            town.unrest = UPRISING_UNREST;
            days(ai, town, 5, 0.0);
            assert.equal(town.kingdomId, captor.kingdomId);
        }
    });

    test('T4 occupation: a treaty cession is an occupation too; an annexed town unsettles its captor (lighter)', () => {
        const { w, ai } = flatWorld();
        const winner = addVillage(ai, new Village('human', 15, 15, w), 12);
        people(ai, winner, 4);
        const loser = addVillage(ai, new Village('dwarf', 15, 100, w));
        const ceded = colonyOf(ai, loser, 100, 100, w, 5);
        people(ai, ceded, 5);
        ai._setKingdomRelation(winner.kingdomId, loser.kingdomId, 'war');
        ai._conquerVillage(ceded, winner, membersOf(ai, ceded), { cession: true });
        assert.equal(ceded.unrest, CESSION_UNREST);
        assert.equal(ceded.formerKingdomId, loser.kingdomId);

        const near = colonyOf(ai, loser, 30, 15, w, 6);
        people(ai, near, 6);
        winner.unrest = 0;
        ai._conquerVillage(near, winner, membersOf(ai, near));
        assert.ok(!ai.villages.includes(near), 'annexed');
        assert.ok(winner.unrest > 0 && winner.unrest < ANNEX_UNREST, 'lighter unrest on the captor');
        assert.equal(winner.formerKingdomId, null, 'the captor cannot secede from itself');
        assert.equal(membersOf(ai, winner).filter((e) => e.role === 'leader').length <= 1, true, 'one ruler');
    });

    test('T4 a realm that lost its founding town is led by one of its own towns, not an occupied province (live and on load)', () => {
        const { w, ai } = flatWorld();
        const captor = addVillage(ai, new Village('orc', 15, 15, w), 12);
        people(ai, captor, 4);
        const elves = addVillage(ai, new Village('elf', 15, 100, w));
        people(ai, elves, 2);
        const town = colonyOf(ai, elves, 100, 100, w, 6);
        people(ai, town, 6);
        ai._setKingdomRelation(captor.kingdomId, elves.kingdomId, 'war');
        ai._conquerVillage(town, captor, membersOf(ai, town));
        const colony = colonyOf(ai, captor, 60, 60, w, 6); // after the province in village order
        people(ai, colony, 3);
        const K = captor.kingdomId;
        ai._removeVillage(captor);
        assert.equal(town.kingdomId, K);
        assert.ok(town.formerKingdomId != null, 'the town is an occupied province');
        assert.equal(ai._kingdomLead(K), colony, 'the realm\'s own town speaks for it');
        const ai2 = reload(JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai)))));
        const at = (v) => ai2.villages[ai.villages.indexOf(v)];
        assert.equal(at(colony).kingdomId, at(colony).id, 'the kingdom id is remapped to its own town');
        assert.equal(at(town).kingdomId, at(colony).id, 'the province stays in the realm');
        assert.notEqual(at(town).kingdomId, at(town).id);
        assert.deepEqual(ai2.checkInvariants(), []);
    });

    test('T4 save: government, treasury, unrest, former kingdom and governor round-trip; v7 saves get defaults; bad values are rejected', () => {
        const { w, ai } = flatWorld();
        const captor = addVillage(ai, new Village('orc', 15, 15, w), 12);
        people(ai, captor, 6);
        captor.government = 'horde_empire';
        captor.treasury = 123.5;
        const elves = addVillage(ai, new Village('elf', 15, 100, w));
        people(ai, elves, 2);
        const town = colonyOf(ai, elves, 100, 100, w, 6);
        people(ai, town, 6);
        ai._setKingdomRelation(captor.kingdomId, elves.kingdomId, 'war');
        ai._conquerVillage(town, captor, membersOf(ai, town));
        town.unrest = 42;
        const gov = ai.entityMap.get(town.governorId);
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const ai2 = reload(save);
        const at = (v) => ai2.villages[ai.villages.indexOf(v)]; // villages load in saved order
        const c2 = at(captor);
        const t2 = at(town);
        const e2 = at(elves);
        assert.equal(c2.government, 'horde_empire');
        assert.equal(c2.treasury, 123.5);
        assert.equal(t2.unrest, 42);
        assert.equal(t2.formerKingdomId, e2.kingdomId, 'remapped to the living former kingdom');
        assert.equal(ai2.entityMap.get(t2.governorId)?.name, gov.name);
        assert.equal(t2.leaderId, t2.governorId);
        assert.deepEqual(ai2.checkInvariants(), []);

        // A dead former kingdom stays a dead realm (the province can still rise, to independence).
        ai._removeVillage(elves);
        const ai3 = reload(JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai)))));
        assert.equal(ai3.villages[ai.villages.indexOf(town)].formerKingdomId, DEAD_REALM);

        // v7: none of the fields — defaults by race and era.
        const v7 = JSON.parse(JSON.stringify(save));
        v7.version = 7;
        for (const sv of v7.villages) {
            for (const k of ['government', 'treasury', 'unrest', 'formerKingdomId', 'governorId']) delete sv[k];
            if (sv.timers) delete sv.timers.state;
        }
        v7.villages[0].techLevel = 3; // the captor
        v7.villages[1].techLevel = 1; // the elves
        const ai4 = reload(v7);
        assert.equal(ai4.villages[0].government, 'warlord', 'a T3 orc realm defaults to its warlord');
        assert.equal(ai4.villages[1].government, 'tribal_chiefdom');
        assert.ok(ai4.villages.every((v) => v.treasury === 0 && v.unrest === 0 && v.formerKingdomId === null && v.governorId === null));

        // Validate-then-swap: malformed fields are rejected and the live world is untouched.
        const bad = [
            (d) => { d.villages[0].government = 'anarchy'; },
            (d) => { d.villages[0].government = 7; },
            (d) => { d.villages[0].treasury = 'lots'; },
            (d) => { d.villages[0].unrest = 'x'; },
            (d) => { d.villages[0].formerKingdomId = 1.5; },
            (d) => { d.villages[0].governorId = 'g'; },
        ];
        for (const mutate of bad) {
            const d = JSON.parse(JSON.stringify(save));
            mutate(d);
            const { w: w2, ai: ai5 } = flatWorld(60);
            const keep = addVillage(ai5, new Village('dwarf', 30, 30, w2));
            assert.throws(() => SaveManager.deserialize(engine(w2, ai5), d), /Corrupt save/);
            assert.deepEqual(ai5.villages, [keep], 'live world untouched');
        }
    });

    test('T4 fix 1: liberation — the former kingdom retakes its province and the captor\'s governor no longer rules', () => {
        const { w, ai } = flatWorld();
        const captor = addVillage(ai, new Village('orc', 15, 15, w), 12);
        people(ai, captor, 6);
        const elves = addVillage(ai, new Village('elf', 15, 100, w));
        people(ai, elves, 4);
        const town = colonyOf(ai, elves, 100, 100, w, 6);
        people(ai, town, 6);
        ai._setKingdomRelation(captor.kingdomId, elves.kingdomId, 'war');
        ai._conquerVillage(town, captor, membersOf(ai, town));
        const gov = ai.entityMap.get(town.governorId);
        assert.ok(gov && gov.role === 'leader');
        ai._conquerVillage(town, elves, membersOf(ai, town)); // retaken by its former kingdom
        assert.equal(town.kingdomId, elves.kingdomId);
        assert.equal(town.formerKingdomId, null, 'liberated, not occupied');
        assert.equal(town.governorId, null);
        assert.notEqual(gov.role, 'leader', 'the enemy governor is removed');
        assert.notEqual(town.leaderId, gov.id);
        assert.equal(gov.occupierKingdomId ?? null, null, 'no longer an occupier');
        assert.ok(town.unrest <= 20);
    });

    test('T4 fix 2: same-race occupation — the captor\'s men are known by origin, not race', () => {
        const setup = (captorPop = 6) => {
            const { w, ai } = flatWorld();
            const captor = addVillage(ai, new Village('orc', 15, 15, w), 12);
            people(ai, captor, captorPop);
            const home = addVillage(ai, new Village('orc', 15, 100, w));
            people(ai, home, 4);
            const town = colonyOf(ai, home, 100, 100, w, 8);
            const natives = [...people(ai, town, 4), ...people(ai, town, 4, 'soldier')];
            ai._setKingdomRelation(captor.kingdomId, home.kingdomId, 'war');
            return { w, ai, captor, home, town, natives };
        };
        {
            const { ai, captor, home, town, natives } = setup();
            ai._conquerVillage(town, captor, natives);
            assert.equal(town.unrest, OCCUPATION_UNREST, 'native orc soldiers are locals, not the captor\'s garrison');
            const gov = ai.entityMap.get(town.governorId);
            assert.ok(gov && !natives.includes(gov), 'the governor comes from the captor');
            assert.equal(gov.occupierKingdomId, captor.kingdomId);
            // The uprising: native soldiers rise with their town; only the governor goes home.
            town.unrest = 100;
            days(ai, town, 1, 0.0);
            assert.equal(town.kingdomId, home.kingdomId, 'back to its former kingdom');
            assert.ok(natives.every((e) => e.villageId === town.id), 'every native stays and rises');
            assert.equal(gov.villageId, captor.id, 'the governor flees home');
            assert.equal(gov.occupierKingdomId ?? null, null);
        }
        {
            // A small captor sends a soldier of its own garrison as governor, never a native.
            const { ai, captor, town, natives } = setup(1);
            const [garrison] = people(ai, town, 1, 'soldier');
            garrison.occupierKingdomId = captor.kingdomId;
            ai._conquerVillage(town, captor, [...natives, garrison]);
            assert.equal(town.governorId, garrison.id);
            const { ai: ai2, captor: captor2, town: town2, natives: natives2 } = setup(1);
            ai2._conquerVillage(town2, captor2, natives2);
            assert.equal(town2.governorId, null, 'no native is named the captor\'s governor');
        }
        {
            // A town emptied by the war and held by the captor's garrison (marked on arrival) starts calm.
            const { ai, captor, town, natives } = setup();
            for (const e of natives) e.hp = 0;
            ai.entities = ai.entities.filter((e) => e.isAlive());
            const garrison = people(ai, captor, 3, 'soldier');
            for (const g of garrison) {
                g.x = town.centerX + 0.5;
                g.y = town.centerY + 2;
            }
            town.population = 0;
            ai._rebuildSpatialHash();
            withRandom(() => ai.step(0.05), 0.99);
            assert.ok(ai.villages.includes(town) && town.kingdomId === captor.kingdomId, 'taken by its garrison');
            const held = garrison.filter((g) => g.villageId === town.id);
            assert.ok(held.length >= 2 && held.every((g) => g.occupierKingdomId === captor.kingdomId), 'the garrison is marked as the captor\'s');
            assert.ok(garrison.filter((g) => g.villageId !== town.id).every((g) => g.occupierKingdomId == null || g.id === town.governorId));
            assert.ok(town.unrest < OCCUPATION_UNREST / 2);
        }
        {
            // The mark survives a save.
            const { w, ai, captor, town, natives } = setup();
            ai._conquerVillage(town, captor, natives);
            const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
            const ai2 = reload(save);
            const t2 = ai2.villages[ai.villages.indexOf(town)];
            const g2 = ai2.entityMap.get(t2.governorId);
            assert.equal(g2.occupierKingdomId, t2.kingdomId);
            assert.ok(ai2.entities.filter((e) => e.villageId === t2.id && e.id !== g2.id).every((e) => e.occupierKingdomId == null));
            const bad = JSON.parse(JSON.stringify(save));
            bad.entities[0].occupierKingdomId = 'x';
            const { w: w3, ai: ai3 } = flatWorld(60);
            assert.throws(() => SaveManager.deserialize(engine(w3, ai3), bad), /Corrupt save/);
        }
    });

    test('T4 visibility: every new event and inspector key exists in en, vi and it; a state day is a sim-second', () => {
        assert.equal(STATE_DAY_SECONDS, 1);
        const keys = ['event.government', 'event.reform', 'event.uprising', 'event.governor',
            'insp.government', 'insp.treasury', 'insp.unrest', 'insp.unpaid', 'insp.governor',
            ...Object.keys(GOVERNMENTS).map((g) => `gov.${g}`)];
        for (const lang of ['en', 'vi', 'it']) {
            for (const k of keys) assert.ok(typeof DICTIONARY[lang][k] === 'string' && DICTIONARY[lang][k].length > 0, `${lang}: ${k}`);
        }
    });
}
