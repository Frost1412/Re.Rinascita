// Civ-intelligence Task 7: adaptive state policy at high eras — a fourth-era kingdom's decree is a
// scored option set (needs x government weights); a fifth-era kingdom council is a small contextual
// bandit that learns which decree pays off in which coarse state, deterministic and persisted; war,
// peace and treaty decisions read what it learned of war; the inspector shows what it favours.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village, treatyKey } from '../js/village.js';
import { SaveManager } from '../js/saveManager.js';
import { DICTIONARY } from '../js/i18n.js';
import { RACES } from '../js/race.js';
import { setSimRandomOverride } from '../js/simContext.js';
import { DECREE_IDS, decreeWeights } from '../js/statecraft.js';
import { WAR_APPETITE } from '../js/diplomacy.js';
import { TREATY_WAR_BIAS } from '../js/treaties.js';
import {
    COUNCIL_ERA, BANDIT_ERA, CTX_WAR, CTX_FAMINE, CTX_POOR, CTX_RESTLESS, N_ARMS, COUNCIL_HORIZON, COUNCIL_EPSILON, COUNCIL_EPSILON_MIN, COUNCIL_PULL,
    WAR_BIAS_MAX, WAR_VALUE_MIN_VISITS, decreeNeeds, scoreDecrees, pickScored, fixedChainPick, councilContext, councilReward,
    createCouncil, councilLearn, councilChoose, councilEpsilon, councilValue, councilWarBias, councilFavours,
} from '../js/council.js';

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

function addVillage(ai, v, pop = 10, era = 1) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.population = pop;
    v.resources.food = 300;
    v.techLevel = era;
    v.doctrine = 'expansionist';
    return v;
}

function people(ai, v, n, role = 'worker') {
    const out = [];
    for (let i = 0; i < n; i++) {
        const e = new Entity(v.race, v.centerX + (i % 4) * 0.5, v.centerY + 1 + Math.floor(i / 4) * 0.5, v.id);
        e.age = e.maxAge * 0.3;
        e.role = role;
        e.hunger = 0;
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

/** A seeded deterministic stream (LCG) for whole-scenario determinism checks. */
function lcg(seed) {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

const trust = (ai, a, b, value) => {
    ai._adjustKingdomTrust(a.kingdomId, b.kingdomId, value - ai._kingdomTrust(a.kingdomId, b.kingdomId));
    ai._adjustKingdomTrust(b.kingdomId, a.kingdomId, value - ai._kingdomTrust(b.kingdomId, a.kingdomId));
};
const atWar = (ai, a, b) => ai._setKingdomRelation(a.kingdomId, b.kingdomId, 'war');
const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

/** A calm town state for decreeNeeds; override what a test needs. */
const calm = (o = {}) => ({
    predator: false, foodRatio: 3, atWar: false, warMargin: 0, minTrust: 0, missing: false, crowd: 0.5,
    coastNoHarbour: false, stability: 75, unrest: 0, treasuryLow: false, ...o,
});

/** A colony of `cap`'s kingdom at (x, y). */
function colonyOf(ai, cap, x, y, w, era) {
    const c = addVillage(ai, new Village(cap.race, x, y, w), 10, era);
    c.kingdomId = cap.kingdomId;
    c.kingdomName = cap.kingdomName;
    c.government = cap.government;
    c.trust = new Map(cap.trust);
    return c;
}

export default function register(test) {
    console.log('\n=== CIV INTEL T7: ADAPTIVE STATE POLICY ===');

    test('T7 scoring: each decree\'s need comes from food, threat, treasury, unrest and the war ledger; the government weighs it', () => {
        const n0 = decreeNeeds(calm());
        assert.deepEqual(Object.keys(n0).sort(), [...DECREE_IDS].sort(), 'a need for each of the 7 decrees');
        for (const d of DECREE_IDS) assert.ok(n0[d] >= 0 && n0[d] <= 1, d);
        assert.equal(n0.total_war, 0);
        assert.equal(n0.survive_famine, 0);
        assert.ok(n0.golden_renaissance > 0, 'a golden age is always an option');
        // Famine outweighs any war, even one being won; a war being lost weighs less than one being won.
        const famineWar = decreeNeeds(calm({ foodRatio: 0.9, atWar: true, warMargin: 1 }));
        assert.ok(famineWar.survive_famine > famineWar.total_war);
        assert.ok(decreeNeeds(calm({ atWar: true, warMargin: 0.8 })).total_war > decreeNeeds(calm({ atWar: true, warMargin: -0.8 })).total_war);
        // A larder running low is an early warning short of famine; a worse famine needs more.
        assert.ok(decreeNeeds(calm({ foodRatio: 1.2 })).survive_famine > 0);
        assert.ok(decreeNeeds(calm({ foodRatio: 0.2 })).survive_famine > decreeNeeds(calm({ foodRatio: 0.9 })).survive_famine);
        // The deeper the grudge, the more it arms; a full town or missing buildings want expansion.
        assert.ok(decreeNeeds(calm({ minTrust: -70 })).prepare_war > decreeNeeds(calm({ minTrust: -30 })).prepare_war);
        assert.equal(decreeNeeds(calm({ minTrust: -20 })).prepare_war, 0);
        assert.equal(decreeNeeds(calm({ crowd: 1 })).expand_realm, 1);
        assert.ok(decreeNeeds(calm({ missing: true })).expand_realm > 0);
        // Restless towns want a golden age (low tax), unless the treasury is low.
        const restless = decreeNeeds(calm({ stability: 25, unrest: 40 }));
        assert.ok(restless.golden_renaissance > n0.golden_renaissance);
        assert.ok(decreeNeeds(calm({ stability: 25, treasuryLow: true })).golden_renaissance < restless.golden_renaissance);
        assert.equal(decreeNeeds(calm({ predator: true })).crisis_defense, 1);

        // Score = government weight x need; only needed decrees are options; ties keep DECREE_IDS order.
        const needs = decreeNeeds(calm({ minTrust: -60, crowd: 1 }));
        const warlord = scoreDecrees(needs, decreeWeights('warlord'));
        assert.equal(warlord.prepare_war, decreeWeights('warlord').prepare_war * needs.prepare_war);
        assert.equal('total_war' in warlord, false, 'a decree nobody needs is no option');
        assert.equal(pickScored(warlord), 'prepare_war', 'a warlord arms against the rival');
        assert.equal(pickScored(scoreDecrees(needs, decreeWeights('elder_council'))), 'expand_realm', 'an elder council grows');
        assert.equal(pickScored({ survive_famine: 0.5, total_war: 0.5 }), 'survive_famine');
        assert.equal(pickScored({}), 'golden_renaissance');
        // The council's decree is pulled up.
        const pulled = scoreDecrees(needs, decreeWeights('elder_council'), 'golden_renaissance');
        assert.equal(pulled.golden_renaissance, decreeWeights('elder_council').golden_renaissance * needs.golden_renaissance + COUNCIL_PULL);
        // The old fixed chain stays available: the first applicable decree in the government's order.
        assert.equal(fixedChainPick({ crisis_defense: false, survive_famine: false, total_war: false, prepare_war: true, expand_realm: true, maritime_venture: false, golden_renaissance: true }, 'tribal_chiefdom'), 'prepare_war');
        assert.equal(fixedChainPick({ prepare_war: () => false, expand_realm: () => true }, 'tribal_chiefdom'), 'expand_realm');
    });

    test('T7 council at T4: a fourth-era kingdom issues the scored decree, younger ones keep the fixed chain', () => {
        const { w, ai } = flatWorld();
        const mk = (era, gov) => {
            const v = addVillage(ai, new Village('elf', 20 + ai.villages.length * 30, 20, w), 10, era);
            v.trust.set(999, -30); // a rival
            v.population = v.maxPop; // and a full town
            v.government = gov;
            v.treasury = 500;
            return v;
        };
        const young = mk(3, 'tribal_chiefdom');
        const old = mk(4, 'tribal_chiefdom');
        // Chiefdom weights: the fixed chain takes the rival first; the scored set weighs a full town above a mild grudge.
        assert.equal(young.evaluateDecree(w, ai), 'prepare_war');
        assert.equal(young.fixedChainDecree(w, ai), 'prepare_war');
        assert.equal(old.fixedChainDecree(w, ai), 'prepare_war', 'what the fixed chain would have done');
        assert.equal(old.evaluateDecree(w, ai), 'expand_realm', 'the council weighs needs');
        // The kingdom's era counts: a third-era colony of a fourth-era capital is under the council too.
        const col = colonyOf(ai, old, 20, 80, w, 3);
        col.population = col.maxPop;
        assert.equal(col.evaluateDecree(w, ai), 'expand_realm');
        // Government weights are an input: a horde empire arms against a deep grudge where a conclave grows.
        old.trust.set(999, -70);
        old.government = 'horde_empire';
        assert.equal(old.evaluateDecree(w, ai), 'prepare_war');
        old.government = 'theocratic_conclave';
        assert.equal(old.evaluateDecree(w, ai), 'expand_realm');
        // Famine beats a war being won; each decree still sets its tax.
        const foe = addVillage(ai, new Village('orc', 100, 100, w), 10, 4);
        atWar(ai, old, foe);
        assert.equal(old.evaluateDecree(w, ai), 'total_war');
        assert.equal(old.taxRate, 'high');
        old.resources.food = 0;
        assert.equal(old.evaluateDecree(w, ai), 'survive_famine');
        assert.equal(old.taxRate, 'low');
        // Without an AI (no kingdom view) the town's own era gates it.
        assert.equal(COUNCIL_ERA, 4);
        young.techLevel = 4;
        assert.equal(young.evaluateDecree(w, null), 'expand_realm');
    });

    test('T7 bandit: coarse contexts, the reward, deterministic incremental updates and an epsilon-greedy pick through simRandom', () => {
        assert.equal(councilContext({ atWar: false, famine: false, poor: false, restless: false }), 0);
        assert.equal(councilContext({ atWar: true, famine: true, poor: true, restless: true }), CTX_WAR | CTX_FAMINE | CTX_POOR | CTX_RESTLESS);
        assert.equal(councilContext({ atWar: true }), CTX_WAR);
        // Reward: growth + treasury + territory - deaths - unrest.
        const a = { pop: 40, treasury: 50, tiles: 200, discontent: 0.1, reserve: 100 };
        assert.equal(councilReward(a, a, 0), 0);
        assert.ok(councilReward(a, { ...a, pop: 44 }, 0) > 0, 'growth');
        assert.ok(councilReward(a, { ...a, treasury: 90 }, 0) > 0, 'treasury');
        assert.ok(councilReward(a, { ...a, tiles: 260 }, 0) > 0, 'territory');
        assert.ok(councilReward(a, a, 3) < 0, 'deaths');
        assert.ok(councilReward(a, { ...a, discontent: 0.3 }, 0) < 0, 'unrest');
        assert.ok(councilReward(a, { ...a, tiles: 100000 }, 0) <= 2, 'clamped');

        const c1 = createCouncil();
        const c2 = createCouncil();
        assert.equal(c1.q.length, 16 * N_ARMS);
        const seq = [[0, 'expand_realm', 0.4], [0, 'expand_realm', -0.2], [CTX_WAR, 'total_war', 0.1], [0, 'golden_renaissance', 0.05], [0, 'expand_realm', 0.3]];
        for (const [ctx, arm, r] of seq) {
            councilLearn(c1, ctx, arm, r);
            councilLearn(c2, ctx, arm, r);
        }
        assert.deepEqual(Array.from(c1.q), Array.from(c2.q), 'same rewards, same values');
        assert.deepEqual(Array.from(c1.n), Array.from(c2.n));
        assert.equal(c1.updates, 5);
        // Incremental mean (1/n while above the floor): 0.4, then 0.1, then 0.1 + (0.3 - 0.1) / 3.
        assert.ok(Math.abs(councilValue(c1, 0, 'expand_realm') - (0.1 + 0.2 / 3)) < 1e-6);
        assert.equal(councilValue(c1, CTX_POOR, 'expand_realm'), 0, 'contexts are apart');
        assert.equal(councilLearn(c1, 0, 'no_such_decree', 1), null);
        assert.equal(councilFavours(c1, 0), 'expand_realm');
        assert.equal(councilFavours(c1, CTX_FAMINE), null);

        // The pick: score + learned value; with councilEpsilon odds (shrinking as it learns) a random applicable decree.
        assert.equal(councilEpsilon(0), COUNCIL_EPSILON);
        assert.ok(councilEpsilon(5) < COUNCIL_EPSILON && councilEpsilon(30) < councilEpsilon(5));
        assert.equal(councilEpsilon(10000), COUNCIL_EPSILON_MIN);
        const scores = { expand_realm: 0.4, golden_renaissance: 0.45, crisis_defense: 1 };
        assert.equal(councilChoose(createCouncil(), 0, scores, () => 0.9), 'golden_renaissance', 'untaught: the best score (never a local emergency)');
        assert.equal(councilChoose(c1, 0, scores, () => 0.9), 'expand_realm', 'taught: expansion paid off');
        let calls = 0;
        const explore = councilChoose(c1, 0, scores, () => (calls++ === 0 ? councilEpsilon(c1.updates) / 2 : 0.99));
        assert.equal(explore, 'golden_renaissance', 'exploring: the second draw picks among the options');
        assert.equal(councilChoose(c1, 0, { crisis_defense: 1 }, () => 0.9), null);
        // Through simRandom: a seeded stream gives the same picks twice.
        const picks = (seed) => withRandom(() => Array.from({ length: 30 }, () => councilChoose(c1, 0, scores)), lcg(seed));
        assert.deepEqual(picks(7), picks(7));
        assert.ok(new Set(picks(7)).size > 1, 'it explores');
    });

    test('T7 council cycle: a fifth-era kingdom picks a decree for the realm each horizon, learns its reward, and its towns follow it', () => {
        const scenario = (seed) => {
            const { w, ai } = flatWorld();
            const cap = addVillage(ai, new Village('human', 20, 20, w), 20, 5);
            cap.government = 'merchant_republic';
            cap.treasury = 300;
            const col = colonyOf(ai, cap, 20, 80, w, 4);
            const young = addVillage(ai, new Village('dwarf', 90, 90, w), 10, 3);
            people(ai, cap, 6);
            const log = [];
            withRandom(() => {
                for (let cycle = 0; cycle <= 3 * COUNCIL_HORIZON; cycle++) {
                    ai._updateCouncils();
                    const c = ai.councils.get(cap.kingdomId);
                    log.push([c.arm, c.ctx, c.updates]);
                    cap.population += 2; // the realm grows: a positive reward
                    cap.treasury += 10;
                }
            }, lcg(seed));
            return { w, ai, cap, col, young, log };
        };
        const { w, ai, cap, col, young, log } = scenario(3);
        assert.equal(BANDIT_ERA, 5);
        assert.ok(ai.councils.has(cap.kingdomId), 'a fifth-era kingdom has a council');
        assert.equal(ai.councils.has(young.kingdomId), false, 'a third-era one has none');
        const c = ai.councils.get(cap.kingdomId);
        assert.ok(DECREE_IDS.includes(c.arm), 'it chose a decree for the realm');
        assert.equal(c.updates, 3, `one update per horizon of ${COUNCIL_HORIZON} cycles`);
        assert.ok(c.rewardSum > 0, 'growth and gold paid off');
        assert.ok(log.every(([arm]) => DECREE_IDS.includes(arm)));
        assert.equal(ai._councilArm(cap.kingdomId), c.arm);
        assert.equal(ai._councilArm(young.kingdomId), null);
        // Its towns issue the realm's decree when they need it at all (COUNCIL_PULL).
        col.treasury = 300;
        col.population = 3; // room to grow: only missing buildings call for expansion
        assert.equal(col.evaluateDecree(w, ai), 'expand_realm', 'unpulled, a growing town expands');
        c.arm = 'golden_renaissance';
        assert.equal(col.evaluateDecree(w, ai), 'golden_renaissance', 'the realm\'s decree is pulled up');
        // Deterministic: the same seed learns the same values.
        const again = scenario(3);
        assert.deepEqual(again.log, log);
        assert.deepEqual(Array.from(again.ai.councils.get(again.cap.kingdomId).q), Array.from(c.q));
        // Deaths count against the realm: a citizen lost before old age is booked to its kingdom.
        const [e] = people(ai, cap, 1);
        e.hp = 0;
        e.dead = true;
        const before = ai._councilDeaths.get(cap.kingdomId) || 0;
        ai._removeEntity(e);
        assert.equal(ai._councilDeaths.get(cap.kingdomId), before + 1);
        // A kingdom that is gone loses its council.
        ai._removeVillage(col);
        ai._removeVillage(cap);
        ai._updateCouncils();
        assert.equal(ai.councils.size, 0);
    });

    test('T7 war and peace read the council\'s learned value of war: its sign and size, the war odds and when a loser sues', () => {
        const c = createCouncil();
        assert.equal(councilWarBias(c), 0, 'nothing learned: no bias');
        for (let i = 0; i < WAR_VALUE_MIN_VISITS; i++) {
            councilLearn(c, CTX_WAR, 'total_war', -0.3);
            councilLearn(c, 0, 'expand_realm', 0.1);
        }
        assert.ok(councilWarBias(c) < 0, 'wars cost it');
        assert.ok(councilWarBias(c) >= -WAR_BIAS_MAX);
        const c2 = createCouncil();
        for (let i = 0; i < WAR_VALUE_MIN_VISITS; i++) {
            councilLearn(c2, CTX_WAR | CTX_POOR, 'total_war', 0.5);
            councilLearn(c2, 0, 'golden_renaissance', 0);
        }
        assert.equal(councilWarBias(c2), WAR_BIAS_MAX, 'wars paid off (capped)');
        // Only a fifth-era kingdom's council counts.
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('orc', 20, 20, w), 40, 5);
        const b = addVillage(ai, new Village('human', 70, 20, w), 10, 5);
        ai.councils.set(a.kingdomId, c);
        assert.equal(ai._councilWarBias(a.kingdomId), councilWarBias(c));
        a.techLevel = 4;
        assert.equal(ai._councilWarBias(a.kingdomId), 0);
        a.techLevel = 5;

        // War of interest: the odds scale with (1 + bias).
        people(ai, a, 30, 'soldier');
        b.resources.gold = 600;
        trust(ai, a, b, -30);
        const base = WAR_APPETITE.expansionist.odds * (0.5 + (RACES.orc.aggression ?? 0.35)) * ai._warChanceMult(a);
        const roll = base * 0.85;
        const declares = (bias) => {
            ai._councilWarBias = (k) => (k === a.kingdomId ? bias : 0);
            try {
                return Boolean(withRandom(() => ai._considerWar(a, true), roll));
            } finally {
                delete ai._councilWarBias;
            }
        };
        assert.equal(declares(0), true, 'the roll is under the plain odds');
        assert.equal(declares(-WAR_BIAS_MAX), false, 'costly wars hold it back');
        assert.equal(declares(WAR_BIAS_MAX), true);

        // Peace: a loser whose wars cost it sues before the plain exhaustion line, one whose wars paid off holds out.
        const peace = (bias, since) => {
            const r = flatWorld();
            r.ai.aiTick = 5000;
            const x = addVillage(r.ai, new Village('human', 20, 20, r.w), 20, 5);
            const y = addVillage(r.ai, new Village('dwarf', 70, 20, r.w), 20, 5);
            for (const v of [x, y]) Object.assign(v.resources, { gold: 0, iron: 0, stone: 0 });
            atWar(r.ai, x, y);
            const war = r.ai._warLedger(x.kingdomId, y.kingdomId);
            war.since = r.ai.aiTick - since;
            war.deaths = [6, 6];
            r.ai._councilWarBias = () => bias;
            withRandom(() => r.ai._evaluatePeace(), 0.5);
            return !x.isAtWarWith(y.id);
        };
        assert.equal(peace(0, 1000), true, 'worn out: peace');
        assert.equal(peace(WAR_BIAS_MAX, 1000), false, 'its wars paid off: it fights on');
        assert.equal(peace(0, 200), false, 'not yet worn out');
        assert.equal(peace(-0.2, 200), true, 'its wars cost it: it sues sooner');
    });

    test('T7 treaty decisions read the council: pacts and fealty against war, betrayal and independence with it, renewals too', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('human', 20, 20, w), 20, 5);
        const b = addVillage(ai, new Village('dwarf', 70, 20, w), 20, 5);
        for (const v of [a, b]) for (const [i, e] of people(ai, v, 5).entries()) if (i < 2) e.caste = 'noble';
        trust(ai, a, b, 10);
        ai._councilWarBias = (k) => (k === b.kingdomId ? -0.2 : 0.1);
        assert.equal(ai._treatyBias(b.kingdomId, 'nap'), 0.2, 'a realm whose wars cost it wants a pact');
        assert.equal(ai._treatyBias(a.kingdomId, 'betrayal'), 0.1);
        assert.equal(ai._treatyBias(a.kingdomId, 'independence'), 0.1);
        assert.equal(ai._treatyBias(a.kingdomId, 'overlord'), 0);
        for (const [k, sign] of Object.entries(TREATY_WAR_BIAS)) assert.ok([-1, -0.5, 0, 0.5, 1].includes(sign), k);
        // Proposals: each side's score gets its council's bias unless one is given.
        const seen = [];
        const real = ai._napScore.bind(ai);
        ai._napScore = (s, o, bias, view) => {
            seen.push([s.kingdomId, bias]);
            return real(s, o, bias, view);
        };
        withRandom(() => ai._proposeTreaty('nap', a, b), 0.5);
        assert.deepEqual(seen.slice(0, 2), [[a.kingdomId, -0.1], [b.kingdomId, 0.2]]);
        seen.length = 0;
        ai.treaties.delete(treatyKey(a.kingdomId, b.kingdomId, 'nap'));
        withRandom(() => ai._updateTreatyProposals(), 0.01);
        assert.ok(seen.some(([k, bias]) => k === b.kingdomId && bias === 0.2), 'the envoys weigh it too');
        // Renewal of an expiring pact.
        ai._formTreaty('nap', a.kingdomId, b.kingdomId);
        const t = ai._treaty(a.kingdomId, b.kingdomId, 'nap');
        t.until = ai.aiTick;
        seen.length = 0;
        withRandom(() => ai._treatyUpkeep(treatyKey(a.kingdomId, b.kingdomId, 'nap'), t), 0.5);
        assert.deepEqual(seen.map(([k, bias]) => [k, bias]).sort((x, y) => x[0] - y[0]), [[a.kingdomId, -0.1], [b.kingdomId, 0.2]].sort((x, y) => x[0] - y[0]));
        delete ai._napScore;
        // A vassal weighing a rising: its bias goes in.
        let indep = null;
        const realIndep = ai._independenceScore.bind(ai);
        ai._independenceScore = (s, o, bias) => {
            indep = bias;
            return realIndep(s, o, bias);
        };
        ai._formTreaty('vassal', a.kingdomId, b.kingdomId, { overlord: a.kingdomId, vassal: b.kingdomId, nextPayment: ai.aiTick + 100, paid: 0 });
        const vt = ai._treaty(a.kingdomId, b.kingdomId, 'vassal');
        withRandom(() => ai._treatyUpkeep(treatyKey(a.kingdomId, b.kingdomId, 'vassal'), vt), 0.99);
        assert.equal(indep, -0.2);
        delete ai._independenceScore;
        // Betrayal from _considerWar.
        let betray = null;
        ai._betrayalScore = (v, p, bias) => {
            betray = bias;
            return -1;
        };
        ai._overlordOf = () => null;
        ai._pickWarTarget = (v, sat, out) => {
            out.bound = { target: b, score: 5, gain: 3, winP: 0.9, reason: 'land' };
            return null;
        };
        withRandom(() => ai._considerWar(a, true), 0.5);
        assert.equal(betray, 0.1);
    });

    test('T7 save: councils round-trip (sparse values, visits, the decree in force); malformed councils are rejected; older saves have none', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('human', 20, 20, w), 20, 5);
        const b = addVillage(ai, new Village('orc', 70, 20, w), 20, 5);
        const c = createCouncil();
        councilLearn(c, 0, 'expand_realm', 0.25);
        councilLearn(c, 0, 'expand_realm', 0.75);
        councilLearn(c, CTX_WAR | CTX_POOR, 'total_war', -0.5);
        c.arm = 'expand_realm';
        ai.councils.set(a.kingdomId, c);
        ai.councils.set(b.kingdomId, createCouncil()); // nothing learned yet
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        assert.ok(Array.isArray(save.councils));
        const sa = save.councils.find((x) => x.kingdom === a.kingdomId);
        assert.equal(sa.q.length, 4, 'sparse: two learned cells');
        const { w: w2, ai: ai2 } = flatWorld();
        SaveManager.deserialize(engine(w2, ai2), JSON.parse(JSON.stringify(save)));
        const a2 = ai2.villages[0];
        const c2 = ai2.councils.get(a2.kingdomId);
        assert.ok(c2, 'council restored under the remapped kingdom');
        assert.equal(c2.arm, 'expand_realm');
        assert.equal(councilValue(c2, 0, 'expand_realm'), councilValue(c, 0, 'expand_realm'));
        assert.equal(councilValue(c2, CTX_WAR | CTX_POOR, 'total_war'), -0.5);
        assert.deepEqual(Array.from(c2.n), Array.from(c.n));
        assert.equal(c2.updates, 3);
        assert.equal(c2.pending, null, 'a load opens a fresh horizon');
        // Re-serialising gives the same councils.
        assert.deepEqual(SaveManager.serialize(engine(w2, ai2)).councils.map((x) => ({ ...x, kingdom: 0 })), save.councils.map((x) => ({ ...x, kingdom: 0 })));

        const bad = [
            (s) => { s.councils = 'x'; },
            (s) => { s.councils[0] = 7; },
            (s) => { s.councils[0].kingdom = 'k'; },
            (s) => { s.councils[0].arm = 'party'; },
            (s) => { s.councils[0].q = [0, 'x']; },
            (s) => { s.councils[0].n = [0, -1]; },
            (s) => { s.councils[0].n = [9999, 1]; },
            (s) => { s.councils[0].updates = -2; },
        ];
        for (const mutate of bad) {
            const s = JSON.parse(JSON.stringify(save));
            mutate(s);
            const { w: w4, ai: ai4 } = flatWorld(80);
            const keep = addVillage(ai4, new Village('dwarf', 30, 30, w4));
            assert.throws(() => SaveManager.deserialize(engine(w4, ai4), s), /Corrupt save/, String(mutate));
            assert.deepEqual(ai4.villages, [keep], 'live world untouched');
        }
        // A save without councils (v7, or before this task) loads with none.
        const old = JSON.parse(JSON.stringify(save));
        delete old.councils;
        const { w: w5, ai: ai5 } = flatWorld();
        SaveManager.deserialize(engine(w5, ai5), old);
        assert.equal(ai5.councils.size, 0);
    });

    test('T7 visibility: the inspector says what the council favours, in en, vi and it', () => {
        for (const lang of ['en', 'vi', 'it']) {
            for (const k of ['insp.council', 'insp.councilAtWar', 'insp.councilLessons']) {
                assert.ok(typeof DICTIONARY[lang][k] === 'string' && DICTIONARY[lang][k].length > 0, `${lang}: ${k}`);
            }
        }
        const main = fs.readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
        assert.match(main, /insp\.council'/);
        assert.match(main, /councilFavours/);
    });
}
