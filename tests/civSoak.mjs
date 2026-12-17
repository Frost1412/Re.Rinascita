// tools/civSoak.mjs core loop: one seed x 2 years runs headless and the merged summary carries every
// counter later tasks read. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { runSeed, mergeRuns, formatSummary, hookConquests, hookTreaties, hookGoals, hookDecrees, hookCouncil, decreeBand } from '../tools/civSoak.mjs';
import { MacroAction } from '../js/rlBrain.js';

/** A minimal raw run for mergeRuns. */
const fakeRun = () => ({
    seed: 1, years: 1, preset: 'continents', simYearsPerSec: 1, events: {}, eventFirstYear: {}, deaths: {}, deathsOldAge: {}, citizenYears: {},
    campaigns: { byAttackerRace: {}, byKind: {}, byRacePair: {}, outcomes: {}, byAggressorRace: {} },
    wars: { declaredByRace: {}, peaces: 0, peacesByRacePair: {} }, conquests: { annex: {}, province: {} }, cessions: {},
    flips: {}, pairYears: 0, actions: {}, sources: {}, decisions: {}, culture: null,
    perYear: [{ y: 1, villages: 2, kingdoms: 2, pop: 10, citizens: 10, maxEra: 1, eraCnt: [2, 0, 0, 0, 0, 0], atWar: 0, campaigns: 0 }],
    villages: {}, raceExtinct: [], finalVillages: 2,
});

export default function register(test) {
    test('civSoak: 1 seed x 2 years yields a summary with every key counter and restores its hooks', () => {
        const takeDamage = Entity.prototype.takeDamage;
        const setRelation = Village.prototype.setRelation;
        const rlTick = Entity.prototype._rlTick;
        const advanceGoal = Entity.prototype._advanceGoal;
        const completeGoal = Entity.prototype._completeGoal;
        const evaluateDecree = Village.prototype.evaluateDecree;
        const run = runSeed({ seed: 11, years: 2 });
        assert.equal(Village.prototype.evaluateDecree, evaluateDecree, 'decree hook removed');
        assert.equal(Entity.prototype._advanceGoal, advanceGoal, 'goal progress hook removed');
        assert.equal(Entity.prototype._completeGoal, completeGoal, 'goal completion hook removed');
        assert.equal(Entity.prototype.takeDamage, takeDamage, 'damage hook removed');
        assert.equal(Village.prototype.setRelation, setRelation, 'relation hook removed');
        assert.equal(Entity.prototype._rlTick, rlTick, 'decision hook removed');
        assert.equal(run.perYear.length, 2);
        assert.ok(Object.keys(run.events).length > 0, 'world.logEvent keys are counted');

        const S = mergeRuns([run]);
        for (const k of ['nSeeds', 'years', 'simYearsPerSec', 'events', 'keyEvents', 'timeline', 'firstEraYear', 'villagesReachingT6',
            'deathsPer100', 'citizenYears', 'campaigns', 'conquests', 'flips', 'selfWillShare', 'sources',
            'decisionShare', 'forageSafeShareT6', 'followDecreeShareT5', 'cultureCells']) {
            assert.ok(k in S, `summary.${k}`);
        }
        for (const k of ['peace', 'peaceRejected', 'tribute', 'royalMarriage', 'confederation', 'rebellion', 'coup', 'uprising', 'reform']) assert.ok(k in S.keyEvents, `keyEvents.${k}`);
        // Internal politics: rebellions + coups + uprisings, government reforms, the fewest villages a
        // seed ever had, and the population plateau (mean over the run's second half).
        assert.equal(S.internalStrife, S.keyEvents.rebellion + S.keyEvents.coup + S.keyEvents.uprising);
        assert.equal(S.reforms, S.keyEvents.reform);
        assert.equal(S.minVillages.length, 1);
        assert.ok(S.minVillages[0] > 0 && S.minVillages[0] <= S.timeline[0].villages + 1e-9);
        assert.ok(S.popPlateau > 0, 'population plateau');
        for (const k of ['byAttackerRace', 'byKind', 'outcomes', 'byAggressorRace', 'nonOrcShare', 'nonOrcShareNoRaids', 'nonOrcAggressorShare']) assert.ok(k in S.campaigns, `campaigns.${k}`);
        for (const k of ['declaredByRace', 'peaces', 'peacesByRacePair']) assert.ok(k in S.wars, `wars.${k}`);
        assert.ok('victimsT3plus' in S.conquests);
        assert.ok('cessions' in S && 'cessionsT3plus' in S, 'towns ceded by treaty');
        for (const k of ['annex', 'province']) assert.ok(k in S.conquests, `conquests.${k}`);
        for (const k of ['T2', 'T3', 'T4', 'T5', 'T6']) assert.ok(k in S.firstEraYear, `firstEraYear.${k}`);
        assert.ok('perVillagePairPer100y' in S.flips && 'per100yByRacePair' in S.flips);
        assert.ok(S.timeline[0].villages > 0 && S.timeline[0].pop > 0);
        assert.ok(S.citizenYears.T1 > 0 && S.deathsPer100.T1);
        assert.ok(S.simYearsPerSec > 0);
        assert.ok(S.decisionShare.T1 && Object.values(S.decisionShare.T1).reduce((n, x) => n + x, 0) > 0.99, 'T1 decisions counted');
        assert.equal(S.cultureCells.year, 2, 'a 2-year run counts the culture at its last year');
        assert.ok(Number.isInteger(S.cultureCells.bySeed[0]), 'culture cells counted');
        assert.match(formatSummary(S), /flips/);
        // Treaties (civ-intel T5): formed / ended by type and reason, call to arms, betrayals, and the
        // seeds where each type was ever formed.
        for (const k of ['formed', 'ended', 'broken', 'expired', 'renewed', 'callToArms', 'betrayals', 'betrayalRate', 'seedsWith', 'seedsWithAll']) {
            assert.ok(k in S.treaties, `treaties.${k}`);
        }
        assert.match(formatSummary(S), /treaties/);
        // Citizens' minds (civ-intel T6): active goals among adults by era, self_pursuit windows that
        // advanced a goal, goal completions by kind, emigrations and protests.
        for (const k of ['activeShare', 'activeShareT5T6', 'selfPursuitWindows', 'selfPursuitAdvanced', 'selfPursuitAdvanceShare', 'completed', 'completedTotal']) {
            assert.ok(k in S.goals, `goals.${k}`);
        }
        assert.ok('emigrations' in S && 'protests' in S);
        assert.ok(S.goals.activeShare.T1 >= 0 && S.goals.activeShare.T1 <= 1, 'T1 adults sampled');
        assert.match(formatSummary(S), /goals/);
        // State policy (civ-intel T7): decrees issued by era band and what the fixed chain would have
        // issued, their distance, and the council's reward trend per T5+ kingdom.
        for (const k of ['issued', 'fixed', 'share', 'fixedShare', 'tvd', 'councilFollow']) assert.ok(k in S.decrees, `decrees.${k}`);
        assert.ok(Object.values(S.decrees.issued.T1 ?? {}).reduce((n, x) => n + x, 0) > 0, 'T1 decrees counted');
        for (const k of ['kingdoms', 'updates', 'meanReward', 'meanSlope', 'nonNegativeSlopeShare', 'meanHalfChange']) assert.ok(k in S.council, `council.${k}`);
        assert.match(formatSummary(S), /decrees/);
    });

    test('civSoak: the decree hook counts issued and fixed-chain decrees by kingdom era band; the council hook records rewards per kingdom', () => {
        assert.equal(decreeBand(1), 'T1');
        assert.equal(decreeBand(2), 'T2-T3');
        assert.equal(decreeBand(3), 'T2-T3');
        assert.equal(decreeBand(4), 'T4');
        assert.equal(decreeBand(5), 'T5+');
        assert.equal(decreeBand(6), 'T5+');
        class V {
            constructor(k, d, fixed) {
                this.kingdomId = k;
                this.d = d;
                this.fixed = fixed;
            }
            evaluateDecree() {
                this.activeDecree = this.d;
                return this.d;
            }
        }
        const orig = V.prototype.evaluateDecree;
        const ai = { _kingdomEra: (k) => (k === 1 ? 5 : 2) };
        const R = {};
        const restore = hookDecrees(V.prototype, R);
        // Before civ-intel T7 a village has no fixed-chain helper: the issued decree is the fixed chain's.
        assert.equal(new V(1, 'golden_renaissance').evaluateDecree(null, ai), 'golden_renaissance');
        new V(2, 'expand_realm').evaluateDecree(null, ai);
        V.prototype.fixedChainDecree = function () { return this.fixed; };
        new V(1, 'expand_realm', 'prepare_war').evaluateDecree(null, ai);
        restore();
        assert.equal(V.prototype.evaluateDecree, orig, 'restored');
        assert.deepEqual(R.decrees.issued, { 'T5+': { golden_renaissance: 1, expand_realm: 1 }, 'T2-T3': { expand_realm: 1 } });
        assert.deepEqual(R.decrees.fixed, { 'T5+': { golden_renaissance: 1, prepare_war: 1 }, 'T2-T3': { expand_realm: 1 } });

        const fake = { aiTick: 0, _councilLearn(k, ctx, arm, reward) { this.last = [k, ctx, arm, reward]; return reward; } };
        const RC = {};
        hookCouncil(fake, RC);
        for (const [tick, r] of [[120, -0.2], [240, 0], [360, 0.1], [480, 0.3]]) {
            fake.aiTick = tick;
            fake._councilLearn(7, 0, 'expand_realm', r);
        }
        fake._councilLearn(9, 1, 'total_war', 0.5);
        assert.deepEqual(fake.last, [9, 1, 'total_war', 0.5], 'the real _councilLearn still runs');
        assert.equal(RC.council.rewards[7].length, 4);
        assert.deepEqual(RC.council.arms, { peace: { expand_realm: 4 }, war: { total_war: 1 } });
        // An AI without a council (before civ-intel T7) is left alone.
        const bare = {};
        hookCouncil(bare, {});
        assert.equal('_councilLearn' in bare, false);

        const S = mergeRuns([{ ...fakeRun(), decrees: R.decrees, council: RC.council }, { ...fakeRun(), decrees: { issued: { 'T5+': { total_war: 2 } }, fixed: { 'T5+': { total_war: 2 } } } }]);
        assert.deepEqual(S.decrees.issued['T5+'], { golden_renaissance: 1, expand_realm: 1, total_war: 2 });
        assert.equal(S.decrees.share['T5+'].total_war, 0.5);
        assert.equal(S.decrees.fixedShare['T5+'].prepare_war, 0.25);
        // Total variation distance: T5+ issued {g .25, e .25, t .5} vs fixed {g .25, p .25, t .5} = 0.25.
        assert.equal(S.decrees.tvd.t5VsFixed, 0.25);
        assert.equal(S.decrees.tvd.t5VsT2T3, 0.75);
        // Kingdom 7 (4 rewards, rising) counts; kingdom 9 (1 reward) is too short for a trend.
        assert.equal(S.council.kingdoms, 1);
        assert.equal(S.council.updates, 5);
        assert.ok(S.council.meanSlope > 0);
        assert.equal(S.council.nonNegativeSlopeShare, 1);
        assert.equal(S.council.meanHalfChange, 0.3, 'second half mean 0.2 - first half mean -0.1');
    });

    test('civSoak: the council follow rate counts town decisions under a council decree and those that issued it', () => {
        class V {
            constructor(k, d) {
                this.kingdomId = k;
                this.d = d;
            }
            evaluateDecree() {
                this.activeDecree = this.d;
                return this.d;
            }
        }
        // Kingdom 1's council chose prepare_war; kingdom 2 has no council decree in force.
        const ai = { _kingdomEra: () => 5, _councilArm: (k) => (k === 1 ? 'prepare_war' : null) };
        const R = {};
        const restore = hookDecrees(V.prototype, R);
        new V(1, 'prepare_war').evaluateDecree(null, ai);
        new V(1, 'prepare_war').evaluateDecree(null, ai);
        new V(1, 'survive_famine').evaluateDecree(null, ai);
        new V(2, 'expand_realm').evaluateDecree(null, ai);
        new V(1, 'expand_realm').evaluateDecree(null, { _kingdomEra: () => 5 }); // an AI without a council
        restore();
        assert.deepEqual(R.decrees.follow, { towns: { prepare_war: 3 }, followed: { prepare_war: 2 } });
        const S = mergeRuns([{ ...fakeRun(), decrees: R.decrees }, { ...fakeRun(), decrees: { issued: {}, fixed: {}, follow: { towns: { maritime_venture: 1 }, followed: {} } } }, fakeRun()]);
        assert.equal(S.decrees.councilFollow.towns, 4);
        assert.equal(S.decrees.councilFollow.followed, 2);
        assert.equal(S.decrees.councilFollow.rate, 0.5);
        assert.deepEqual(S.decrees.councilFollow.byArm, { prepare_war: { towns: 3, rate: 0.667 }, maritime_venture: { towns: 1, rate: 0 } });
        assert.match(formatSummary(S), /council follow rate: 2\/4/);
    });

    test('civSoak: the goal hooks count progress within self_pursuit windows and completions by era and kind', () => {
        class Fake {
            constructor() {
                this.goal = { kind: 'master', progress: 0 };
            }
            _advanceGoal(d) {
                this.goal.progress += d;
            }
            _completeGoal() {
                this.goal = null;
            }
        }
        const adv = Fake.prototype._advanceGoal;
        const R = {};
        const hooks = hookGoals(Fake.prototype, R, () => 'T5');
        const a = new Fake();
        const b = new Fake();
        const c = new Fake();
        a._advanceGoal(0.1);
        b._advanceGoal(0); // no progress: not an advance
        c._completeGoal();
        hooks.decision(a, MacroAction.SELF_PURSUIT, 'T5');
        hooks.decision(b, MacroAction.SELF_PURSUIT, 'T5');
        hooks.decision(c, MacroAction.FOLLOW_DECREE, 'T5'); // not a self_pursuit window
        hooks.decision(a, MacroAction.SELF_PURSUIT, 'T5'); // nothing since the last decision
        assert.deepEqual(R.goals.spWindows, { T5: 3 });
        assert.deepEqual(R.goals.spAdvanced, { T5: 1 });
        assert.deepEqual(R.goals.completed, { T5: { master: 1 } });
        hooks.restore();
        assert.equal(Fake.prototype._advanceGoal, adv, 'restored');
        // A prototype without the goal methods (before civ-intel T6) is left alone.
        class Bare {}
        hookGoals(Bare.prototype, {}, () => 'T1').restore();
        assert.equal('_advanceGoal' in Bare.prototype, false);

        const run = (goals, events = {}) => ({ ...fakeRun(), goals, events });
        const S = mergeRuns([
            run({ adults: { T5: 10, T6: 10 }, active: { T5: 6, T6: 5 }, spWindows: { T5: 8 }, spAdvanced: { T5: 2 }, completed: { T5: { master: 2 } } }, { 'event.emigration': 3 }),
            run({ adults: { T1: 4 }, active: { T1: 1 }, spWindows: {}, spAdvanced: {}, completed: { T6: { relic: 1 } } }, { 'event.protest': 2 }),
        ]);
        assert.equal(S.goals.activeShareT5T6, 0.55);
        assert.equal(S.goals.activeShare.T1, 0.25);
        assert.equal(S.goals.selfPursuitWindows, 8);
        assert.equal(S.goals.selfPursuitAdvanced, 2);
        assert.equal(S.goals.selfPursuitAdvanceShare, 0.25);
        assert.deepEqual(S.goals.completed, { master: 2, relic: 1 });
        assert.equal(S.goals.completedTotal, 3);
        assert.equal(S.emigrations, 3);
        assert.equal(S.protests, 2);
    });

    test('civSoak: the treaty hooks count formations, renewals, ends by reason and betrayals', () => {
        const ai = { treaties: new Map(), _endTreaty(key) { this.treaties.delete(key); } };
        const R = { treaties: null };
        hookTreaties(ai, R);
        ai.treaties.set('1:2', { type: 'truce' });
        ai.treaties.set('1:2', { type: 'truce' }); // same key again: an extension, not a new treaty
        ai.treaties.set('1:2:nap', { type: 'nap' });
        ai.treaties.set('1:3:alliance', { type: 'alliance' });
        ai._endTreaty('1:2:nap', 'betrayal');
        ai._endTreaty('1:3:alliance', 'expired');
        ai._endTreaty('1:2', 'default');
        assert.deepEqual(R.treaties.formed, { truce: 1, nap: 1, alliance: 1 });
        assert.deepEqual(R.treaties.ended, { nap: { betrayal: 1 }, alliance: { expired: 1 }, truce: { default: 1 } });
        assert.equal(ai.treaties.size, 0, 'the real _endTreaty still runs');
        const S = mergeRuns([{ ...fakeRun(), treaties: R.treaties }, { ...fakeRun(), treaties: { formed: { vassal: 1, nap: 2 }, ended: {} } }]);
        assert.deepEqual(S.treaties.formed, { truce: 1, nap: 3, alliance: 1, vassal: 1 });
        assert.equal(S.treaties.betrayals, 1);
        assert.equal(S.treaties.betrayalRate, 0.2, 'betrayals per non-truce treaty formed (1 / 5)');
        assert.deepEqual(S.treaties.seedsWith, { nap: 2, alliance: 1, marriage: 0, vassal: 1 });
        assert.equal(S.treaties.seedsWithAll, 0, 'no seed had a NAP, an alliance and a vassalage');
        assert.deepEqual(S.treaties.broken, { nap: 1, truce: 1 });
        assert.deepEqual(S.treaties.expired, { alliance: 1 });
    });

    test('civSoak: the conquest hook forwards every argument and counts treaty cessions apart', () => {
        const calls = [];
        const ai = {
            _conquerVillage(...args) { calls.push(args); },
            _bordersTouchOrNear: () => true,
        };
        const R = { conquests: { annex: {}, province: {} }, cessions: {} };
        hookConquests(ai, R);
        const town = { id: 1, techLevel: 3 };
        const captor = { id: 2 };
        ai._conquerVillage(town, captor, [], { cession: true });
        ai._conquerVillage(town, captor, []);
        assert.deepEqual(calls[0], [town, captor, [], { cession: true }], 'opts reach the real _conquerVillage');
        assert.deepEqual(R.cessions, { T3: 1 });
        assert.deepEqual(R.conquests.annex, { T3: 1 });
    });
}
