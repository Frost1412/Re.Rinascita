// Civ-intelligence Task 2: citizen cognition correctness (the RL brain). Q-only TD target, no
// double-counted culture at birth, no personal Q at T1, culture inherited by new villages and
// provinces, a fresh-decision guard for blood lessons, a bounded MLP prior, probabilistic defiance
// and an honest self_will label. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { setSimRandomOverride } from '../js/simContext.js';
import {
    MacroAction, N_ACTIONS, N_STATES, profileFor, encodeState, bucketHp, bucketHunger, buildFeatureVec12,
    scoreActions, selectAction, bestAllowedScore, tdUpdate, inheritCulture, inheritVillageCulture,
    createCulturalBrain, createEntityBrain, defianceChance, MLP_CONTRIB_CLAMP, SELF_WILL_MIN, RL_FREE_WILL_ERA,
} from '../js/rlBrain.js';
import { predictMlpPrior } from '../js/rlMlp.js';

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

function addVillage(ai, v, era = 3, pop = 10) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.population = pop;
    v.resources.food = 300;
    v.techLevel = era;
    return v;
}

function citizen(ai, race, x, y, v) {
    const e = new Entity(race, x, y, v.id);
    e.age = e.maxAge * 0.3;
    e.role = 'worker';
    e.profession = 'builder';
    e.personality = null;
    e.traits = [];
    e.hunger = 0;
    ai._registerEntity(e);
    return e;
}

function withRandom(fn, value) {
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

/** A calm, healthy citizen context at `era` with work on the board. */
function ctx(over = {}) {
    return {
        era: 3, hpRatio: 1, hunger: 10, threat: 0, urgency: 0, decreeFit: 1,
        crisis: false, taskBoardEmpty: false, hasConstruction: true, atShelter: false,
        canSkirmish: true, villagePop: 20, personality: null,
        qCult: new Float32Array(N_STATES * N_ACTIONS), cultureShare: 1, personalQ: new Map(), state: 0, mlp: null,
        ...over,
    };
}

const nonZero = (q) => q.reduce((n, x) => n + (x !== 0 ? 1 : 0), 0);

/** Culture with a few learned cells. */
function learnedCulture(race = 'human') {
    const c = createCulturalBrain(race);
    c.qTable[10] = 2;
    c.qTable[50] = -4;
    c.qTable[700] = 8;
    c.visited = 3;
    return c;
}

export default function register(test) {
    console.log('\n=== CIV INTEL T2: CITIZEN COGNITION (RL BRAIN) ===');

    test('T2 item 1: the TD bootstrap and the stored score are Q-only (no instinct, no MLP)', () => {
        const mlp = new Float32Array(N_ACTIONS).fill(0);
        mlp[MacroAction.FORAGE_SAFE] = 2;
        // Empty tables: instinct and MLP push the full scores above 0, the Q-only values stay 0.
        const c = ctx({ era: 6, hunger: 80, mlp });
        assert.equal(bestAllowedScore(c), 0, 'max over Q-only scores of an empty table');
        const pick = withRandom(() => selectAction(c), 0.99);
        assert.ok(pick.score > 0, 'the choice itself still weighs instinct');
        assert.equal(pick.q, 0, 'the score kept for TD is Q-only');
        // With learned Q the bootstrap is (1-β)·share·Q_culture + β·Q_personal of the best allowed action.
        const p = profileFor(6);
        c.state = 4;
        c.cultureShare = 0.5;
        c.qCult[4 * 9 + MacroAction.BUILD_INFRA] = 3;
        c.personalQ.set(4 * 9 + MacroAction.BUILD_INFRA, 1);
        assert.ok(Math.abs(bestAllowedScore(c) - ((1 - p.betaSelf) * 0.5 * 3 + p.betaSelf * 1)) < 1e-6);

        // In the citizen loop: the first decision of a blank mind stores a Q-only score of 0.
        withRandom(() => {
            const { w, ai } = flatWorld(50);
            const v = addVillage(ai, new Village('human', 20, 20, w), 5);
            const e = citizen(ai, 'human', 22, 23, v);
            e.hunger = 60; // REST / FOLLOW_DECREE carry instinct bias
            ai._rebuildSpatialHash();
            e.rl.evalTimer = 0;
            e._rlTick(0.25, ai, v, false, null);
            assert.equal(e.rl.decisions, 1);
            assert.equal(e.rl.lastScore, 0, `stored score ${e.rl.lastScore}`);
        }, 0.99);
    });

    test('T2 item 2: a newborn takes the era share of the culture once, not twice', () => {
        const culture = learnedCulture();
        const rl = createEntityBrain();
        inheritCulture(rl, culture, 6);
        assert.equal(rl.cultureShare, 0.95);
        assert.equal(rl.personalQ.size, 0, 'the culture is not copied into personal Q');
        const p = profileFor(6);
        const out = new Float32Array(N_ACTIONS);
        const s = Math.floor(700 / 9);
        scoreActions(ctx({ era: 6, state: s, qCult: culture.qTable, cultureShare: rl.cultureShare, personalQ: rl.personalQ }), out);
        const a = 700 % 9;
        const bias = out[a] - (1 - p.betaSelf) * 0.95 * 8;
        // An empty-Q reference gives the instinct alone.
        const ref = scoreActions(ctx({ era: 6, state: s }), new Float32Array(N_ACTIONS));
        assert.ok(Math.abs(bias - ref[a]) < 1e-5, 'the culture counts once at scoring');
    });

    test('T2 item 3: no personal Q is written at T1 (β_self 0); the culture still learns', () => {
        const culture = createCulturalBrain('human');
        const personalQ = new Map();
        tdUpdate(personalQ, culture, 7, 2, 1.0, 0, 0, profileFor(1), 0.25);
        assert.equal(personalQ.size, 0, 'T1 keeps no personal Q');
        assert.ok(culture.qTable[7 * 9 + 2] > 0, 'the village still remembers');
        tdUpdate(personalQ, culture, 7, 2, 1.0, 0, 0, profileFor(2), 0.25);
        assert.equal(personalQ.size, 1, 'from T2 the self learns');
    });

    test('T2 item 4: new villages and provinces start from the mother / captor culture × the era share', () => {
        // Pure helper: share × source, the target's own knowledge kept where the source knows nothing.
        const src = learnedCulture();
        const dst = createCulturalBrain('elf');
        dst.qTable[3] = -1;
        inheritVillageCulture(dst, src, 4);
        assert.ok(Math.abs(dst.qTable[700] - 0.8 * 8) < 1e-6 && Math.abs(dst.qTable[50] + 0.8 * 4) < 1e-6);
        assert.equal(dst.qTable[3], -1, 'own knowledge kept');
        assert.equal(dst.visited, 4);
        assert.ok(Math.abs(dst.avgMastery - 4 / 1944) < 1e-9);
        const t1 = createCulturalBrain('human');
        inheritVillageCulture(t1, src, 1);
        assert.equal(nonZero(t1.qTable), 0, 'a T1 mother has nothing to hand on (share 0)');

        // Colony (overland or by sea).
        {
            const { w, ai } = flatWorld(80);
            const home = addVillage(ai, new Village('dwarf', 15, 15, w), 5);
            home.rlCulture = learnedCulture('dwarf');
            const colony = ai._settleExpedition({ targetLand: { x: 60, y: 60 }, passengers: [] }, home);
            assert.ok(colony, 'colony founded');
            assert.notEqual(colony.rlCulture, home.rlCulture, 'its own table');
            assert.ok(Math.abs(colony.rlCulture.qTable[700] - profileFor(5).inherit * 8) < 1e-5, 'colony inherits');
        }
        // Rebels.
        {
            const { w, ai } = flatWorld(80);
            const capital = addVillage(ai, new Village('human', 40, 40, w), 4);
            capital.rlCulture = learnedCulture();
            capital.stability = 5;
            const members = Array.from({ length: 12 }, (_, i) => citizen(ai, 'human', 40 + (i % 4) * 0.5, 41, capital));
            withRandom(() => ai._tryRebellion(capital, members, 1), 0.0);
            const rebels = ai.villages.find((v) => v !== capital);
            assert.ok(rebels, 'rebel village founded');
            assert.ok(Math.abs(rebels.rlCulture.qTable[700] - profileFor(4).inherit * 8) < 1e-5, 'rebels inherit');
        }
        // Refuge (exodus) and diaspora homeland.
        {
            const { w, ai } = flatWorld(80);
            const o = addVillage(ai, new Village('orc', 10, 10, w), 3);
            const e = addVillage(ai, new Village('elf', 30, 30, w), 3);
            e.rlCulture = learnedCulture('elf');
            ai._setKingdomRelation(o.kingdomId, e.kingdomId, 'war');
            Array.from({ length: 4 }, (_, i) => citizen(ai, 'elf', 30 + i * 0.3, 31, e));
            e.captureProgress = 30;
            const refuge = withRandom(() => ai._tryExodus(e, 6), lcg(3));
            assert.ok(refuge, 'refuge founded');
            assert.ok(Math.abs(refuge.rlCulture.qTable[700] - profileFor(3).inherit * 8) < 1e-5, 'refuge inherits');

            const { w: w2, ai: ai2 } = flatWorld(80);
            const host = addVillage(ai2, new Village('human', 15, 15, w2), 6);
            host.rlCulture = learnedCulture();
            Array.from({ length: 3 }, (_, i) => citizen(ai2, 'elf', 15 + i, 16, host));
            const home = withRandom(() => ai2._tryDiasporaHomeland(), lcg(5));
            assert.ok(home && home.race === 'elf', 'homeland founded');
            assert.ok(Math.abs(home.rlCulture.qTable[700] - profileFor(6).inherit * 8) < 1e-5, 'the exiles bring what they learned');
        }
        // Province (distant conquest): the captor's ways where it knows something.
        {
            const { w, ai } = flatWorld(120);
            const captor = addVillage(ai, new Village('orc', 10, 10, w), 5);
            const city = addVillage(ai, new Village('human', 100, 100, w), 3);
            captor.rlCulture = learnedCulture('orc');
            city.rlCulture.qTable[3] = -1;
            ai._conquerVillage(city, captor, []);
            assert.ok(ai.villages.includes(city), 'kept as a province');
            assert.ok(Math.abs(city.rlCulture.qTable[700] - profileFor(5).inherit * 8) < 1e-5, 'province learns the captor culture');
            assert.equal(city.rlCulture.qTable[3], -1, 'its own lessons survive');
        }
    });

    test('T2 item 5: a blood lesson needs a fresh decision even when reflexes kept _rlTick from running', () => {
        const setup = () => {
            const { w, ai } = flatWorld(50);
            const v = addVillage(ai, new Village('human', 25, 25, w), 3);
            const e = citizen(ai, 'human', 25, 27, v);
            // Badly hurt when it chooses: a telling state (a choice made in a quiet one teaches nothing).
            e.hp = e.maxHp * 0.25;
            ai._rebuildSpatialHash();
            withRandom(() => {
                e.rl.evalTimer = 0;
                e._rlTick(0.25, ai, v, false, null);
            }, 0.99);
            assert.equal(e.rl.decisions, 1);
            return { ai, v, e };
        };
        // Plague / fire / rout reflexes return before _rlTick: the window timer freezes, the clock does not.
        const stale = setup();
        stale.e.rl.evalTimer = 2; // frozen mid-window
        stale.ai.aiTick += 30 * 20; // 30 s later
        stale.e.hp = 0;
        stale.ai.step(0.05);
        assert.equal(stale.e.isAlive(), false);
        assert.equal(stale.v.rlCulture.lessonsLearned, 0, 'a 30 s old choice is not to blame');

        const fresh = setup();
        fresh.ai.aiTick += 20; // 1 s later, inside the window
        fresh.e.hp = 0;
        fresh.ai.step(0.05);
        assert.equal(fresh.v.rlCulture.lessonsLearned, 1, 'a death inside the window teaches');
    });

    test('T2 item 6: the MLP prior is normalised and each contribution clamped to ±0.15', () => {
        assert.equal(MLP_CONTRIB_CLAMP, 0.15);
        const mlp = new Float32Array(N_ACTIONS);
        mlp[MacroAction.FORAGE_SAFE] = 3;
        mlp[MacroAction.REST_RECOVER] = -3;
        mlp[MacroAction.BUILD_INFRA] = 0.1;
        const out = new Float32Array(N_ACTIONS);
        const base = new Float32Array(N_ACTIONS);
        scoreActions(ctx({ era: 6, mlp }), out);
        scoreActions(ctx({ era: 6 }), base);
        for (let a = 0; a < N_ACTIONS; a++) assert.ok(Math.abs(out[a] - base[a]) <= 0.15 + 1e-6, `action ${a}: ${out[a] - base[a]}`);
        assert.ok(Math.abs(out[MacroAction.BUILD_INFRA] - base[MacroAction.BUILD_INFRA] - profileFor(6).wMlp * 0.1) < 1e-6, 'small ones pass');

        // The prior the citizen gets is z-normalised: mean 0, unit spread.
        const f = new Float32Array(12);
        const l = new Float32Array(N_ACTIONS);
        buildFeatureVec12({ hpRatio: 0.5, hunger: 40, threat: 1, nearestThreatDist: 3, vision: 9, food: 30, foodTarget: 60, materials: 40, materialTarget: 80, danger: 0.2, era: 5, personality: 'brave', decreeFit: 1, betaSelf: 0.48, mastery: 0.1 }, f);
        if (predictMlpPrior(f, 5, l)) {
            const mean = l.reduce((n, x) => n + x, 0) / N_ACTIONS;
            const sd = Math.sqrt(l.reduce((n, x) => n + (x - mean) ** 2, 0) / N_ACTIONS);
            assert.ok(Math.abs(mean) < 1e-5 && Math.abs(sd - 1) < 1e-4, `mean ${mean} sd ${sd}`);
        }
    });

    test('T2 item 6: with the shipped weights the brain ranks (hurt, threat 3) apart from (healthy, calm, hungry) at T3..T6', () => {
        const top = (era, hpRatio, hunger, threat) => {
            const p = profileFor(era);
            const f = new Float32Array(12);
            const l = new Float32Array(N_ACTIONS);
            buildFeatureVec12({ hpRatio, hunger, threat, nearestThreatDist: threat ? 2 : Infinity, vision: p.vision, food: 40, foodTarget: 60, materials: 60, materialTarget: 80, danger: threat ? 0.6 : 0, era, personality: null, decreeFit: 1, betaSelf: p.betaSelf, mastery: 0.02 }, f);
            const has = predictMlpPrior(f, era, l);
            const c = ctx({ era, hpRatio, hunger, threat, canSkirmish: false, cultureShare: p.inherit, mlp: has ? l : null });
            c.state = encodeState({ hp: bucketHp(hpRatio), hunger: bucketHunger(hunger), threat, urgency: 0, decreeFit: 1 });
            return withRandom(() => selectAction(c), 0.99).action;
        };
        for (let era = 3; era <= 6; era++) {
            const hurt = top(era, 0.2, 10, 3);
            const hungry = top(era, 1, 80, 0);
            assert.notEqual(hurt, hungry, `era ${era}: both ${hurt}`);
            assert.ok(hurt === MacroAction.FLEE_TO_SHELTER || hurt === MacroAction.REST_RECOVER, `era ${era}: hurt and outmatched picks ${hurt}`);
        }
    });

    test('T2 item 7: defiance is a chance tied to clash strength; a lazy citizen mostly obeys peacetime decrees', () => {
        const lazy = { personality: 'lazy' };
        const pacifist = { personality: 'pacifist' };
        assert.equal(defianceChance(pacifist, 'total_war'), 1, 'a pacifist can never bear total war');
        const c1 = defianceChance(lazy, 'expand_realm');
        const c2 = defianceChance(lazy, 'golden_renaissance');
        assert.ok(c1 > 0 && c1 <= 0.3 && c2 > 0 && c2 <= 0.3, `lazy ${c1} / ${c2}`);
        assert.equal(defianceChance(lazy, 'total_war'), 0);
        assert.equal(defianceChance({ personality: null }, 'total_war'), 0);
        assert.equal(defianceChance(null, 'total_war'), 0);

        // In the loop: over many observations a lazy T6 citizen finds expand_realm unbearable only sometimes.
        withRandom(() => {
            const { w, ai } = flatWorld(50);
            const v = addVillage(ai, new Village('human', 20, 20, w), 6);
            v.activeDecree = 'expand_realm';
            const e = citizen(ai, 'human', 22, 23, v);
            e.personality = 'lazy';
            ai._rebuildSpatialHash();
            const prof = profileFor(6);
            let clash = 0;
            const N = 400;
            for (let i = 0; i < N; i++) if (e._rlObserve(ai, v, 6, prof, null).ctx.decreeFit === 0) clash++;
            assert.ok(clash > 0 && clash < N * 0.45, `lazy clashes ${clash}/${N}`);
            // Before the free-will era nobody clashes.
            v.techLevel = RL_FREE_WILL_ERA - 1;
            let early = 0;
            for (let i = 0; i < 50; i++) if (e._rlObserve(ai, v, RL_FREE_WILL_ERA - 1, profileFor(4), null).ctx.decreeFit === 0) early++;
            assert.equal(early, 0);
        }, lcg(7));
    });

    test('T2 item 8: self_will only when the personal term leads and exceeds 0.15', () => {
        assert.equal(SELF_WILL_MIN, 0.15);
        const p = profileFor(6);
        const k = (s, a) => s * 9 + a;
        // SELF_PURSUIT picked on instinct alone (an unbearable decree) is not self_will.
        const bare = ctx({ era: 6, decreeFit: 0, state: 1, hasConstruction: false, taskBoardEmpty: true });
        const a = withRandom(() => selectAction(bare), 0.99);
        assert.equal(a.action, MacroAction.SELF_PURSUIT);
        assert.notEqual(a.source, 'self_will');
        // A weak personal lead (β·Q = 0.13) is not self_will either.
        const noBoard = { era: 6, state: 2, taskBoardEmpty: true, hasConstruction: false };
        const weak = ctx(noBoard);
        weak.personalQ.set(k(2, MacroAction.HUNT_HIGH_REWARD), 0.13 / p.betaSelf);
        weak.qCult[k(2, MacroAction.HUNT_HIGH_REWARD)] = 0.01;
        const b = withRandom(() => selectAction(weak), 0.99);
        assert.equal(b.action, MacroAction.HUNT_HIGH_REWARD);
        assert.notEqual(b.source, 'self_will');
        // A strong personal lead is.
        const strong = ctx(noBoard);
        strong.personalQ.set(k(2, MacroAction.HUNT_HIGH_REWARD), 0.5 / p.betaSelf);
        const c = withRandom(() => selectAction(strong), 0.99);
        assert.equal(c.action, MacroAction.HUNT_HIGH_REWARD);
        assert.equal(c.source, 'self_will');
        // Culture leading stays culture.
        const cult = ctx({ ...noBoard, cultureShare: 1 });
        cult.personalQ.set(k(2, MacroAction.HUNT_HIGH_REWARD), 0.3 / p.betaSelf);
        cult.qCult[k(2, MacroAction.HUNT_HIGH_REWARD)] = 2;
        assert.equal(withRandom(() => selectAction(cult), 0.99).source, 'culture');
    });
}
