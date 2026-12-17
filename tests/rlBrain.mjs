// revo_v29 RL brain core: era cognitive profiles, discrete state, action masks, ε-greedy selection,
// TD update, reward and the sparse Int16 packing used by saves. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { setSimRandomOverride } from '../js/simContext.js';
import {
    ERA_COGNITIVE_PROFILE, profileFor, MacroAction, N_ACTIONS, N_STATES,
    encodeState, bucketHp, bucketHunger, buildFeatureVec12, personalityDrive,
    getActionMask, computeBiologicalBias, scoreActions, selectAction, tdUpdate, rewardTotal,
    createCulturalBrain, packSparseInt16, unpackSparseInt16,
} from '../js/rlBrain.js';

function withRandom(fn, value) {
    setSimRandomOverride(typeof value === 'function' ? value : () => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

/** A calm, healthy citizen at `era` with work on the board. */
function ctx(over = {}) {
    return {
        era: 3, hpRatio: 1, hunger: 10, threat: 0, urgency: 0, decreeFit: 1,
        crisis: false, taskBoardEmpty: false, hasConstruction: true, atShelter: false,
        canSkirmish: true, villagePop: 20, personality: null,
        qCult: new Float32Array(N_STATES * N_ACTIONS), cultureShare: 1, personalQ: new Map(), state: 0, mlp: null,
        ...over,
    };
}

export default function register(test) {
    test('RL profiles: the six eras carry the spec table (ε, vision, γ, α, inheritance, β_self, w_mlp, flee hp)', () => {
        assert.equal(N_ACTIONS, 9);
        assert.equal(N_STATES, 216);
        const t1 = ERA_COGNITIVE_PROFILE[1];
        const t6 = ERA_COGNITIVE_PROFILE[6];
        assert.deepEqual([t1.epsilon, t1.vision, t1.gamma, t1.alpha, t1.inherit, t1.betaSelf, t1.wMlp, t1.fleeHp], [0.58, 3.5, 0.15, 0.08, 0, 0, 0, 0.22]);
        assert.deepEqual([t6.epsilon, t6.vision, t6.gamma, t6.alpha, t6.inherit, t6.betaSelf, t6.wMlp, t6.fleeHp], [0.04, 11, 0.92, 0.3, 0.95, 0.65, 0.65, 0.45]);
        assert.equal(ERA_COGNITIVE_PROFILE[3].wMlp, 0.15);
        assert.equal(ERA_COGNITIVE_PROFILE[4].inherit, 0.8);
        assert.equal(profileFor(0), t1);
        assert.equal(profileFor(9), t6);
        for (let e = 1; e < 6; e++) {
            assert.ok(ERA_COGNITIVE_PROFILE[e + 1].epsilon < ERA_COGNITIVE_PROFILE[e].epsilon, 'mistakes fall with every era');
            assert.ok(ERA_COGNITIVE_PROFILE[e + 1].vision > ERA_COGNITIVE_PROFILE[e].vision, 'vision grows with every era');
        }
    });

    test('RL state: 216 states, one per (hp, hunger, threat, urgency, decreeFit), buckets per the spec', () => {
        const seen = new Set();
        for (let hp = 0; hp < 3; hp++) for (let hunger = 0; hunger < 3; hunger++) for (let threat = 0; threat < 4; threat++)
            for (let urgency = 0; urgency < 3; urgency++) for (let decreeFit = 0; decreeFit < 2; decreeFit++) {
                const s = encodeState({ hp, hunger, threat, urgency, decreeFit });
                assert.ok(s >= 0 && s < N_STATES);
                seen.add(s);
            }
        assert.equal(seen.size, 216);
        assert.deepEqual([bucketHp(0.9), bucketHp(0.65), bucketHp(0.3), bucketHp(0.29)], [0, 1, 1, 2]);
        assert.deepEqual([bucketHunger(34), bucketHunger(35), bucketHunger(75), bucketHunger(76)], [0, 1, 1, 2]);
    });

    test('RL features: twelve values clamped to [0, 1] (personality drive in [-1, 1])', () => {
        const out = new Float32Array(12);
        buildFeatureVec12({
            hpRatio: 1.4, hunger: 130, threat: 3, nearestThreatDist: 20, vision: 5, food: 50, foodTarget: 100,
            materials: 300, materialTarget: 100, danger: 0.5, era: 6, personality: 'pacifist', decreeFit: 1, betaSelf: 0.65, mastery: 0.2,
        }, out);
        assert.deepEqual(Array.from(out, (v) => Math.round(v * 100) / 100), [1, 1, 1, 1, 0.5, 1, 0.5, 1, -0.9, 1, 0.65, 0.2]);
        assert.equal(personalityDrive('berserker'), 1);
        assert.equal(personalityDrive('unknown'), 0);
    });

    test('RL masks: rest is never masked, skirmish waits for T3, self-pursuit for T4 and peace', () => {
        const m = new Uint8Array(9);
        getActionMask(ctx({ era: 1, threat: 0, taskBoardEmpty: true, hasConstruction: false, atShelter: true, hpRatio: 0.1, hunger: 95 }), m);
        assert.equal(m[MacroAction.REST_RECOVER], 1);
        assert.equal(m[MacroAction.FOLLOW_DECREE], 0, 'empty board, no decree work');
        assert.equal(m[MacroAction.BUILD_INFRA], 0, 'nothing to build');
        assert.equal(m[MacroAction.HUNT_HIGH_REWARD], 0, 'too weak / starving to hunt');
        assert.equal(m[MacroAction.ENGAGE_COMBAT], 0, 'no foe in sight');
        assert.equal(m[MacroAction.FLEE_TO_SHELTER], 0, 'already sheltered with no threat');
        getActionMask(ctx({ era: 2, threat: 2 }), m);
        assert.equal(m[MacroAction.TACTICAL_SKIRMISH], 0, 'skirmish locked before T3');
        assert.equal(m[MacroAction.ENGAGE_COMBAT], 1);
        getActionMask(ctx({ era: 3, threat: 2 }), m);
        assert.equal(m[MacroAction.TACTICAL_SKIRMISH], 1);
        assert.equal(m[MacroAction.SELF_PURSUIT], 0, 'self-pursuit locked before T4');
        getActionMask(ctx({ era: 4 }), m);
        assert.equal(m[MacroAction.SELF_PURSUIT], 1);
        getActionMask(ctx({ era: 6, crisis: true }), m);
        assert.equal(m[MacroAction.SELF_PURSUIT], 0, 'no self-pursuit while the town hall is in danger');
        getActionMask(ctx({ era: 3, threat: 1, hpRatio: 0.2 }), m);
        assert.equal(m[MacroAction.ENGAGE_COMBAT], 0, 'too hurt to engage');
        getActionMask(ctx({ era: 1, threat: 1, hpRatio: 0.2, personality: 'berserker' }), m);
        assert.equal(m[MacroAction.ENGAGE_COMBAT], 1, 'a T1 berserker fights on');
    });

    test('RL instinct: the T1 small-tribe protection biases rest / shelter only at era 1 with pop <= 4', () => {
        const small = ctx({ era: 1, villagePop: 4 });
        const big = ctx({ era: 1, villagePop: 5 });
        const later = ctx({ era: 2, villagePop: 4 });
        for (const a of [MacroAction.REST_RECOVER, MacroAction.FLEE_TO_SHELTER]) {
            assert.ok(Math.abs(computeBiologicalBias(small, a) - computeBiologicalBias(big, a) - 0.25) < 1e-9);
            assert.equal(computeBiologicalBias(later, a), computeBiologicalBias(big, a));
        }
        assert.equal(computeBiologicalBias(small, MacroAction.FORAGE_SAFE), computeBiologicalBias(big, MacroAction.FORAGE_SAFE));
    });

    test('RL score: (1-β)·share·Q_culture + β·Q_personal + clamp(w_mlp·mlp, ±0.15) + instinct', () => {
        const c = ctx({ era: 6, state: 5, cultureShare: 0.5 });
        c.qCult[5 * 9 + MacroAction.BUILD_INFRA] = 4;
        c.personalQ.set(5 * 9 + MacroAction.BUILD_INFRA, 2);
        c.mlp = new Float32Array(9);
        c.mlp[MacroAction.BUILD_INFRA] = 1;
        const out = new Float32Array(9);
        scoreActions(c, out);
        const p = ERA_COGNITIVE_PROFILE[6];
        const want = (1 - p.betaSelf) * 0.5 * 4 + p.betaSelf * 2 + Math.min(0.15, p.wMlp * 1) + computeBiologicalBias(c, MacroAction.BUILD_INFRA);
        assert.ok(Math.abs(out[MacroAction.BUILD_INFRA] - want) < 1e-5);
    });

    test('RL select: ε-greedy through simRandom — explores among allowed actions, else takes the best', () => {
        const c = ctx({ era: 1, state: 0 });
        c.qCult.fill(0);
        // Greedy branch (roll above ε): the hungry instinct wins at T1.
        const greedy = withRandom(() => selectAction(ctx({ era: 1, hunger: 80 })), 0.99);
        assert.equal(greedy.action, MacroAction.REST_RECOVER);
        assert.equal(greedy.source, 'instinct');
        // Explore branch (roll below ε): the second roll picks among unmasked actions only.
        const rolls = [0.0, 0.999];
        let i = 0;
        const explored = withRandom(() => selectAction(ctx({ era: 1, threat: 0, atShelter: true })), () => rolls[i++]);
        const m = new Uint8Array(9);
        getActionMask(ctx({ era: 1, threat: 0, atShelter: true }), m);
        assert.equal(m[explored.action], 1);
        assert.equal(explored.source, 'instinct');
        // Same rolls, same choice.
        i = 0;
        assert.equal(withRandom(() => selectAction(ctx({ era: 1, threat: 0, atShelter: true })), () => rolls[i++]).action, explored.action);
        // Culture decides at T6 when its Q dominates.
        const t6 = ctx({ era: 6, state: 3 });
        t6.qCult[3 * 9 + MacroAction.BUILD_INFRA] = 10;
        const pick = withRandom(() => selectAction(t6), 0.99);
        assert.equal(pick.action, MacroAction.BUILD_INFRA);
        assert.equal(pick.source, 'culture');
    });

    test('RL learning: TD error moves personal Q by α and culture by α·transfer, culture clamped to ±12', () => {
        const culture = createCulturalBrain('human');
        assert.equal(culture.qTable.length, 1944);
        const personalQ = new Map();
        const p = ERA_COGNITIVE_PROFILE[3];
        const err = tdUpdate(personalQ, culture, 7, 2, 1.0, 0.5, 0.2, p, 0.5);
        const want = 1.0 + p.gamma * 0.5 - 0.2;
        assert.ok(Math.abs(err - want) < 1e-6);
        assert.ok(Math.abs(personalQ.get(7 * 9 + 2) - p.alpha * want) < 1e-6);
        assert.ok(Math.abs(culture.qTable[7 * 9 + 2] - p.alpha * 0.5 * want) < 1e-6);
        culture.qTable[0] = 11.99;
        tdUpdate(personalQ, culture, 0, 0, 1000, 0, 0, p, 1);
        assert.equal(culture.qTable[0], 12);
    });

    test('RL reward: survival + civic + β_self·intrinsic − 0.05, with the critical penalty', () => {
        const calm = rewardTotal({ dHp: 0.1, dHunger: 0.2, critical: false, civic: 0.6, intrinsic: 0.7 }, 6);
        assert.ok(Math.abs(calm - (1.2 * 0.1 - 0.8 * 0.2 + 0.6 + 0.65 * 0.7 - 0.05)) < 1e-9);
        const dire = rewardTotal({ dHp: 0, dHunger: 0, critical: true, civic: 0, intrinsic: 5 }, 1);
        assert.ok(Math.abs(dire - (-2.0 - 0.05)) < 1e-9, 'T1 ignores intrinsic (β_self 0)');
    });

    test('RL save packing: sparse Int16 round-trip within 0.005, zeros skipped', () => {
        const q = new Float32Array(1944);
        q[3] = 1.2345;
        q[1000] = -11.999;
        q[1943] = 0.001;
        const packed = packSparseInt16(q);
        assert.equal(packed.length, 4, 'two cells kept; 0.001 quantises to 0 and is dropped');
        const back = unpackSparseInt16(packed, new Float32Array(1944));
        for (let i = 0; i < 1944; i++) assert.ok(Math.abs(back[i] - q[i]) < 0.005, `cell ${i}`);
        const m = new Map([[12, 0.5], [40, -3.25]]);
        const mb = unpackSparseInt16(packSparseInt16(m), new Map());
        assert.equal(mb.get(12), 0.5);
        assert.equal(mb.get(40), -3.25);
        assert.deepEqual(unpackSparseInt16(null, new Map()), new Map());
    });
}
