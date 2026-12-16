// tools/civSoak.mjs core loop: one seed x 2 years runs headless and the merged summary carries every
// counter later tasks read. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { runSeed, mergeRuns, formatSummary, hookConquests, hookTreaties } from '../tools/civSoak.mjs';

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
        const run = runSeed({ seed: 11, years: 2 });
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
