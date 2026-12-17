// Civ-intelligence Task 6: citizens with independent minds — loyalty to their ruler (decree fit, hunger,
// tax, kin lost in war, ruler, unrest, festivals) driving defiance, emigration, rebellions, uprisings,
// coups and colonist choice; personal goals formed by era and pursued through job claims; a small
// social memory (affinity ring) for marriage and parents escorting their children to shelter; T5+
// protests against decrees that ignore the town's needs; persistence and visibility. Registered from
// runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity, EntityState } from '../js/entity.js';
import { Village } from '../js/village.js';
import { Building, BuildingType } from '../js/building.js';
import { SaveManager } from '../js/saveManager.js';
import { DICTIONARY } from '../js/i18n.js';
import { setSimRandomOverride } from '../js/simContext.js';
import { MacroAction, defianceChance, LOYALTY_DEFAULT, LOYALTY_DEFY } from '../js/rlBrain.js';
import {
    loyaltyTarget, LOYALTY_REBEL, LOYALTY_EMIGRATE, LOYALTY_CONQUERED, KIN_WAR_GRIEF, MIND_WINDOW, AFFINITY_SLOTS,
    GOAL_KINDS, GOAL_ERA, goalWeights, GOAL_JOB_KINDS, addAffinity, affinityOf, decreeClashesNeeds, PROTEST_WISDOM,
} from '../js/mind.js';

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
    w.getNightFactor = () => 0;
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, v, pop = 10, era = 1) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.population = pop;
    v.resources.food = 300;
    v.techLevel = era;
    return v;
}

/** `n` calm adult citizens of `v` with the given role. */
function people(ai, v, n, role = 'worker') {
    const out = [];
    for (let i = 0; i < n; i++) {
        const e = new Entity(v.race, v.centerX + (i % 4) * 0.5, v.centerY + 1 + Math.floor(i / 4) * 0.5, v.id);
        e.age = e.maxAge * 0.3;
        e.role = role;
        e.hunger = 0;
        e.personality = null;
        ai._registerEntity(e);
        out.push(e);
    }
    return out;
}

function withRandom(fn, value = 0.5) {
    setSimRandomOverride(typeof value === 'function' ? value : () => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

function lcg(seed) {
    let x = seed >>> 0;
    return () => {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        return x / 4294967296;
    };
}

const eventKeys = (w) => w.majorEvents.concat(w.activityEvents).map((e) => e.textKey);
const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });
const membersOf = (ai, v) => ai.entities.filter((e) => e.villageId === v.id && e.isAlive());
/** Runs `n` mind windows of citizen `e` (the mind clock forced due each time). */
function minds(ai, v, e, n, rnd = 0.99) {
    withRandom(() => {
        for (let i = 0; i < n; i++) {
            e.mind.timer = 0;
            e._mindTick(0.05, ai, v);
        }
    }, rnd);
}

export default function register(test) {
    test('T6 loyalty: the target answers decree fit, hunger, tax, ruler, unrest; loyalty drifts there each mind window', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w));
        const [e] = people(ai, v, 1);
        v.activeDecree = 'expand_realm';
        v.taxRate = 'normal';
        v.leaderRating = 5.5;
        v.unrest = 0;
        assert.equal(e.loyalty, LOYALTY_DEFAULT, 'a citizen is born moderately loyal');
        const base = loyaltyTarget(e, v);
        const vary = (fn) => {
            const saved = { decree: v.activeDecree, tax: v.taxRate, rating: v.leaderRating, unrest: v.unrest, hunger: e.hunger, p: e.personality };
            fn();
            const t = loyaltyTarget(e, v);
            Object.assign(v, { activeDecree: saved.decree, taxRate: saved.tax, leaderRating: saved.rating, unrest: saved.unrest });
            e.hunger = saved.hunger;
            e.personality = saved.p;
            return t;
        };
        assert.ok(vary(() => { e.personality = 'pacifist'; v.activeDecree = 'total_war'; }) < vary(() => { e.personality = 'pacifist'; }) - 15, 'a decree that clashes with the personality');
        assert.ok(vary(() => { e.hunger = 90; }) < base - 10, 'hunger');
        assert.ok(vary(() => { v.taxRate = 'high'; }) < base - 5, 'high tax');
        assert.ok(vary(() => { v.taxRate = 'low'; }) > base, 'low tax');
        assert.ok(vary(() => { v.leaderRating = 2; }) < base - 5, 'a poor ruler');
        assert.ok(vary(() => { v.leaderRating = 9; }) > base + 5, 'a fine ruler');
        assert.ok(vary(() => { v.unrest = 80; }) < base - 20, 'occupation unrest');
        // The captor's own men do not share the locals' grievance.
        e.occupierKingdomId = 99;
        v.kingdomId = 99;
        assert.ok(vary(() => { v.unrest = 80; }) >= base, 'an occupier is not stirred by unrest');
        e.occupierKingdomId = null;
        v.kingdomId = v.id;

        // Drift: hungry under a bad ruler and high tax, loyalty falls window by window.
        e.hunger = 90;
        v.taxRate = 'high';
        v.leaderRating = 2;
        const seen = [e.loyalty];
        for (let i = 0; i < 12; i++) {
            minds(ai, v, e, 1);
            e.hunger = 90;
            seen.push(e.loyalty);
        }
        assert.ok(seen.every((x, i) => i === 0 || x <= seen[i - 1]), `monotone ${seen}`);
        assert.ok(seen[12] < LOYALTY_DEFY, `falls below the defiance line: ${seen[12]}`);
        assert.ok(Number.isInteger(e.loyalty) && e.loyalty >= 0 && e.loyalty <= 100, 'one byte');
        // Fed, a fine ruler, low tax: it recovers.
        e.hunger = 0;
        v.taxRate = 'low';
        v.leaderRating = 9;
        const low = e.loyalty;
        minds(ai, v, e, 6);
        assert.ok(e.loyalty > low + 10, `recovers ${low} → ${e.loyalty}`);
        // The mind runs on its own clock: one window per MIND_WINDOW seconds, not every tick.
        const before = e.mind.windows;
        withRandom(() => {
            e.mind.timer = MIND_WINDOW;
            for (let i = 0; i < 20; i++) e._mindTick(0.05, ai, v);
        }, 0.99);
        assert.equal(e.mind.windows, before, 'no window within one second');
    });

    test('T6 loyalty: a kin killed in war grieves the family (loyalty falls) and may swear vengeance; a festival lifts it', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 3);
        const foe = addVillage(ai, new Village('orc', 80, 80, w), 10, 3);
        ai._setKingdomRelation(v.kingdomId, foe.kingdomId, 'war');
        const [father, mother, son, stranger] = people(ai, v, 4);
        son.parentIds = [father.id, mother.id];
        father.spouseId = mother.id;
        mother.spouseId = father.id;
        const L0 = father.loyalty;
        son.lastHitVillageId = foe.id;
        ai._recordWarDeath(son);
        for (const k of [father, mother]) {
            assert.equal(k.mind.grief, 1, 'kin grief recorded');
            minds(ai, v, k, 1);
            assert.ok(k.loyalty <= L0 - KIN_WAR_GRIEF + 3, `${k.loyalty} vs ${L0}`);
            assert.equal(k.goal?.kind, 'avenge', 'vengeance sworn');
            assert.equal(k.goal.target, foe.kingdomId, 'against the killers');
        }
        assert.equal(stranger.mind.grief, 0, 'no grief for a stranger');
        // Vengeance is against the killers' kingdom only: a wolf, a third people or a patrol does not count.
        const third = addVillage(ai, new Village('elf', 80, 20, w), 10, 3);
        const [wolf] = [new Entity('wolf', 40, 40, null)];
        ai._registerEntity(wolf);
        const [elf] = people(ai, third, 1);
        const [orc] = people(ai, foe, 1);
        father.awardKill(wolf, ai);
        father.awardKill(elf, ai);
        father._goalAct('job', 1, 'patrol');
        assert.equal(father.goal.progress, 0, 'no vengeance on a wolf, a stranger people or a patrol');
        father.awardKill(orc, ai);
        assert.ok(father.goal.progress > 0.3, `an enemy of the killers' kingdom slain: ${father.goal.progress}`);
        // A festival brings joy at the next window.
        const s0 = stranger.loyalty;
        stranger.mind.joy = 1;
        minds(ai, v, stranger, 1);
        assert.ok(stranger.loyalty > s0 + 3, `festival ${s0} → ${stranger.loyalty}`);
    });

    test('T3/T6 an old-age death is no war death, even when a foe last hurt the man: no ledger, stability or vengeance', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 3);
        const foe = addVillage(ai, new Village('orc', 80, 80, w), 10, 3);
        ai._setKingdomRelation(v.kingdomId, foe.kingdomId, 'war');
        v.stability = 60;
        const [father, son] = people(ai, v, 2);
        son.parentIds = [father.id];
        son.lastHitVillageId = foe.id;
        son.age = son.maxAge; // died of old age (entity.js sets dead at age >= maxAge)
        ai._recordWarDeath(son);
        const w0 = ai._warLedger(v.kingdomId, foe.kingdomId);
        assert.deepEqual(w0.deaths, [0, 0], 'not booked in the war ledger');
        assert.equal(w0.score, 0, 'the war score does not swing');
        assert.equal(v.stability, 60, 'the town is not shaken');
        assert.equal(father.mind.grief, 0, 'no war grief');
        assert.notEqual(father.goal?.kind, 'avenge', 'no vengeance sworn');
        // The same man struck down before his time still counts.
        son.age = son.maxAge * 0.5;
        ai._recordWarDeath(son);
        const w1 = ai._warLedger(v.kingdomId, foe.kingdomId);
        assert.equal(w1.deaths[0] + w1.deaths[1], 1, 'a war death is booked');
        assert.equal(father.mind.grief, 1);
    });

    test('T6 defiance scales with low loyalty: a disloyal T5 citizen may defy any decree; the loyal draw no dice', () => {
        const lazy = (loyalty) => ({ personality: 'lazy', loyalty });
        assert.ok(defianceChance(lazy(10), 'expand_realm') > defianceChance(lazy(LOYALTY_DEFAULT), 'expand_realm'));
        assert.ok(defianceChance(lazy(95), 'expand_realm') < defianceChance(lazy(LOYALTY_DEFAULT), 'expand_realm'));
        assert.equal(defianceChance({ personality: 'pacifist', loyalty: LOYALTY_DEFAULT }, 'total_war'), 1);
        assert.equal(defianceChance({ personality: null, loyalty: 80 }, 'expand_realm'), 0, 'no clash, loyal: never');
        assert.ok(defianceChance({ personality: null, loyalty: 5 }, 'expand_realm') > 0.3, 'no clash, disloyal: often');
        assert.equal(defianceChance({ personality: null, loyalty: LOYALTY_DEFY }, 'expand_realm'), 0);

        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 5);
        const [e] = people(ai, v, 1);
        e.loyalty = 5;
        assert.equal(withRandom(() => e._rlDecreeFit('golden_renaissance', 5), 0.0), 0, 'a disloyal citizen defies even a clash-free decree');
        assert.equal(withRandom(() => e._rlDecreeFit('golden_renaissance', 4), 0.0), 1, 'never before T5');
        e.loyalty = 80;
        let draws = 0;
        assert.equal(withRandom(() => e._rlDecreeFit('golden_renaissance', 6), () => {
            draws++;
            return 0;
        }), 1);
        assert.equal(draws, 0, 'no dice when the chance is 0 (determinism of the unaffected paths)');
    });

    test('T6 emigration: a deeply disloyal citizen leaves for a friendlier town of its race (an event); never to a foreign people', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 3);
        const calm = addVillage(ai, new Village('human', 60, 30, w), 6, 3);
        const elf = addVillage(ai, new Village('elf', 30, 60, w), 6, 3);
        v.stability = 20;
        calm.stability = 80;
        calm.maxPop = 30;
        elf.stability = 95;
        const [e, loyal] = people(ai, v, 2);
        e.loyalty = LOYALTY_EMIGRATE - 5;
        loyal.loyalty = 70;
        v.leaderRating = 2;
        v.taxRate = 'high';
        e.hunger = 80;
        minds(ai, v, loyal, 3, 0.0);
        assert.equal(loyal.villageId, v.id, 'the loyal stay');
        minds(ai, v, e, 1, 0.0);
        assert.equal(e.villageId, calm.id, 'moved to the calmer town of its race');
        assert.ok(e.loyalty >= LOYALTY_DEFAULT - 10, 'a fresh start');
        assert.ok(eventKeys(w).includes('event.emigration'));
        assert.deepEqual(ai.checkInvariants(), []);
        // With no town of its own people to go to, it stays.
        const { w: w2, ai: ai2 } = flatWorld();
        const v2 = addVillage(ai2, new Village('human', 30, 30, w2), 10, 3);
        addVillage(ai2, new Village('elf', 60, 30, w2), 6, 3).stability = 95;
        v2.stability = 10;
        const [lonely] = people(ai2, v2, 1);
        lonely.loyalty = 0;
        minds(ai2, v2, lonely, 3, 0.0);
        assert.equal(lonely.villageId, v2.id);
    });

    test('T6 emigration goes by the citizen\'s own race: a conquered elf in an orc-held town leaves for an elf town, not deeper into the orc realm', () => {
        const { w, ai } = flatWorld();
        const held = addVillage(ai, new Village('orc', 30, 30, w), 10, 3); // the province took its captor's race
        held.formerKingdomId = 999;
        held.stability = 10;
        const orcTown = addVillage(ai, new Village('orc', 60, 30, w), 6, 3);
        const elfTown = addVillage(ai, new Village('elf', 30, 70, w), 6, 3);
        orcTown.stability = 95;
        orcTown.maxPop = 30;
        elfTown.stability = 70;
        elfTown.maxPop = 30;
        const e = new Entity('elf', held.centerX, held.centerY + 1, held.id);
        e.age = e.maxAge * 0.3;
        e.role = 'worker';
        e.hunger = 0;
        e.personality = null;
        ai._registerEntity(e);
        e.loyalty = 0;
        minds(ai, held, e, 1, 0.0);
        assert.equal(e.villageId, elfTown.id, 'to its own people');
        // An orc of that town (no conquered local) would go to the orc town.
        const [orc] = people(ai, held, 1);
        orc.loyalty = 0;
        minds(ai, held, orc, 1, 0.0);
        assert.equal(orc.villageId, orcTown.id);
        assert.deepEqual(ai.checkInvariants(), []);
    });

    test('T6 rebels and uprisings by loyalty: the least loyal defect; only the disloyal rise and the loyal locals stay', () => {
        const { w, ai } = flatWorld(80);
        const capital = addVillage(ai, new Village('human', 40, 40, w), 12);
        capital.stability = 5;
        const members = people(ai, capital, 12);
        members.forEach((m, i) => { m.loyalty = 60 + i; });
        const [x, y, z] = [members[7], members[3], members[10]];
        x.loyalty = 5;
        y.loyalty = 12;
        z.loyalty = 20;
        withRandom(() => ai._tryRebellion(capital, membersOf(ai, capital), 1), 0.0);
        const rebels = ai.villages.find((v) => v !== capital);
        assert.ok(rebels, 'rebel village founded');
        assert.deepEqual(membersOf(ai, rebels).map((m) => m.id).sort(), [x.id, y.id, z.id].sort(), 'the three least loyal defect');
        // An ambitious malcontent edges out an equally disloyal one.
        const pick = ai._rebelParticipants(capital, [members[0], members[1]].map((m, i) => Object.assign(m, { loyalty: 30, personality: i ? 'ambitious' : 'kind' })), 1);
        assert.equal(pick[0], members[1]);

        // Uprising: locals are disloyal to the captor; one won over by it (loyal) neither rises nor leaves.
        const { w: w2, ai: ai2 } = flatWorld();
        const captor = addVillage(ai2, new Village('orc', 15, 15, w2), 12);
        people(ai2, captor, 6);
        const elves = addVillage(ai2, new Village('elf', 15, 100, w2));
        people(ai2, elves, 3);
        const town = addVillage(ai2, new Village('elf', 100, 100, w2), 8);
        town.kingdomId = elves.kingdomId;
        town.kingdomName = elves.kingdomName;
        town.isCapital = false;
        const locals = people(ai2, town, 8);
        ai2._setKingdomRelation(captor.kingdomId, elves.kingdomId, 'war');
        ai2._conquerVillage(town, captor, membersOf(ai2, town));
        assert.ok(locals.every((m) => m.loyalty <= LOYALTY_CONQUERED), 'the conquered owe the captor nothing');
        const collaborator = locals[2];
        collaborator.loyalty = 80;
        town.unrest = 100;
        withRandom(() => ai2._stateDay(town, membersOf(ai2, town)), 0.0);
        assert.equal(town.kingdomId, elves.kingdomId, 'the uprising succeeds');
        assert.equal(collaborator.villageId, town.id, 'the collaborator stays in town');
        assert.notEqual(town.leaderId, collaborator.id, 'but is not crowned by the rebels');
        assert.deepEqual(ai2.checkInvariants(), []);
        // Nobody disloyal: no uprising.
        const { w: w3, ai: ai3 } = flatWorld();
        const c3 = addVillage(ai3, new Village('orc', 15, 15, w3), 12);
        people(ai3, c3, 6);
        const e3 = addVillage(ai3, new Village('elf', 15, 100, w3));
        people(ai3, e3, 3);
        const t3 = addVillage(ai3, new Village('elf', 100, 100, w3), 8);
        t3.kingdomId = e3.kingdomId;
        t3.isCapital = false;
        people(ai3, t3, 6);
        ai3._setKingdomRelation(c3.kingdomId, e3.kingdomId, 'war');
        ai3._conquerVillage(t3, c3, membersOf(ai3, t3));
        for (const m of membersOf(ai3, t3)) m.loyalty = 90;
        // A child of the province (children follow the grown rebels, they never start an uprising).
        const kid = people(ai3, t3, 1)[0];
        kid.age = kid.maxAge * 0.05;
        assert.ok(kid.isChild());
        assert.deepEqual(ai3._rebelParticipants(t3, membersOf(ai3, t3), Infinity, t3.kingdomId).map((m) => m.id), [], 'no grown rebel, no rebels');
        t3.unrest = 100;
        withRandom(() => ai3._stateDay(t3, membersOf(ai3, t3)), 0.0);
        assert.equal(t3.kingdomId, c3.kingdomId, 'a contented province does not rise');
    });

    test('T6 coups need malcontents: the disloyal raise the odds and the usurper is the one seeking the throne', () => {
        const setup = (loyalty) => {
            const { w, ai } = flatWorld(60);
            const v = addVillage(ai, new Village('orc', 30, 30, w), 8, 5);
            v.government = 'warlord';
            const folk = people(ai, v, 8);
            const king = folk[0];
            king.role = 'leader';
            v.leaderId = king.id;
            Object.assign(king.leaderStats, { stewardship: 5, wisdom: 5, warfare: 5, diplomacy: 5 });
            for (const m of folk.slice(1)) m.loyalty = loyalty;
            const claimant = folk[5];
            claimant.caste = 'noble';
            claimant.goal = { kind: 'throne', progress: 0.9 };
            v.stability = 10;
            ai._rebuildSpatialHash();
            return { w, ai, v, king, claimant, folk };
        };
        const angry = setup(10);
        const happy = setup(90);
        const odds = (s) => s.ai._coupChance(s.v, membersOf(s.ai, s.v), s.king);
        assert.ok(odds(angry) >= 3.5 * odds(happy), `malcontents back a coup: ${odds(angry)} vs ${odds(happy)}`);
        withRandom(() => angry.ai.step(0.05), 0.0);
        assert.ok(eventKeys(angry.w).includes('event.coup'));
        assert.equal(angry.v.leaderId, angry.claimant.id, 'the throne-seeker seizes power');
        minds(angry.ai, angry.v, angry.claimant, 1);
        assert.equal(angry.claimant.goal, null, 'crowned: the goal is fulfilled');
        assert.ok(eventKeys(angry.w).includes('event.goalThrone'));
    });

    test('T6 colonists: the least loyal and most ambitious sail, the would-be founder first (and leads the colony)', () => {
        const { w, ai } = flatWorld(80);
        const home = addVillage(ai, new Village('human', 20, 40, w), 12, 3);
        home.resources.wood = 40;
        home.resources.food = 60;
        const folk = people(ai, home, 12);
        folk[0].role = 'leader';
        for (const m of folk) m.loyalty = 80;
        const founder = folk[9];
        founder.goal = { kind: 'found_colony', progress: 1 };
        const malcontents = [folk[10], folk[11], folk[8], folk[7]];
        malcontents.forEach((m) => { m.loyalty = 10; });
        withRandom(() => ai._tryOverseasColonization(), 0.5);
        const colony = ai.villages.find((v) => v !== home);
        assert.ok(colony, 'an overland convoy founded a colony');
        const settlers = membersOf(ai, colony);
        assert.ok(settlers.includes(founder), 'the founder goes');
        for (const m of malcontents) assert.ok(settlers.includes(m), 'the malcontents go');
        assert.equal(colony.leaderId, founder.id, 'the founder leads the colony');
        assert.equal(founder.goal, null, 'goal fulfilled');
        assert.ok(eventKeys(w).includes('event.goalColony'));
    });

    test('T6 a would-be founder of a crowded town calls the expedition itself and leads it (preconditions and the colonizing pace kept)', () => {
        const setup = ({ crowded = true, food = 60 } = {}) => {
            const { w, ai } = flatWorld(80);
            const home = addVillage(ai, new Village('human', 20, 40, w), 12, 3);
            home.maxPop = crowded ? 13 : 40;
            home.resources.wood = 40;
            home.resources.food = food;
            const folk = people(ai, home, 12);
            folk[0].role = 'leader';
            home.leaderId = folk[0].id;
            for (const m of folk) m.loyalty = 80;
            const founder = folk[6];
            founder.goal = { kind: 'found_colony', progress: 1 };
            return { w, ai, home, founder, folk };
        };
        // Crowded, ready, supplied: its own mind window launches the convoy; it leads the colony.
        const a = setup();
        minds(a.ai, a.home, a.founder, 1, 0.5);
        const colony = a.ai.villages.find((v) => v !== a.home);
        assert.ok(colony, 'the founder set out without waiting for the realm');
        assert.equal(colony.leaderId, a.founder.id, 'and leads the colony');
        assert.ok(eventKeys(a.w).includes('event.goalColony'));
        // Not crowded: the founder keeps waiting.
        const b = setup({ crowded: false });
        minds(b.ai, b.home, b.founder, 1, 0.5);
        assert.equal(b.ai.villages.length, 1, 'no crowding, no call');
        // The colony preconditions still hold: no food for the road, no convoy.
        const c = setup({ food: 5 });
        minds(c.ai, c.home, c.founder, 1, 0.5);
        assert.equal(c.ai.villages.length, 1, 'no supplies, no convoy');
        // The town's colonizing pace: a second founder of the same town waits out the pace.
        const d = setup({ food: 5 });
        minds(d.ai, d.home, d.founder, 1, 0.5);
        d.home.resources.food = 60;
        const second = d.folk[7];
        second.goal = { kind: 'found_colony', progress: 1 };
        minds(d.ai, d.home, second, 1, 0.5);
        assert.equal(d.ai.villages.length, 1, 'one call per town per colonizing period');
        d.w.tickCount += 20 * 12;
        minds(d.ai, d.home, second, 1, 0.5);
        assert.equal(d.ai.villages.length, 2, 'the next period it may go');
    });

    test('T6 goals form in adulthood by era: survival at T1, careers from T3, political goals from T5 (nobles may seek the throne)', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 1);
        const [e] = people(ai, v, 1);
        const kinds = (era) => Object.entries(goalWeights(e, v, era)).filter(([, wgt]) => wgt > 0).map(([k]) => k);
        for (const k of kinds(1)) assert.equal(GOAL_ERA[k], 1, `T1 offers only survival goals, not ${k}`);
        assert.ok(kinds(1).includes('provide'));
        assert.ok(kinds(3).includes('master') && kinds(3).includes('found_colony'), 'careers at T3');
        assert.ok(!kinds(4).includes('rise'), 'no politics before T5');
        assert.ok(kinds(5).includes('rise'), 'political goals at T5');
        assert.ok(!kinds(6).includes('throne'), 'only a noble seeks the throne');
        e.caste = 'noble';
        e.personality = 'ambitious';
        assert.ok(kinds(6).includes('throne'));
        assert.ok(!kinds(6).includes('rise'), 'already noble');
        for (const k of GOAL_KINDS) assert.ok(GOAL_ERA[k] >= 1 && GOAL_ERA[k] <= 6);
        // Formation in the mind window: an adult forms one, a child does not.
        e.caste = 'worker';
        e.personality = null;
        v.techLevel = 5;
        minds(ai, v, e, 4, 0.1);
        assert.ok(e.goal && GOAL_KINDS.includes(e.goal.kind) && e.goal.progress === 0, `goal ${JSON.stringify(e.goal)}`);
        assert.ok(GOAL_ERA[e.goal.kind] <= 5);
        const kid = new Entity('human', 31, 31, v.id);
        kid.age = 0;
        ai._registerEntity(kid);
        minds(ai, v, kid, 4, 0.1);
        assert.equal(kid.goal, null, 'children have no goal yet');
        // T1 village: a goal from the survival kinds only.
        const { w: w1, ai: ai1 } = flatWorld();
        const v1 = addVillage(ai1, new Village('human', 30, 30, w1), 10, 1);
        for (const c of people(ai1, v1, 12)) {
            minds(ai1, v1, c, 3, lcg(c.id));
            if (c.goal) assert.equal(GOAL_ERA[c.goal.kind], 1, c.goal.kind);
        }
    });

    test('T6 SELF_PURSUIT chases the goal through job claims instead of leisure; completion rewards and announces', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 5);
        v.activeDecree = 'expand_realm';
        const [e] = people(ai, v, 1);
        e.profession = 'farmer';
        e.goal = { kind: 'relic', progress: 0 };
        v.taskBoard = [
            { id: 1, kind: 'farm', x: 32, y: 32, priority: 80, assigneeId: null, resourceType: 'food' },
            { id: 2, kind: 'smith', x: 40, y: 34, priority: 60, assigneeId: null, buildingId: null },
        ];
        assert.ok(GOAL_JOB_KINDS.relic.includes('smith'));
        e.rl.action = MacroAction.SELF_PURSUIT;
        e.state = EntityState.IDLE;
        e.stateTimer = 0;
        withRandom(() => e._stateIdle(0.05, ai, v), 0.0); // 0.0 would win every leisure roll
        assert.equal(v.taskBoard[1].assigneeId, e.id, 'the would-be relic smith claims the forge');
        assert.equal(v.taskBoard[0].assigneeId, null);
        // Without a goal the old free-will path stays (no board job taken on a leisure roll).
        const [f] = people(ai, v, 1);
        f.goal = null;
        f.rl.action = MacroAction.SELF_PURSUIT;
        v.taskBoard.forEach((j) => { j.assigneeId = null; });
        withRandom(() => f._stateIdle(0.05, ai, v), 0.0);
        assert.ok(v.taskBoard.every((j) => j.assigneeId !== f.id), 'no goal: leisure as before');

        // Progress through the work itself; at 1 the goal completes in the next mind window.
        const m = people(ai, v, 1)[0];
        m.goal = { kind: 'master', progress: 0 };
        m.skillLevel = 4;
        m.skillXp = 100;
        m.gainSkillXp(4);
        assert.ok(m.goal.progress > 0.9 && m.goal.progress < 1);
        m.gainSkillXp(30);
        assert.equal(m.skillLevel, 5);
        assert.equal(m.goal.progress, 1);
        minds(ai, v, m, 1);
        assert.equal(m.goal, null, 'completed');
        assert.equal(m.rl.goalDone, true, 'intrinsic reward pending');
        assert.ok(m._rlIntrinsic() >= 1, 'completion pays an intrinsic reward');
        assert.ok(eventKeys(w).includes('event.goalMaster'));
        // A relic goal forges the relic; a rise goal ennobles.
        const r = people(ai, v, 1)[0];
        r.goal = { kind: 'relic', progress: 1 };
        minds(ai, v, r, 1);
        assert.ok(r.relic, 'relic forged');
        const n = people(ai, v, 1)[0];
        n.goal = { kind: 'rise', progress: 1 };
        minds(ai, v, n, 1);
        assert.equal(n.caste, 'noble');
        assert.ok(eventKeys(w).includes('event.goalNoble'));
    });

    test('T6 social memory: a ring of 4 fed by work, kin and combat; marriage picks the highest affinity, not the first single', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 2);
        v.maxPop = 2; // no births
        const [a, b1, b2, b3] = people(ai, v, 4);
        a.gender = 'm';
        for (const o of [b1, b2, b3]) o.gender = 'f';
        for (let i = 0; i < 6; i++) addAffinity(a, 1000 + i, 5 + i);
        assert.equal(a.affinity.length, AFFINITY_SLOTS, 'fixed size');
        assert.equal(affinityOf(a, 1000), 0, 'the weakest bond was forgotten');
        addAffinity(a, b3.id, 40);
        addAffinity(b3, a.id, 30);
        assert.equal(affinityOf(a, b3.id), 40);
        ai._updateFamilies();
        assert.equal(a.spouseId, b3.id, 'married the one he is closest to');
        assert.ok(affinityOf(a, b3.id) > 40, 'marriage deepens the bond');

        // Never kin: a widowed father does not marry his daughter, nor a brother his sister, however close.
        const { w: wk, ai: aik } = flatWorld();
        const vk = addVillage(aik, new Village('human', 30, 30, wk), 10, 2);
        vk.maxPop = 2;
        const [father, daughter, sister, stranger] = people(aik, vk, 4);
        father.gender = 'm';
        daughter.gender = 'f';
        sister.gender = 'f';
        stranger.gender = 'f';
        daughter.parentIds = [father.id, 99999];
        sister.parentIds = [77777, 88888];
        father.parentIds = [77777, 88888];
        for (const kin of [daughter, sister]) {
            addAffinity(father, kin.id, 80);
            addAffinity(kin, father.id, 80);
        }
        aik._updateFamilies();
        assert.notEqual(father.spouseId, daughter.id, 'a father never marries his daughter');
        assert.notEqual(father.spouseId, sister.id, 'nor his sister');
        assert.equal(father.spouseId, stranger.id, 'he marries the stranger');
        // Only kin left: no marriage at all.
        const { w: wk2, ai: aik2 } = flatWorld();
        const vk2 = addVillage(aik2, new Village('human', 30, 30, wk2), 10, 2);
        vk2.maxPop = 2;
        const [mum, son] = people(aik2, vk2, 2);
        mum.gender = 'f';
        son.gender = 'm';
        son.parentIds = [mum.id];
        aik2._updateFamilies();
        assert.equal(mum.spouseId, null, 'a mother never marries her son');
        assert.equal(son.spouseId, null);

        // Shared work feeds the ring at the mind window (no O(n²): only those within reach).
        const { w: w2, ai: ai2 } = flatWorld();
        const v2 = addVillage(ai2, new Village('human', 30, 30, w2), 10, 2);
        const [p, q] = people(ai2, v2, 2);
        const far = people(ai2, v2, 1)[0];
        far.x += 30;
        p.state = EntityState.GATHER;
        q.state = EntityState.GATHER;
        far.state = EntityState.GATHER;
        ai2._rebuildSpatialHash();
        minds(ai2, v2, p, 2);
        assert.ok(affinityOf(p, q.id) > 0, 'worked side by side');
        assert.equal(affinityOf(p, far.id), 0);
        // Fighting side by side counts more.
        p.state = EntityState.DEFEND;
        q.state = EntityState.DEFEND;
        const before = affinityOf(p, q.id);
        minds(ai2, v2, p, 1);
        assert.ok(affinityOf(p, q.id) - before >= 4, 'combat help');
    });

    test('T6 parents escort their child to shelter when a monster comes', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 2);
        v.buildings.push(new Building(BuildingType.HOUSE, 20, 30, v.id, true));
        const [mum, stranger] = people(ai, v, 2);
        const child = new Entity('human', 38, 30, v.id);
        child.age = 1;
        child.parentIds = [mum.id];
        ai._registerEntity(child);
        mum.x = 33;
        mum.y = 30;
        stranger.x = 34;
        stranger.y = 31;
        const wolf = new Entity('wolf', 41, 30, null);
        ai._registerEntity(wolf);
        ai._rebuildSpatialHash();
        withRandom(() => child._decideCitizen(0.05, ai), 0.99);
        assert.equal(child.memory.restReason, 'shelter');
        assert.equal(mum.memory.escortChildId, child.id, 'the parent is called');
        assert.equal(stranger.memory.escortChildId ?? null, null, 'not a stranger');
        const d0 = Math.hypot(mum.x - child.x, mum.y - child.y);
        withRandom(() => {
            for (let i = 0; i < 20; i++) mum._decideCitizen(0.05, ai);
        }, 0.99);
        assert.equal(mum.memory.intent, 'escort');
        const d1 = Math.hypot(mum.x - child.x, mum.y - child.y);
        assert.ok(d1 < d0 || mum.memory.restReason === 'shelter', `goes to the child: ${d0.toFixed(2)} → ${d1.toFixed(2)}`);
        // Next to the child, the parent shelters with it.
        mum.x = child.x + 0.5;
        mum.y = child.y;
        withRandom(() => mum._decideCitizen(0.05, ai), 0.99);
        assert.equal(mum.state, EntityState.REST);
        assert.equal(mum.memory.restReason, 'shelter');
    });

    test('T6 opinion: at T5+ a wise malcontent protests a decree that ignores the town\'s needs (stability falls)', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 5);
        v.population = 10;
        v.resources.food = 2; // famine
        v.activeDecree = 'total_war';
        assert.equal(decreeClashesNeeds(v), true);
        v.activeDecree = 'survive_famine';
        assert.equal(decreeClashesNeeds(v), false);
        // A war decree for a town on the brink ignores its needs too; a fed, steady town's does not.
        v.resources.food = 300;
        v.activeDecree = 'total_war';
        v.stability = 20;
        assert.equal(decreeClashesNeeds(v), true);
        v.stability = 60;
        assert.equal(decreeClashesNeeds(v), false);
        v.resources.food = 2;
        const [sage, fool, loyalist] = people(ai, v, 3);
        sage.leaderStats.wisdom = PROTEST_WISDOM + 1;
        fool.leaderStats.wisdom = 2;
        loyalist.leaderStats.wisdom = 9;
        for (const e of [sage, fool]) e.loyalty = 10;
        loyalist.loyalty = 90;
        v.stability = 60;
        minds(ai, v, fool, 2, 0.0);
        minds(ai, v, loyalist, 2, 0.0);
        assert.ok(!eventKeys(w).includes('event.protest'), 'neither the unwise nor the loyal protest');
        minds(ai, v, sage, 1, 0.0);
        assert.ok(eventKeys(w).includes('event.protest'));
        assert.ok(v.stability < 60);
        // Not before T5.
        const { w: w4, ai: ai4 } = flatWorld();
        const v4 = addVillage(ai4, new Village('human', 30, 30, w4), 10, 4);
        v4.resources.food = 2;
        v4.activeDecree = 'total_war';
        const [s4] = people(ai4, v4, 1);
        s4.leaderStats.wisdom = 10;
        s4.loyalty = 5;
        minds(ai4, v4, s4, 2, 0.0);
        assert.ok(!eventKeys(w4).includes('event.protest'));
    });

    test('T6 save: loyalty, goal and the affinity ring round-trip (one byte, remapped ids); malformed values are rejected; old saves default', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 5);
        const [a, b, c] = people(ai, v, 3);
        a.loyalty = 17;
        a.goal = { kind: 'avenge', progress: 0.42, target: v.kingdomId };
        addAffinity(a, b.id, 33);
        addAffinity(a, c.id, 7);
        addAffinity(a, 987654, 50); // gone from the world: dropped on load
        b.goal = { kind: 'master', progress: 0.1 };
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const sa = save.entities.find((e) => e.name === a.name);
        assert.equal(sa.loyalty, 17);
        const { w: w2, ai: ai2 } = flatWorld(60);
        SaveManager.deserialize(engine(w2, ai2), JSON.parse(JSON.stringify(save)));
        const byName = (n) => ai2.entities.find((e) => e.name === n);
        const a2 = byName(a.name);
        assert.equal(a2.loyalty, 17);
        assert.equal(a2.goal.kind, 'avenge');
        assert.equal(a2.goal.progress, 0.42);
        assert.equal(a2.goal.target, ai2.villages[0].kingdomId, 'the avenged kingdom remapped');
        assert.equal(affinityOf(a2, byName(b.name).id), 33);
        assert.equal(affinityOf(a2, byName(c.name).id), 7);
        assert.equal(a2.affinity.length, 2);
        assert.deepEqual(byName(b.name).goal, { kind: 'master', progress: 0.1 });
        assert.equal(byName(c.name).goal, null);

        // Old saves (no mind fields) load with the defaults.
        const old = JSON.parse(JSON.stringify(save));
        for (const se of old.entities) {
            delete se.loyalty;
            delete se.goal;
            delete se.affinity;
        }
        const { w: w3, ai: ai3 } = flatWorld(60);
        SaveManager.deserialize(engine(w3, ai3), old);
        assert.ok(ai3.entities.every((e) => e.loyalty === LOYALTY_DEFAULT && e.goal === null && e.affinity.length === 0));

        const ia = save.entities.indexOf(sa);
        const bad = [
            (s) => { s.entities[ia].loyalty = 101; },
            (s) => { s.entities[ia].loyalty = 2.5; },
            (s) => { s.entities[ia].goal = { kind: 'conquer_moon', progress: 0 }; },
            (s) => { s.entities[ia].goal.progress = 1.5; },
            (s) => { s.entities[ia].affinity = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]]; },
            (s) => { s.entities[ia].affinity = [['x', 2]]; },
            (s) => { s.entities[ia].affinity = [[1, 200]]; },
        ];
        for (const mutate of bad) {
            const s = JSON.parse(JSON.stringify(save));
            mutate(s);
            const { w: w4, ai: ai4 } = flatWorld(60);
            const keep = addVillage(ai4, new Village('dwarf', 30, 30, w4));
            assert.throws(() => SaveManager.deserialize(engine(w4, ai4), s), /Corrupt save/, String(mutate));
            assert.deepEqual(ai4.villages, [keep], 'live world untouched');
        }
    });

    test('T6 vengeance on a fallen realm is given up: dropped on load when the killers\' kingdom does not map, and at runtime once it is gone', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, new Village('human', 30, 30, w), 10, 3);
        const [a, b] = people(ai, v, 2);
        a.goal = { kind: 'avenge', progress: 0.2, target: 4242 }; // a kingdom that no longer owns a town
        b.goal = { kind: 'avenge', progress: 0.2, target: v.kingdomId };
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const { w: w2, ai: ai2 } = flatWorld(60);
        SaveManager.deserialize(engine(w2, ai2), save);
        const byName = (n) => ai2.entities.find((e) => e.name === n);
        assert.equal(byName(a.name).goal, null, 'no target-less avenger after a load');
        assert.equal(byName(b.name).goal?.target, ai2.villages[0].kingdomId, 'a live target is kept');

        // Runtime: the killers' kingdom dies; the avenger lets the oath go at its next mind window.
        const { w: w3, ai: ai3 } = flatWorld();
        const home = addVillage(ai3, new Village('human', 30, 30, w3), 10, 3);
        const foe = addVillage(ai3, new Village('orc', 80, 80, w3), 10, 3);
        const [avenger] = people(ai3, home, 1);
        avenger.goal = { kind: 'avenge', progress: 0.2, target: foe.kingdomId };
        minds(ai3, home, avenger, 1);
        assert.equal(avenger.goal?.kind, 'avenge', 'kept while the foe lives');
        ai3._removeVillage(foe);
        minds(ai3, home, avenger, 1);
        assert.equal(avenger.goal, null, 'dropped once the realm is gone');
    });

    test('T6 visibility: every new event, goal and inspector key exists in en, vi and it', () => {
        const keys = ['event.emigration', 'event.protest', 'event.goalMaster', 'event.goalRelic', 'event.goalColony',
            'event.goalNoble', 'event.goalThrone', 'event.goalAvenged', 'event.goalExplorer', 'insp.loyalty', 'insp.goal',
            ...GOAL_KINDS.map((k) => `goal.${k}`)];
        for (const lang of ['en', 'vi', 'it']) {
            for (const k of keys) assert.ok(typeof DICTIONARY[lang][k] === 'string' && DICTIONARY[lang][k].length > 0, `${lang} ${k}`);
        }
    });
}
