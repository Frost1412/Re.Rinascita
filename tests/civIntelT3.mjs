// Civ-intelligence Task 3: era-scaled war intelligence (power estimates, target scoring, wars of
// interest), the war ledger and peace with terms (white peace, tribute once or yearly, cession), truce
// length by era, blood feuds healed by a long truce, and the ledger / terms in save v8.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village, treatyKey } from '../js/village.js';
import { Building, BuildingType, occupyFootprint } from '../js/building.js';
import { SaveManager } from '../js/saveManager.js';
import { setSimRandomOverride } from '../js/simContext.js';
import {
    scoutIntel, POWER_GUESS_PER_HEAD, INTEL_STALE_TICKS, TRUCE_TICKS_BY_ERA, FEUD_HEAL_TICKS, TICKS_PER_YEAR,
    YEARLY_TRIBUTE_SHARE, DOMINANT_WAR_MARGIN,
} from '../js/diplomacy.js';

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

function soldiers(ai, v, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const e = new Entity(v.race, v.centerX + (i % 4) * 0.5, v.centerY + 1 + Math.floor(i / 4) * 0.5, v.id);
        e.age = e.maxAge * 0.3;
        e.role = 'soldier';
        e.hunger = 0;
        ai._registerEntity(e);
        out.push(e);
    }
    return out;
}

function tower(w, v, dx = 2, dy = -3) {
    const b = new Building(BuildingType.WATCHTOWER, v.centerX + dx, v.centerY + dy, v.id, true);
    v.buildings.push(b);
    occupyFootprint(w, b);
    return b;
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

/** Logged event keys (most recent first). */
const eventKeys = (w) => w.majorEvents.concat(w.activityEvents).map((e) => e.textKey);

/** Relative errors of `n` power estimates of kingdom k by `observer`, against `truth`. */
function estimateErrors(ai, k, observer, truth, n = 300) {
    const errs = [];
    for (let i = 0; i < n; i++) errs.push(Math.abs(ai._kingdomPower(k, observer) / truth - 1));
    return { mean: errs.reduce((s, x) => s + x, 0) / n, max: Math.max(...errs) };
}

const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

export default function register(test) {
    console.log('\n=== CIV INTEL T3: WAR INTELLIGENCE & PEACE TERMS ===');

    test('T3 power estimate: guesses from population early, scout intel from T3 (noise shrinks with era and fresh intel)', () => {
        const { w, ai } = flatWorld();
        const obs = addVillage(ai, new Village('human', 15, 15, w), 20);
        const tgt = addVillage(ai, new Village('orc', 70, 15, w), 20);
        soldiers(ai, tgt, 6);
        tower(w, tgt);
        tower(w, tgt, -3, 2);
        const truth = ai._kingdomPower(tgt.kingdomId);
        assert.ok(truth > 0);
        assert.equal(ai._kingdomPower(tgt.kingdomId, tgt), truth, 'a realm knows its own strength');

        // T1-T2: a population guess, within +-40% of pop x POWER_GUESS_PER_HEAD, blind to soldiers and towers.
        obs.techLevel = 1;
        const guess = tgt.population * POWER_GUESS_PER_HEAD;
        const t1 = [];
        for (let i = 0; i < 300; i++) t1.push(ai._kingdomPower(tgt.kingdomId, obs) / guess);
        assert.ok(Math.min(...t1) >= 0.6 - 1e-9 && Math.max(...t1) <= 1.4 + 1e-9, 'T1 noise is +-40%');
        assert.ok(Math.max(...t1) - Math.min(...t1) > 0.6, 'and it really is that wide');
        const errT1 = estimateErrors(ai, tgt.kingdomId, obs, truth);

        // T3 without intel: still a guess, a little tighter; with fresh scout intel: within +-10%.
        obs.techLevel = 3;
        const errT3guess = estimateErrors(ai, tgt.kingdomId, obs, truth);
        obs.warIntel.set(tgt.id, { ...scoutIntel(ai, tgt), updatedAt: ai.aiTick });
        const fresh = estimateErrors(ai, tgt.kingdomId, obs, truth);
        assert.ok(fresh.max <= 0.1 + 1e-9, `fresh intel within 10% (got ${fresh.max.toFixed(3)})`);
        assert.ok(fresh.mean < errT1.mean / 3, `intel beats a T1 guess (${fresh.mean.toFixed(3)} vs ${errT1.mean.toFixed(3)})`);
        assert.ok(fresh.mean < errT3guess.mean, 'intel beats a T3 guess');

        // Stale intel widens toward the era's guess noise.
        ai.aiTick += INTEL_STALE_TICKS;
        const stale = estimateErrors(ai, tgt.kingdomId, obs, truth);
        assert.ok(stale.max > 0.2 && stale.mean > fresh.mean * 2, `stale intel is vaguer (${stale.mean.toFixed(3)} vs ${fresh.mean.toFixed(3)})`);
        assert.ok(stale.max <= 0.35 + 1e-9, 'but no vaguer than a T3 guess');

        // Noise of a guess shrinks with era (no intel): T6 within 20%, T3 up to 35%.
        obs.warIntel.clear();
        const spread = (era) => {
            obs.techLevel = era;
            const r = [];
            for (let i = 0; i < 300; i++) r.push(ai._kingdomPower(tgt.kingdomId, obs) / guess);
            return Math.max(...r) - Math.min(...r);
        };
        const s3 = spread(3);
        const s6 = spread(6);
        assert.ok(s6 <= 0.4 + 1e-9 && s3 > s6 * 1.4, `guess noise shrinks with era (T3 ${s3.toFixed(2)}, T6 ${s6.toFixed(2)})`);
    });

    test('T3 power estimate: from T5 an observer counts the target\'s coalition', () => {
        const { w, ai } = flatWorld();
        const obs = addVillage(ai, new Village('dwarf', 15, 15, w), 20);
        const tgt = addVillage(ai, new Village('human', 70, 15, w), 20);
        const ally = addVillage(ai, new Village('elf', 70, 80, w), 30);
        soldiers(ai, ally, 6);
        ai._adjustKingdomTrust(tgt.kingdomId, ally.kingdomId, 80); // allied
        const mean = (era) => {
            obs.techLevel = era;
            return withRandom(() => ai._kingdomPower(tgt.kingdomId, obs), 0.5); // no noise
        };
        const t4 = mean(4);
        const t5 = mean(5);
        assert.equal(t4, tgt.population * POWER_GUESS_PER_HEAD, 'T4 sees the target alone');
        assert.ok(t5 > t4 * 1.5, `T5 adds the ally (${t4.toFixed(1)} -> ${t5.toFixed(1)})`);
        // An ally at war with the target is no coalition partner.
        atWar(ai, tgt, ally);
        assert.equal(mean(5), t4);
    });

    test('T3 scouts size up foreign towns at peace from T3 (towers, walls, people, soldiers)', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 15, 15, w), 20);
        const o = addVillage(ai, new Village('orc', 40, 15, w), 20);
        soldiers(ai, o, 3);
        tower(w, o);
        const intel = scoutIntel(ai, o);
        assert.equal(intel.towers, 1);
        assert.equal(intel.pop, 20);
        assert.ok(intel.soldiers > 3, 'three orc soldiers are worth more than three heads');
        const scout = new Entity('human', 34.5, 15.5, v.id);
        scout.age = scout.maxAge * 0.3;
        scout.role = 'scout';
        ai._registerEntity(scout);
        scout.scoutPhase = 'explore';
        scout.scoutMemory = [];
        scout.scoutTimer = 0;
        scout.scoutGoal = { x: 50, y: 15 };
        v.techLevel = 2;
        withRandom(() => scout._updateScout(0.05, ai, v), 0.5);
        assert.equal(v.warIntel.has(o.id), false, 'no peacetime intel before T3');
        v.techLevel = 3;
        scout.scoutPhase = 'explore';
        withRandom(() => scout._updateScout(0.05, ai, v), 0.5);
        assert.ok(v.warIntel.has(o.id), 'T3 scouts report a foreign town they pass');
        assert.equal(v.warIntel.get(o.id).updatedAt, ai.aiTick);
    });

    test('T3 target scoring: a weaker, richer town beats a nearer, stronger one at T3+ (not at T2)', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('dwarf', 20, 20, w), 30);
        const near = addVillage(ai, new Village('orc', 34, 20, w), 30);
        const far = addVillage(ai, new Village('human', 70, 20, w), 12);
        soldiers(ai, v, 8);
        soldiers(ai, near, 10);
        soldiers(ai, far, 1);
        near.resources.gold = 0;
        far.resources.gold = 400;
        v.doctrine = 'expansionist';
        v.techLevel = 2;
        const atT2 = withRandom(() => ai._pickWarTarget(v, true), 0.5);
        assert.equal(atT2.target, near, 'T2: the nearest town dominates');
        v.techLevel = 3;
        for (const o of [near, far]) v.warIntel.set(o.id, { ...scoutIntel(ai, o), updatedAt: ai.aiTick });
        const atT3 = withRandom(() => ai._pickWarTarget(v, true), 0.5);
        assert.equal(atT3.target, far, 'T3: the weaker, richer town');
        assert.equal(atT3.reason, 'gold');
        const sNear = withRandom(() => ai._scoreWarTarget(v, near, { saturated: true }), 0.5);
        assert.ok(atT3.winP > sNear.winP, 'better odds against the weaker town');
    });

    test('T3 T5+: opportunism — a target already at war elsewhere scores higher', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('human', 20, 20, w), 30);
        const o = addVillage(ai, new Village('dwarf', 60, 20, w), 15);
        const third = addVillage(ai, new Village('orc', 60, 90, w), 15);
        v.techLevel = 5;
        o.resources.gold = 120;
        const before = withRandom(() => ai._scoreWarTarget(v, o, { saturated: true }), 0.5);
        atWar(ai, o, third);
        const after = withRandom(() => ai._scoreWarTarget(v, o, { saturated: true }), 0.5);
        assert.ok(after.score > before.score * 1.4, 'opportunity');
        assert.equal(after.reason, 'opportunity');
        v.techLevel = 4;
        assert.equal(withRandom(() => ai._scoreWarTarget(v, o, { saturated: true }), 0.5).reason === 'opportunity', false, 'not before T5');
    });

    test('T3 wars of interest: an expansionist non-orc realm declares (with a reason); a diplomatic one does not', () => {
        const setup = (doctrine) => {
            const { w, ai } = flatWorld();
            const v = addVillage(ai, new Village('dwarf', 20, 20, w), 30);
            const far = addVillage(ai, new Village('human', 60, 20, w), 10);
            soldiers(ai, v, 8);
            far.resources.gold = 400;
            v.doctrine = doctrine;
            v.techLevel = 3;
            v.isBorderSaturated = () => true;
            v.warIntel.set(far.id, { ...scoutIntel(ai, far), updatedAt: 0 });
            return { w, ai, v, far };
        };
        const ex = setup('expansionist');
        withRandom(() => ex.ai._updateImperialGeopolitics(), 0.0);
        assert.ok(ex.v.isAtWarWith(ex.far.id), 'the dwarves march for gold');
        assert.ok(eventKeys(ex.w).includes('event.warForGold'), 'war declared with its reason');
        assert.ok(ex.ai.wars.has(treatyKey(ex.v.kingdomId, ex.far.kingdomId)), 'the ledger opens');

        const dip = setup('diplomatic');
        withRandom(() => dip.ai._updateImperialGeopolitics(), 0.0);
        assert.equal(dip.v.isAtWarWith(dip.far.id), false, 'diplomats need a grudge');

        // An expansionist facing a stronger realm holds back.
        const weak = setup('expansionist');
        soldiers(weak.ai, weak.far, 20);
        weak.v.warIntel.set(weak.far.id, { ...scoutIntel(weak.ai, weak.far), updatedAt: 0 });
        withRandom(() => weak.ai._updateImperialGeopolitics(), 0.0);
        assert.equal(weak.v.isAtWarWith(weak.far.id), false, 'no war against the odds');
    });

    test('T3 war ledger: deaths by enemy arms and towns lost are counted, and swing the war score', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('orc', 20, 20, w), 20);
        const b = addVillage(ai, new Village('human', 60, 20, w), 20);
        const b2 = colonyOf(ai, b, 60, 70, w);
        atWar(ai, a, b);
        const [s] = soldiers(ai, a, 3);
        const [victim] = soldiers(ai, b, 3);
        soldiers(ai, b2, 3); // every town keeps people through the step
        victim.takeDamage(1e6, { source: s });
        assert.equal(victim.lastHitVillageId, a.id, 'the victim remembers whose arms struck');
        ai.step(1 / 20); // the death path removes it and books it
        const key = treatyKey(a.kingdomId, b.kingdomId);
        const side = (k) => (k === Math.min(a.kingdomId, b.kingdomId) ? 0 : 1);
        assert.equal(ai.wars.get(key).deaths[side(b.kingdomId)], 1);
        assert.equal(ai.wars.get(key).deaths[side(a.kingdomId)], 0);
        assert.ok(ai._warMargin(ai.wars.get(key), a.kingdomId, b.kingdomId) > 0, 'the killer side leads');

        // A tower shot counts for the tower's town; hunger after a wound does not.
        const [v2] = soldiers(ai, a, 1);
        v2.takeDamage(10, { fromTower: true, sourceVillageId: b.id });
        assert.equal(v2.lastHitVillageId, b.id);
        v2.takeDamage(1);
        assert.equal(v2.lastHitVillageId, null, 'sourceless harm clears it');

        const before = ai.wars.get(key).score;
        ai._conquerVillage(b2, a, []);
        assert.equal(ai.wars.get(key).lost[side(b.kingdomId)], 1, 'a town lost');
        assert.ok(Math.abs(ai.wars.get(key).score - before) >= 6);
    });

    test('T3 peace: no forced peace on a timer — a fresh war between strong realms goes on', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('dwarf', 20, 20, w), 30);
        const b = addVillage(ai, new Village('elf', 70, 20, w), 30);
        for (const v of [a, b]) Object.assign(v.resources, { gold: 0, iron: 0, stone: 0, food: 90 }); // no tribute to spare
        a.doctrine = 'expansionist';
        b.doctrine = 'expansionist';
        atWar(ai, a, b); // the ledger opens with the war
        a.warTimer = 100;
        b.warTimer = 100;
        withRandom(() => ai._updateImperialGeopolitics(), 0.0);
        assert.ok(a.isAtWarWith(b.id), 'the war timer alone ends nothing');
    });

    test('T3 peace: mutual exhaustion ends in a white peace with an era-length truce', () => {
        const { w, ai } = flatWorld();
        ai.aiTick = 5000;
        const a = addVillage(ai, new Village('human', 20, 20, w), 20);
        const b = addVillage(ai, new Village('dwarf', 70, 20, w), 20);
        a.techLevel = 4;
        b.techLevel = 3;
        for (const v of [a, b]) {
            v.doctrine = 'expansionist';
            Object.assign(v.resources, { gold: 0, iron: 0, stone: 0 });
        }
        atWar(ai, a, b);
        const war = ai._warLedger(a.kingdomId, b.kingdomId);
        war.since = ai.aiTick - 3000;
        war.deaths = [6, 6];
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.equal(a.isAtWarWith(b.id), false, 'peace');
        const t = ai.treaties.get(treatyKey(a.kingdomId, b.kingdomId));
        assert.equal(t.until - ai.aiTick, TRUCE_TICKS_BY_ERA[4], 'truce length of the more advanced side\'s era');
        assert.equal(t.terms.kind, 'white');
        assert.equal(ai.wars.size, 0, 'the ledger closes');
        assert.ok(eventKeys(w).includes('event.peaceWhite'));
        assert.ok(TRUCE_TICKS_BY_ERA[6] > TRUCE_TICKS_BY_ERA[3] && TRUCE_TICKS_BY_ERA[3] > TRUCE_TICKS_BY_ERA[1], 'truces grow with era');
    });

    test('T3 peace: the loser pays — a beaten realm with gold buys peace from the winner', () => {
        const { w, ai } = flatWorld();
        ai.aiTick = 5000;
        const W = addVillage(ai, new Village('dwarf', 20, 20, w), 25);
        const L = addVillage(ai, new Village('human', 70, 20, w), 14);
        W.doctrine = 'expansionist';
        L.doctrine = 'expansionist';
        W.techLevel = 3;
        L.techLevel = 3;
        soldiers(ai, W, 8);
        soldiers(ai, L, 5); // beaten, not crushed
        Object.assign(L.resources, { gold: 500, iron: 0, stone: 0 });
        atWar(ai, W, L);
        const war = ai._warLedger(W.kingdomId, L.kingdomId);
        war.since = ai.aiTick - 1000;
        const sW = W.kingdomId < L.kingdomId ? 0 : 1;
        war.deaths[sW] = 1;
        war.deaths[1 - sW] = 10;
        war.score = sW === 0 ? 9 : -9;
        const goldW = W.resources.gold;
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.equal(W.isAtWarWith(L.id), false, 'peace');
        const t = ai.treaties.get(treatyKey(W.kingdomId, L.kingdomId));
        assert.equal(t.terms.tributeFrom, L.kingdomId, 'the loser pays');
        assert.equal(t.terms.tributeTo, W.kingdomId);
        assert.ok(W.resources.gold > goldW && L.resources.gold < 500, 'gold changed hands');
        assert.ok(eventKeys(w).some((k) => k === 'event.peaceTribute' || k === 'event.peaceTributeYearly'));
    });

    test('T3 peace: a fresh winner that crushes the loser takes everything instead of terms', () => {
        const { w, ai } = flatWorld();
        ai.aiTick = 5000;
        const W = addVillage(ai, new Village('orc', 20, 20, w), 25);
        const L = addVillage(ai, new Village('human', 70, 20, w), 3);
        ai._lastOfRace = () => false; // L is not its people's last town (that one capitulates: tests/lastStand.mjs)
        soldiers(ai, W, 10);
        Object.assign(L.resources, { gold: 500 });
        atWar(ai, W, L);
        const war = ai.wars.get(treatyKey(W.kingdomId, L.kingdomId));
        const sW = W.kingdomId < L.kingdomId ? 0 : 1;
        war.deaths[1 - sW] = 11;
        war.score = sW === 0 ? 11 : -11;
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.ok(W.isAtWarWith(L.id), 'no tribute buys off a conqueror at the gates');
        war.since = ai.aiTick - 6000; // ... unless the winner is worn out too
        W.resources.food = 0;
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.equal(W.isAtWarWith(L.id), false);
    });

    test('T3 campaign targets: nearest enemy town early, best spoils for the expected defence from T3', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, new Village('orc', 20, 20, w), 30);
        const capital = addVillage(ai, new Village('human', 34, 20, w), 30);
        const rich = colonyOf(ai, capital, 70, 20, w, 10);
        soldiers(ai, capital, 10);
        tower(w, capital);
        rich.resources.gold = 400;
        atWar(ai, v, capital);
        v.techLevel = 2;
        assert.equal(ai._pickCampaignTarget(v), capital, 'T2: the nearest');
        v.techLevel = 3;
        for (const o of [capital, rich]) v.warIntel.set(o.id, { ...scoutIntel(ai, o), updatedAt: ai.aiTick });
        assert.equal(ai._pickCampaignTarget(v), rich, 'T3: the rich, lightly held town');
    });

    test('T3 peace terms: a yearly tribute is paid each year for N years; a payer who cannot pay breaks the truce', () => {
        const { w, ai } = flatWorld();
        const W = addVillage(ai, new Village('orc', 20, 20, w), 25);
        const L = addVillage(ai, new Village('human', 70, 20, w), 14);
        Object.assign(L.resources, { gold: 1000, iron: 0, stone: 0 });
        atWar(ai, W, L);
        const offer = ai._peaceOffer(L, W, 0.5);
        assert.equal(offer.kind, 'yearly');
        assert.equal(offer.years, Math.ceil((0.5 - 0.25) / 0.06));
        ai._concludePeace(L, W, offer);
        const key = treatyKey(W.kingdomId, L.kingdomId);
        const t = ai.treaties.get(key);
        assert.equal(t.terms.paymentsLeft, offer.years - 1, 'first instalment paid at signing');
        assert.equal(t.terms.yearlyMult, YEARLY_TRIBUTE_SHARE);
        const gold0 = W.resources.gold;
        ai.aiTick += TICKS_PER_YEAR * 2;
        ai._updateTreaties();
        assert.equal(t.terms.paymentsLeft, offer.years - 3, 'two more years paid');
        assert.ok(W.resources.gold > gold0);
        assert.ok(eventKeys(w).includes('event.tributePaid'));
        assert.ok(eventKeys(w).includes('event.peaceTributeYearly'));
        // Default: nothing left to pay with.
        Object.assign(L.resources, { gold: 0, food: 0, iron: 0, stone: 0 });
        ai.aiTick += TICKS_PER_YEAR;
        ai._updateTreaties();
        assert.equal(ai.treaties.has(key), false, 'the truce is broken');
        assert.ok(eventKeys(w).includes('event.tributeDefault'));
    });

    test('T3 peace terms: a one-off or yearly peace tribute ends with its truce; only a bought (legacy) truce renews', () => {
        const { w, ai } = flatWorld();
        const W = addVillage(ai, new Village('orc', 20, 20, w), 25);
        const L = addVillage(ai, new Village('human', 70, 20, w), 14);
        const key = treatyKey(W.kingdomId, L.kingdomId);
        const expire = () => {
            ai.aiTick = ai.treaties.get(key).until + 1;
            ai._updateTreaties();
        };
        const renewals = () => eventKeys(w).filter((k) => k === 'event.tribute').length;
        // One-off tribute: paid at signing, never again — the truce simply ends.
        Object.assign(L.resources, { gold: 1000, iron: 0, stone: 0 });
        atWar(ai, W, L);
        ai._concludePeace(L, W, { kind: 'tribute', value: 0.25, bill: ai._tributeBill(L, 1) });
        assert.equal(ai.treaties.get(key).terms.kind, 'tribute');
        let gold = L.resources.gold;
        expire();
        assert.equal(ai.treaties.has(key), false, 'a one-off tribute is not renewed at full price');
        assert.equal(L.resources.gold, gold, 'nothing more is paid');
        assert.equal(renewals(), 0);
        // Yearly tribute: N instalments, then the truce runs out like any other.
        atWar(ai, W, L);
        ai._concludePeace(L, W, { kind: 'yearly', value: 0.4, bill: ai._tributeBill(L, YEARLY_TRIBUTE_SHARE), years: 2 });
        ai.aiTick += TICKS_PER_YEAR;
        ai._updateTreaties();
        assert.equal(ai.treaties.get(key).terms.paymentsLeft, 0, 'both instalments paid');
        gold = L.resources.gold;
        expire();
        assert.equal(ai.treaties.has(key), false, 'a paid-off yearly tribute is not renewed');
        assert.equal(L.resources.gold, gold);
        assert.equal(renewals(), 0);
        // A truce bought mid-war (Task 1's buyout, terms without a kind) is still renewed.
        atWar(ai, W, L);
        L.warTimer = 20;
        L.resources.food = 500;
        assert.ok(withRandom(() => ai._tryBuyPeace(L), 0.1), 'peace bought');
        assert.equal(ai.treaties.get(key).terms.kind, undefined, 'a buyout is a legacy tribute');
        const bought = renewals();
        expire();
        assert.ok(ai.treaties.get(key)?.until > ai.aiTick, 'the bought truce is renewed');
        assert.equal(renewals(), bought + 1);
    });

    test('T3 peace terms: cession of a border town (no spoils, no demolition) to the winner', () => {
        const { w, ai } = flatWorld();
        const W = addVillage(ai, new Village('orc', 20, 20, w), 25);
        const L = addVillage(ai, new Village('elf', 100, 100, w), 14);
        const border = colonyOf(ai, L, 20, 80, w, 9); // closer to W than L's capital, but not touching
        const hall = new Building(BuildingType.TOWN_HALL, border.centerX - 1, border.centerY - 1, border.id, true);
        border.buildings.push(hall);
        occupyFootprint(w, hall);
        Object.assign(L.resources, { gold: 0, food: 0, iron: 0, stone: 0 });
        Object.assign(border.resources, { gold: 0, food: 0, iron: 0, stone: 0 });
        atWar(ai, W, L);
        const backwater = colonyOf(ai, L, 30, 92, w, 6); // a little further from W, and less advanced
        border.techLevel = 3;
        backwater.techLevel = 1;
        const offer = ai._peaceOffer(L, W, 0.7);
        assert.equal(offer.kind, 'cession');
        assert.equal(offer.town, border, 'the most advanced border town, never the capital');
        const goldW = W.resources.gold;
        ai._concludePeace(L, W, offer);
        assert.equal(border.kingdomId, W.kingdomId, 'ceded');
        assert.equal(L.kingdomId, L.id, 'the capital stays');
        assert.equal(W.resources.gold, goldW, 'no spoils');
        assert.ok(border.buildings.includes(hall), 'the province keeps its hall');
        assert.equal(W.isAtWarWith(L.id), false);
        assert.equal(border.isAtWarWith(L.id), false, 'the ceded town is at peace with its old realm');
        assert.ok(ai._hasTruce(W.kingdomId, L.kingdomId));
        const keys = eventKeys(w);
        assert.ok(keys.includes('event.peaceCession') && !keys.includes('event.conquest'));
        assert.deepEqual(ai.checkInvariants(), []);
    });

    test('T3 peace terms: from T3 a winner with a dominant war score takes a border town before gold', () => {
        const { w, ai } = flatWorld();
        ai.aiTick = 5000;
        const W = addVillage(ai, new Village('dwarf', 20, 20, w), 25);
        const L = addVillage(ai, new Village('human', 100, 100, w), 14);
        const border = colonyOf(ai, L, 20, 80, w, 9);
        W.doctrine = 'expansionist';
        L.doctrine = 'expansionist';
        W.techLevel = 3;
        L.techLevel = 3;
        border.techLevel = 3;
        Object.assign(L.resources, { gold: 2000, iron: 0, stone: 0 });
        atWar(ai, W, L);
        // Offer level: gold would do for a modest lead; a dominant one wants land.
        assert.equal(ai._peaceOffer(L, W, 0.3, DOMINANT_WAR_MARGIN - 0.1).kind, 'yearly', 'not dominant: gold');
        const dominant = ai._peaceOffer(L, W, 0.3, DOMINANT_WAR_MARGIN);
        assert.equal(dominant.kind, 'cession', 'dominant: a border town first');
        assert.equal(dominant.town, border);
        assert.equal(ai._peaceOffer(L, W, 0, DOMINANT_WAR_MARGIN).kind, 'white', 'nothing asked, nothing taken');
        W.techLevel = 2;
        assert.notEqual(ai._peaceOffer(L, W, 0.3, 1).kind, 'cession', 'not before T3');
        W.techLevel = 3;
        // Through the peace evaluation: a war won on the field ends with the border town ceded.
        soldiers(ai, W, 8);
        soldiers(ai, L, 5);
        const war = ai._warLedger(W.kingdomId, L.kingdomId);
        war.since = ai.aiTick - 1000;
        const sW = W.kingdomId < L.kingdomId ? 0 : 1;
        war.deaths[sW] = 1;
        war.deaths[1 - sW] = 12;
        war.score = sW === 0 ? 11 : -11;
        const goldL = L.resources.gold;
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.equal(W.isAtWarWith(L.id), false, 'peace');
        assert.equal(border.kingdomId, W.kingdomId, 'the border town is ceded');
        assert.equal(L.resources.gold, goldL, 'no gold asked');
        assert.ok(eventKeys(w).includes('event.peaceCession'));
        assert.deepEqual(ai.checkInvariants(), []);
    });

    test('T3 peace: no peace while the winner is taking one of the loser\'s towns; proud winners spurn a white peace', () => {
        const { w, ai } = flatWorld();
        ai.aiTick = 5000;
        const W = addVillage(ai, new Village('orc', 20, 20, w), 25);
        const L = addVillage(ai, new Village('human', 70, 20, w), 20);
        ai._lastOfRace = () => false; // L is not its people's last town (that one capitulates: tests/lastStand.mjs)
        W.doctrine = 'blood_hegemon';
        Object.assign(L.resources, { gold: 0, iron: 0, stone: 0 });
        soldiers(ai, W, 6);
        atWar(ai, W, L);
        W.bloodFeuds.add(L.kingdomId);
        const war = ai._warLedger(W.kingdomId, L.kingdomId);
        war.since = ai.aiTick - 4000;
        L.capturingKingdomId = W.kingdomId;
        L.captureProgress = 40;
        withRandom(() => ai._evaluatePeace(), 0.0);
        assert.ok(W.isAtWarWith(L.id), 'the siege goes on');
        L.captureProgress = 0;
        L.capturingKingdomId = null;
        war.deaths = W.kingdomId < L.kingdomId ? [40, 0] : [0, 40]; // the winner bled too: only a white peace is asked
        withRandom(() => ai._evaluatePeace(), 0.1);
        assert.ok(W.isAtWarWith(L.id), 'a feuding hegemon spurns it (82%)');
        assert.ok(eventKeys(w).includes('event.peaceRejected'));
    });

    test('T3 a blood feud ends once a truce has held long enough', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('orc', 20, 20, w), 20);
        const b = addVillage(ai, new Village('elf', 70, 20, w), 20);
        a.bloodFeuds.add(b.kingdomId);
        b.bloodFeuds.add(a.kingdomId);
        ai._signTruce(a.kingdomId, b.kingdomId, FEUD_HEAL_TICKS * 2);
        ai.aiTick += FEUD_HEAL_TICKS - 200;
        ai._updateTreaties();
        assert.ok(a.bloodFeuds.has(b.kingdomId), 'not yet');
        ai.aiTick += 200;
        ai._updateTreaties();
        assert.equal(a.bloodFeuds.has(b.kingdomId) || b.bloodFeuds.has(a.kingdomId), false, 'feud laid to rest');
        assert.ok(eventKeys(w).includes('event.feudEnded'));
    });

    test('T3 save v8: the war ledger and peace terms round-trip; malformed ledgers and terms are rejected', () => {
        const { w, ai } = flatWorld(80);
        ai.aiTick = 3000;
        const a = addVillage(ai, new Village('orc', 15, 15, w), 20);
        const b = addVillage(ai, new Village('human', 60, 30, w), 20);
        const c = addVillage(ai, new Village('elf', 15, 60, w), 20);
        atWar(ai, a, b);
        const war = ai._warLedger(a.kingdomId, b.kingdomId);
        war.since = 2000;
        war.deaths = [3, 7];
        war.lost = [0, 1];
        war.score = 10;
        Object.assign(c.resources, { gold: 1000 });
        ai._concludePeace(c, a, { kind: 'yearly', value: 0.5, bill: ai._tributeBill(c, YEARLY_TRIBUTE_SHARE), years: 4 });
        const tAC = ai.treaties.get(treatyKey(a.kingdomId, c.kingdomId));
        ai.aiTick += 30;
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const { w: w2, ai: ai2 } = flatWorld(80);
        ai2.aiTick = 9000;
        SaveManager.deserialize(engine(w2, ai2), JSON.parse(JSON.stringify(save)));
        const [a2, b2, c2] = ai2.villages;
        const war2 = ai2.wars.get(treatyKey(a2.kingdomId, b2.kingdomId));
        assert.ok(war2, 'ledger restored');
        const sameOrder = (a2.kingdomId < b2.kingdomId) === (a.kingdomId < b.kingdomId);
        assert.deepEqual(war2.deaths, sameOrder ? [3, 7] : [7, 3]);
        assert.deepEqual(war2.lost, sameOrder ? [0, 1] : [1, 0]);
        assert.equal(war2.score, sameOrder ? 10 : -10);
        assert.equal(ai2.aiTick - war2.since, 1030, 'war age kept');
        const t2 = ai2.treaties.get(treatyKey(a2.kingdomId, c2.kingdomId));
        assert.equal(t2.terms.kind, 'tribute');
        assert.equal(t2.terms.tributeFrom, c2.kingdomId);
        assert.equal(t2.terms.paymentsLeft, 3);
        assert.equal(t2.terms.nextPayment - ai2.aiTick, tAC.terms.nextPayment - ai.aiTick, 'next instalment kept relative');
        assert.deepEqual(ai2.checkInvariants(), []);

        // v7-shaped save without a ledger: no wars.
        const v7 = JSON.parse(JSON.stringify(save));
        delete v7.wars;
        const { w: w3, ai: ai3 } = flatWorld(80);
        SaveManager.deserialize(engine(w3, ai3), v7);
        assert.equal(ai3.wars.size, 0);

        const bad = [
            (d) => { d.wars = {}; },
            (d) => { d.wars[0].kingdoms = [d.wars[0].kingdoms[0], d.wars[0].kingdoms[0]]; },
            (d) => { d.wars[0].deaths = [1, -2]; },
            (d) => { d.wars[0].lost = [1]; },
            (d) => { d.wars[0].score = 'x'; },
            (d) => { d.wars[0].age = -5; },
            (d) => { d.treaties[0].terms.tributeFrom = 999999; },
            (d) => { delete d.treaties[0].terms.tributeTo; },
            (d) => { d.treaties[0].terms.kind = 'vassal'; },
            (d) => { d.treaties[0].terms.paymentsLeft = 1.5; },
            (d) => { d.treaties[0].terms.priceMult = -1; },
        ];
        for (const mutate of bad) {
            const d = JSON.parse(JSON.stringify(save));
            mutate(d);
            const { w: w4, ai: ai4 } = flatWorld(80);
            const keep = addVillage(ai4, new Village('dwarf', 30, 30, w4));
            assert.throws(() => SaveManager.deserialize(engine(w4, ai4), d), /Corrupt save/, String(mutate));
            assert.deepEqual(ai4.villages, [keep], 'live world untouched');
        }
    });
}
