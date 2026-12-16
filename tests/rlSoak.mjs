// revo_v29 Task 8 (fast variant of tools/rlSoak.mjs): RL decision cost and seeded determinism
// with the brain fully active (era frozen at T5: MLP prior, free will, culture).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { buildFeatureVec12, bestAllowedScore, createCulturalBrain, encodeState, profileFor, selectAction, tdUpdate } from '../js/rlBrain.js';
import { predictMlpLogits, setMlpWeightsOverride, unflattenMlp, MLP_PARAMS } from '../js/rlMlp.js';
import { setSimRandomOverride } from '../js/simContext.js';

/** Small deterministic weights so the prior is exercised whether or not trained ones ship. */
function testWeights() {
    const theta = new Float32Array(MLP_PARAMS);
    for (let i = 0; i < MLP_PARAMS; i++) theta[i] = Math.sin(i * 12.9898) * 0.2;
    const W = unflattenMlp(theta);
    return { 3: W, 4: W, 5: W, 6: W };
}

function frozenRun(seed, era, ticks) {
    const w = new World(120, 120, 16);
    w.generate('continents', seed);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    for (let t = 1; t <= ticks; t++) {
        if (t % 20 === 1) for (const v of ai.villages) v.techLevel = era;
        w.step();
        ai.step(0.05);
    }
    const civ = ai.entities.filter((e) => e.rl);
    let q = 0;
    for (const v of ai.villages) for (let i = 0; i < v.rlCulture.qTable.length; i++) q += v.rlCulture.qTable[i] * ((i % 97) + 1);
    return {
        decisions: civ.reduce((n, e) => n + e.rl.decisions, 0),
        actions: civ.map((e) => `${e.id}:${e.rl.action}:${e.rl.lastSource}`).join(','),
        culture: q.toFixed(6),
        defiance: ai.villages.reduce((n, v) => n + v.rlCulture.defianceCount, 0),
        pop: civ.filter((e) => e.isAlive()).length,
    };
}

export default function register(test) {
    test('RL cost: a full decision (features, MLP, choice, TD bootstrap, update) stays far below the tick budget', () => {
        setMlpWeightsOverride(testWeights());
        setSimRandomOverride(() => 0.5);
        try {
            const culture = createCulturalBrain('human');
            const personalQ = new Map();
            const feat = new Float32Array(12);
            const logits = new Float32Array(9);
            const p = profileFor(5);
            const N = 4000;
            const run = () => {
                for (let i = 0; i < N; i++) {
                    const threat = i % 4;
                    buildFeatureVec12({ hpRatio: 0.8, hunger: 40, threat, nearestThreatDist: 4, vision: 9.5, food: 50, foodTarget: 60, materials: 80, materialTarget: 90, danger: 0, era: 5, personality: 'brave', decreeFit: 1, betaSelf: p.betaSelf, mastery: 0.1 }, feat);
                    predictMlpLogits(feat, 5, logits);
                    const ctx = {
                        era: 5, hpRatio: 0.8, hunger: 40, threat, urgency: i % 3, decreeFit: 1, crisis: false, taskBoardEmpty: false,
                        hasConstruction: true, atShelter: false, canSkirmish: true, villagePop: 20, personality: 'brave',
                        qCult: culture.qTable, cultureShare: 0.9, personalQ, mlp: logits, state: 0,
                    };
                    ctx.state = encodeState({ hp: 2, hunger: 1, threat, urgency: ctx.urgency, decreeFit: 1 });
                    const pick = selectAction(ctx);
                    tdUpdate(personalQ, culture, ctx.state, pick.action, 0.1, bestAllowedScore(ctx), pick.score, p, 0.5);
                }
            };
            run(); // warm-up
            const t0 = performance.now();
            run();
            const perDecisionUs = ((performance.now() - t0) / N) * 1000;
            // ~25 decisions/tick at most in a 600-citizen world (3–5 s windows, 20 ticks/s) → < 0.08 ms needs < 3 µs.
            assert.ok(perDecisionUs < 10, `per decision ${perDecisionUs.toFixed(2)} µs`);
        } finally {
            setSimRandomOverride(null);
            setMlpWeightsOverride(null);
        }
    });

    test('RL determinism: a seeded 2000-tick T5 world with the full brain runs identically twice', () => {
        setMlpWeightsOverride(testWeights());
        try {
            const a = frozenRun(4242, 5, 2000);
            const b = frozenRun(4242, 5, 2000);
            assert.ok(a.decisions > 200, `the brain decided (${a.decisions})`);
            assert.deepEqual(a, b);
        } finally {
            setMlpWeightsOverride(null);
        }
    });
}
