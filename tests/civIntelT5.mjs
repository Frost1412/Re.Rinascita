// Civ-intelligence Task 5: treaties as real objects in ai.treaties — non-aggression pacts (T2+), defensive
// alliances with calls to arms (T3+), royal marriages with dynastic claims (T4+), vassalage with tribute,
// protection and independence wars (T5+) — weighed by trust, power, shared enemies, doctrine and
// government; betrayal costs reputation and stability; everything persists. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village, treatyKey, treatyKingdoms } from '../js/village.js';
import { SaveManager } from '../js/saveManager.js';
import { DICTIONARY } from '../js/i18n.js';
import { setSimRandomOverride } from '../js/simContext.js';
import {
    TREATY_ERA, TREATY_TICKS, VASSAL_TRIBUTE_SHARE, REPUTATION_TRUST, BETRAYAL_STABILITY, MARRIAGE_TRUST,
} from '../js/treaties.js';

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

/** `n` adult citizens of `v` with the given role. */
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

const trust = (ai, a, b, value) => {
    ai._adjustKingdomTrust(a.kingdomId, b.kingdomId, value - ai._kingdomTrust(a.kingdomId, b.kingdomId));
    ai._adjustKingdomTrust(b.kingdomId, a.kingdomId, value - ai._kingdomTrust(b.kingdomId, a.kingdomId));
};
const atWar = (ai, a, b) => ai._setKingdomRelation(a.kingdomId, b.kingdomId, 'war');
const eventKeys = (w) => w.majorEvents.concat(w.activityEvents).map((e) => e.textKey);
const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });
const membersOf = (ai, v) => ai.entities.filter((e) => e.villageId === v.id && e.isAlive());
const kill = (e) => {
    e.hp = 0;
    e.dead = true;
};

/** Two friendly realms at `era` with nobles at court. */
function twoRealms(era = 3, raceA = 'human', raceB = 'dwarf') {
    const { w, ai } = flatWorld();
    const a = addVillage(ai, new Village(raceA, 20, 20, w), 20, era);
    const b = addVillage(ai, new Village(raceB, 70, 20, w), 20, era);
    for (const v of [a, b]) for (const [i, e] of people(ai, v, 5).entries()) if (i < 2) e.caste = 'noble';
    trust(ai, a, b, 80);
    return { w, ai, a, b };
}

export default function register(test) {
    console.log('\n=== CIV INTEL T5: TREATIES ===');

    test('T5 treaty store: one key per kingdom pair and type (a truce keeps its old key); several types coexist and die with a realm', () => {
        assert.equal(treatyKey(7, 3), '3:7', 'a truce keeps the Task 1 key');
        assert.equal(treatyKey(7, 3, 'nap'), '3:7:nap');
        assert.deepEqual(treatyKingdoms('3:7:alliance'), [3, 7]);
        const { ai, a, b } = twoRealms();
        ai._signTruce(a.kingdomId, b.kingdomId, 500);
        ai._formTreaty('nap', a.kingdomId, b.kingdomId);
        ai._formTreaty('marriage', b.kingdomId, a.kingdomId, { spouses: [] });
        assert.equal(ai.treaties.size, 3);
        assert.equal(ai._treaty(b.kingdomId, a.kingdomId, 'nap').type, 'nap');
        assert.equal(ai._bindingTreaty(a.kingdomId, b.kingdomId).type, 'truce');
        assert.equal(ai._treatiesOf(a.kingdomId).length, 3);
        // An alliance replaces a NAP; a vassalage replaces both.
        ai._formTreaty('alliance', a.kingdomId, b.kingdomId);
        assert.equal(ai._treaty(a.kingdomId, b.kingdomId, 'nap'), null, 'the alliance replaces the NAP');
        ai._formTreaty('vassal', a.kingdomId, b.kingdomId, { overlord: a.kingdomId, vassal: b.kingdomId, nextPayment: 999, paid: 0 });
        assert.equal(ai._treaty(a.kingdomId, b.kingdomId, 'alliance'), null, 'the vassalage replaces the alliance');
        assert.equal(ai._overlordOf(b.kingdomId), a.kingdomId);
        assert.equal(ai._overlordOf(a.kingdomId), null);
        assert.deepEqual(ai.checkInvariants(), []);
        ai._removeVillage(b);
        ai._pruneDeadKingdoms();
        assert.equal(ai.treaties.size, 0, 'treaties of a dead realm are gone');
    });

    test('T5 era gating: NAP from T2, alliance T3, marriage T4 (both sides), vassalage when the overlord is T5', () => {
        assert.deepEqual({ ...TREATY_ERA }, { nap: 2, alliance: 3, marriage: 4, vassal: 5 });
        for (const [type, era] of [['nap', 2], ['alliance', 3], ['marriage', 4]]) {
            const { ai, a, b } = twoRealms(era - 1);
            assert.equal(ai._treatyPossible(type, a, b), false, `${type} below T${era}`);
            assert.equal(withRandom(() => ai._proposeTreaty(type, a, b, { from: 5, to: 5 })), null);
            b.techLevel = era;
            assert.equal(ai._treatyPossible(type, a, b), false, `${type}: one side at T${era} is not enough`);
            a.techLevel = era;
            assert.ok(withRandom(() => ai._proposeTreaty(type, a, b, { from: 5, to: 5 })), `${type} at T${era}`);
            assert.ok(ai._treaty(a.kingdomId, b.kingdomId, type));
        }
        {
            // A realm's era is its most advanced town's.
            const { w, ai, a, b } = twoRealms(1);
            const colony = addVillage(ai, new Village(a.race, 20, 60, w), 5, 2);
            colony.kingdomId = a.kingdomId;
            b.techLevel = 2;
            assert.equal(ai._kingdomEra(a.kingdomId), 2);
            assert.ok(ai._treatyEraOk('nap', a, b), 'a T2 colony brings its realm into the second era');
        }
        const { ai, a, b } = twoRealms(4);
        b.techLevel = 1;
        a.population = 80;
        people(ai, a, 20, 'soldier');
        b.population = 4;
        assert.equal(withRandom(() => ai._proposeTreaty('vassal', a, b, { from: 5, to: 5 })), null, 'a T4 realm takes no vassals');
        a.techLevel = 5;
        assert.ok(withRandom(() => ai._proposeTreaty('vassal', a, b, { from: 5, to: 5 })), 'a T5 overlord does, of a T1 vassal');
        assert.equal(ai._overlordOf(b.kingdomId), a.kingdomId);
    });

    test('T5 proposals weigh trust, power ratio, shared enemies, doctrine and government; bias shifts every score', () => {
        const { w, ai, a, b } = twoRealms(4);
        const foe = addVillage(ai, new Village('orc', 45, 70, w), 30, 4);
        people(ai, foe, 10, 'soldier');
        withRandom(() => {
            trust(ai, a, b, 30);
            const nap30 = ai._napScore(a, b);
            trust(ai, a, b, 70);
            assert.ok(ai._napScore(a, b) > nap30, 'trust');
            const alone = ai._allianceScore(a, b);
            atWar(ai, a, foe);
            atWar(ai, b, foe);
            const v = ai._treatyView(a, b);
            assert.equal(v.shared, 1, 'a shared enemy');
            assert.ok(v.threat > 0, 'and a threat');
            assert.ok(ai._allianceScore(a, b) > alone + 0.3, 'shared enemies and threat');
            a.doctrine = 'diplomatic';
            const dip = ai._allianceScore(a, b);
            a.doctrine = 'blood_hegemon';
            assert.ok(ai._allianceScore(a, b) < dip, 'doctrine');
            a.doctrine = 'expansionist';
            a.government = 'merchant_republic';
            const rep = ai._allianceScore(a, b);
            a.government = 'absolute_monarchy';
            assert.ok(ai._allianceScore(a, b) < rep, 'government');
            assert.ok(Math.abs(ai._allianceScore(a, b, 0.5) - ai._allianceScore(a, b) - 0.5) < 1e-9, 'bias');
            a.government = 'merchant_republic';
            assert.ok(ai._marriageScore(a, b) < 0, 'a republic has no dynasty to marry off');
            a.government = 'monarchy';
            assert.ok(ai._marriageScore(a, b) > -1, 'a monarchy does');
            trust(ai, a, b, -60);
            assert.equal(ai._allianceScore(a, b), -Infinity, 'no alliance without trust');
            // Power ratio: vassalage only between realms VASSAL_POWER_RATIO apart.
            assert.equal(ai._overlordScore(a, b), -Infinity, 'equals take no vassals');
            assert.equal(ai._vassalScore(b, a), -Infinity, 'nor swear fealty');
            people(ai, a, 30, 'soldier');
            a.population = 90;
            b.population = 4;
            assert.ok(ai._overlordScore(a, b) > -Infinity && ai._vassalScore(b, a) > -Infinity, 'a much stronger realm can');
        });
    });

    test('T5 NAP: bars war (war of interest and envoys), expires with a log line, or is renewed while both still want it', () => {
        const { w, ai, a, b } = twoRealms(2, 'orc', 'human');
        a.doctrine = 'blood_hegemon';
        // Control: a collapsing grudge turns to war without a pact.
        const check = (withPact) => {
            const { w, ai, a, b } = twoRealms(2, 'orc', 'elf');
            trust(ai, a, b, -50);
            if (withPact) ai._formTreaty('nap', a.kingdomId, b.kingdomId);
            // Envoys fail (0.99), trust drops to the war tier, and the deterrence roll passes (0.01).
            let i = 0;
            withRandom(() => ai._updateDiplomacy(), () => (i++ < 2 ? 0.99 : 0.01));
            return a.isAtWarWith(b.id);
        };
        assert.equal(check(false), true, 'control: no pact, the envoys fall out and war comes');
        assert.equal(check(true), false, 'the pact holds');
        ai._formTreaty('nap', a.kingdomId, b.kingdomId);
        assert.notEqual(withRandom(() => ai._pickWarTarget(a, true))?.target, b, 'no war of interest on a pact partner');

        // Renewed while both still want it.
        const key = treatyKey(a.kingdomId, b.kingdomId, 'nap');
        a.doctrine = 'diplomatic';
        b.doctrine = 'diplomatic';
        ai.aiTick = ai.treaties.get(key).until;
        withRandom(() => ai._updateTreaties());
        assert.ok(ai.treaties.get(key).until > ai.aiTick, 'renewed');
        // Expires when trust is gone.
        trust(ai, a, b, -35);
        ai.aiTick = ai.treaties.get(key).until;
        withRandom(() => ai._updateTreaties());
        assert.equal(ai.treaties.has(key), false, 'expired');
        assert.ok(eventKeys(w).includes('event.treatyExpired'));
        assert.equal(TREATY_TICKS.nap, 2400);
    });

    test('T5 alliance: an attacked ally calls the other to arms when it can; their peace ends the ally\'s war; it lapses without trust', () => {
        const { w, ai, a: victim, b: ally } = twoRealms(3);
        const agg = addVillage(ai, new Village('orc', 45, 80, w), 20, 3);
        const bystander = addVillage(ai, new Village('elf', 100, 100, w), 20, 3);
        ai._formTreaty('alliance', victim.kingdomId, ally.kingdomId);
        ai._formTreaty('nap', bystander.kingdomId, agg.kingdomId);
        assert.ok(ai._isCoalitionPartner(victim, ally), 'a real ally is a coalition partner (deterrence, T5 power)');
        trust(ai, victim, ally, 0);
        assert.ok(ai._isCoalitionPartner(victim, ally), 'whatever the trust');
        trust(ai, victim, ally, 80);
        // The war of interest (Path B) calls the victim's allies.
        ai._considerWar = (v) => (v === agg ? { target: victim, score: 1, gain: 2, winP: 0.9, reason: 'land' } : null);
        agg.population = 20;
        withRandom(() => ai._updateImperialGeopolitics(), 0.5);
        assert.ok(agg.isAtWarWith(victim.id), 'the aggressor declared');
        assert.ok(ally.isAtWarWith(agg.id), 'the ally answered the call');
        assert.equal(ai.wars.get(treatyKey(ally.kingdomId, agg.kingdomId)).callFor, victim.kingdomId);
        assert.ok(eventKeys(w).includes('event.callToArms'));
        // A realm bound to the aggressor (a truce) cannot answer; one already at war does not join twice.
        ai._formTreaty('alliance', victim.kingdomId, bystander.kingdomId);
        ai._signTruce(bystander.kingdomId, agg.kingdomId, 500);
        assert.deepEqual(ai._callToArms(victim.kingdomId, agg.kingdomId), [], 'already at war / bound by a truce: nobody new joins');
        assert.equal(bystander.isAtWarWith(agg.id), false);
        // A NAP with the aggressor gives way: the attack on an ally voids it, without betrayal.
        ai.treaties.delete(treatyKey(bystander.kingdomId, agg.kingdomId));
        assert.ok(ai._treaty(bystander.kingdomId, agg.kingdomId, 'nap'));
        assert.deepEqual(ai._callToArms(victim.kingdomId, agg.kingdomId), [bystander.kingdomId]);
        assert.equal(ai._treaty(bystander.kingdomId, agg.kingdomId, 'nap'), null, 'the NAP is void');
        assert.equal(eventKeys(w).includes('event.betrayal'), false);
        ai._signTruce(bystander.kingdomId, agg.kingdomId);
        // Peace between the victim and the aggressor ends the war fought for it.
        ai._signTruce(victim.kingdomId, agg.kingdomId);
        assert.equal(ally.isAtWarWith(agg.id), false, 'the ally makes peace with the victim');
        assert.ok(ai._hasTruce(ally.kingdomId, agg.kingdomId));
        // An alliance whose trust is gone lapses.
        trust(ai, victim, ally, -20);
        withRandom(() => ai._updateTreaties());
        assert.equal(ai._treaty(victim.kingdomId, ally.kingdomId, 'alliance'), null);
        assert.ok(eventKeys(w).includes('event.allianceLapsed'));
    });

    test('T5 alliance: when envoys fall out into war, the weaker realm calls its allies to arms', () => {
        const { w, ai, a: weak, b: ally } = twoRealms(3, 'human', 'dwarf');
        const strong = addVillage(ai, new Village('orc', 45, 80, w), 30, 3);
        people(ai, strong, 12, 'soldier');
        ai._formTreaty('alliance', weak.kingdomId, ally.kingdomId);
        trust(ai, weak, strong, -50);
        trust(ai, ally, strong, 0);
        trust(ai, ally, weak, 80);
        // Envoys fail everywhere (0.99). Pairs in order: weak-ally (envoy roll, trust drop), weak-strong
        // (envoy roll, trust drop to the war tier, then the deterrence roll passes: the 5th draw, 0.01).
        let i = 0;
        withRandom(() => ai._updateDiplomacy(), () => (i++ === 4 ? 0.01 : 0.99));
        assert.ok(weak.isAtWarWith(strong.id), 'war');
        assert.ok(ally.isAtWarWith(strong.id), 'the weaker side\'s ally joins');
        assert.equal(ai.wars.get(treatyKey(ally.kingdomId, strong.kingdomId)).callFor, weak.kingdomId);
    });

    test('T5 allied wars end once: a war already closed by a nested peace is not truced again', () => {
        const { w, ai, a: V, b: B } = twoRealms(3, 'human', 'dwarf');
        const G = addVillage(ai, new Village('orc', 45, 80, w), 20, 3);
        for (const [x, y] of [[V, G], [G, B], [B, V]]) atWar(ai, x, y);
        // Ledger order matters: the G–B war (fought for V) is reached first; its peace ends the B–V war
        // (fought for G) in the nested call, which the outer loop must then skip.
        ai._warLedger(G.kingdomId, B.kingdomId).callFor = V.kingdomId;
        ai._warLedger(B.kingdomId, V.kingdomId).callFor = G.kingdomId;
        const signed = [];
        const sign = ai._signTruce.bind(ai);
        ai._signTruce = (kA, kB, ...rest) => {
            signed.push(treatyKey(kA, kB));
            return sign(kA, kB, ...rest);
        };
        ai._signTruce(V.kingdomId, G.kingdomId);
        assert.equal(V.isAtWarWith(B.id) || G.isAtWarWith(B.id) || V.isAtWarWith(G.id), false, 'every war ends');
        assert.equal(new Set(signed).size, signed.length, `each pair truced once: ${signed}`);
    });

    test('T5 royal marriage: nobles change courts, trust grows, a married-in noble claims the throne; it ends when both spouses die', () => {
        const { w, ai, a, b } = twoRealms(4, 'human', 'human');
        a.government = 'monarchy';
        b.government = 'monarchy';
        const t0 = ai._kingdomTrust(a.kingdomId, b.kingdomId);
        const t = withRandom(() => ai._proposeTreaty('marriage', a, b));
        assert.ok(t, 'married');
        const spouses = t.terms.spouses;
        const na = ai.entityMap.get(spouses.find((s) => s.from === a.kingdomId).id);
        assert.equal(na.caste, 'noble', 'a noble is married off');
        assert.equal(na.villageId, b.id, 'a\'s noble went to b\'s court');
        assert.equal(spouses.length, 2);
        const nb = ai.entityMap.get(spouses.find((s) => s.from === b.kingdomId).id);
        assert.equal(nb.villageId, a.id, 'and b\'s to a\'s');
        assert.equal(ai._kingdomTrust(a.kingdomId, b.kingdomId), Math.min(100, t0 + MARRIAGE_TRUST));
        assert.ok(eventKeys(w).includes('event.royalMarriage'));

        // Dynastic claim: in b's succession the married-in noble ranks with the old ruler's blood.
        const claims = ai._dynasticClaims(b);
        assert.equal(claims.get(na.id).from, a.kingdomId);
        const locals = membersOf(ai, b).filter((m) => m !== na);
        for (const m of [na, ...locals]) {
            m.leaderStats = { stewardship: 5, wisdom: 5, warfare: 5, diplomacy: 5 };
            m.level = 1;
            m.role = 'worker';
        }
        na.leaderStats.wisdom = 4; // a little less able than the locals...
        b.leaderId = null;
        const heir = ai._electWithClaims(b, membersOf(ai, b), true);
        assert.equal(heir, na, '...but the claim carries the day');
        assert.ok(eventKeys(w).includes('event.dynasticClaim'));
        b.government = 'merchant_republic';
        assert.equal(ai._dynasticClaims(b), null, 'a republic elects: no claims');

        const key = treatyKey(a.kingdomId, b.kingdomId, 'marriage');
        kill(na);
        withRandom(() => ai._updateTreaties());
        assert.ok(ai.treaties.has(key), 'one spouse lives');
        kill(nb);
        withRandom(() => ai._updateTreaties());
        assert.equal(ai.treaties.has(key), false, 'ends with the last spouse');
    });

    test('T5 royal marriage: the heir stays home, a realm without a spare noble cannot marry, and the move ends old ties', () => {
        const { ai, a, b } = twoRealms(4, 'human', 'human');
        a.government = 'monarchy';
        const [ruler, heir, other] = membersOf(ai, a);
        ruler.role = 'leader';
        a.leaderId = ruler.id;
        heir.caste = 'noble';
        other.caste = 'noble';
        heir.parentIds = [ruler.id]; // the ruler's child: the heir apparent
        for (const m of membersOf(ai, a)) {
            m.leaderStats = { stewardship: 5, wisdom: 5, warfare: 5, diplomacy: 5 };
            m.level = 1;
        }
        heir.leaderStats.wisdom = 9; // the abler one too
        assert.equal(ai._marriageNoble(a), other, 'the heir is not sent away');
        // The noble's ties at home: a spouse and a governor post.
        const wife = membersOf(ai, a).find((m) => m !== ruler && m !== heir && m !== other);
        other.spouseId = wife.id;
        wife.spouseId = other.id;
        a.governorId = other.id;
        ai._moveToCourt(other, b);
        assert.equal(other.spouseId, null, 'the old marriage is dissolved');
        assert.equal(wife.spouseId, null, 'on both sides');
        assert.equal(a.governorId, null, 'and the governor post is left');
        // No spare noble: no marriage.
        for (const m of membersOf(ai, b)) m.caste = 'worker';
        assert.equal(ai._marriageNoble(b), null, 'only a noble is married off');
        assert.equal(ai._treatyPossible('marriage', a, b), false);
        assert.equal(withRandom(() => ai._proposeTreaty('marriage', a, b, { from: 5, to: 5 })), null);
    });

    test('T5 vassalage: an overlord at war elsewhere is a reason to rise on its own, weighed by its strength and the vassal\'s trust', () => {
        const { w, ai, a: lord, b: vassal } = twoRealms(5, 'orc', 'human');
        const third = addVillage(ai, new Village('elf', 100, 100, w), 10, 3);
        lord.population = 40;
        people(ai, lord, 10, 'soldier');
        vassal.population = 12;
        people(ai, vassal, 5, 'soldier');
        ai._formTreaty('vassal', lord.kingdomId, vassal.kingdomId, { overlord: lord.kingdomId, vassal: vassal.kingdomId, nextPayment: 1e9, paid: 0 });
        trust(ai, lord, vassal, 0);
        const ratio = withRandom(() => ai._kingdomPower(lord.kingdomId, vassal) / ai._kingdomPower(vassal.kingdomId));
        assert.ok(ratio >= 2, `the overlord is not weak (${ratio.toFixed(2)}x)`);
        const peace = withRandom(() => ai._independenceScore(vassal, lord));
        assert.ok(peace <= 0, 'at peace and strong: loyal');
        atWar(ai, lord, third);
        const war = withRandom(() => ai._independenceScore(vassal, lord));
        assert.ok(war > 0, 'at war elsewhere: the vassal rises');
        trust(ai, lord, vassal, 90);
        assert.ok(withRandom(() => ai._independenceScore(vassal, lord)) <= 0, 'unless it trusts its overlord');
        trust(ai, lord, vassal, 0);
        people(ai, lord, 60, 'soldier');
        lord.population = 120;
        assert.ok(withRandom(() => ai._independenceScore(vassal, lord)) < war, 'a far stronger overlord holds it better');
        withRandom(() => ai._updateTreaties(), 0.01);
        assert.equal(ai._treaty(lord.kingdomId, vassal.kingdomId, 'vassal') != null, withRandom(() => ai._independenceScore(vassal, lord)) <= 0);
        lord.population = 40;
        for (const e of membersOf(ai, lord).slice(20)) kill(e);
        ai._powerTable = null;
        withRandom(() => ai._updateTreaties(), 0.01);
        assert.ok(vassal.isAtWarWith(lord.id), 'independence war while the overlord is busy');
        assert.ok(eventKeys(w).includes('event.independenceWar'));
    });

    test('T5 vassalage: yearly tribute from the treasury, no wars of its own, the overlord defends it, and it rises when the overlord is weak and busy', () => {
        const { w, ai, a: lord, b: vassal } = twoRealms(5, 'orc', 'human');
        lord.population = 80;
        const guard = people(ai, lord, 25, 'soldier');
        vassal.population = 5;
        vassal.techLevel = 3;
        const t = withRandom(() => ai._proposeTreaty('vassal', lord, vassal, { from: 2, to: 2 }));
        assert.ok(t, 'oath sworn');
        assert.deepEqual([t.terms.overlord, t.terms.vassal], [lord.kingdomId, vassal.kingdomId]);
        assert.ok(eventKeys(w).includes('event.vassalOath'));
        // Yearly tribute: a share of the treasury.
        vassal.treasury = 100;
        lord.treasury = 10;
        ai.aiTick = t.terms.nextPayment;
        withRandom(() => ai._updateTreaties(), 0.99);
        assert.equal(vassal.treasury, 100 * (1 - VASSAL_TRIBUTE_SHARE));
        assert.equal(lord.treasury, 10 + 100 * VASSAL_TRIBUTE_SHARE);
        assert.equal(t.terms.paid, 100 * VASSAL_TRIBUTE_SHARE);
        // No war of its own.
        const third = addVillage(ai, new Village('elf', 100, 100, w), 6, 3);
        vassal.population = 30;
        ai._pickWarTarget = () => ({ target: third, score: 9, gain: 9, winP: 0.99, reason: 'land' });
        assert.equal(withRandom(() => ai._considerWar(vassal, true), 0.01), null, 'a vassal declares no war');
        delete ai._pickWarTarget;
        vassal.population = 5;
        // Its overlord defends it.
        third.population = 20;
        atWar(ai, third, vassal);
        assert.deepEqual(ai._callToArms(vassal.kingdomId, third.kingdomId), [lord.kingdomId]);
        assert.ok(lord.isAtWarWith(third.id));
        // Strong and at peace elsewhere: no rising. Weak and busy: independence war.
        ai._signTruce(third.kingdomId, vassal.kingdomId);
        assert.equal(lord.isAtWarWith(third.id), false);
        withRandom(() => ai._updateTreaties(), 0.01);
        assert.ok(ai._treaty(lord.kingdomId, vassal.kingdomId, 'vassal'), 'loyal while the overlord is strong');
        for (const g of guard) kill(g);
        lord.population = 6;
        trust(ai, lord, vassal, 0);
        atWar(ai, lord, third);
        vassal.population = 20;
        people(ai, vassal, 10, 'soldier');
        const busy = withRandom(() => ai._independenceScore(vassal, lord));
        assert.ok(busy > 0, 'weak and busy');
        const calm = (() => {
            ai._signTruce(lord.kingdomId, third.kingdomId);
            const sc = withRandom(() => ai._independenceScore(vassal, lord));
            atWar(ai, lord, third);
            return sc;
        })();
        assert.ok(calm > 0, 'weak alone is enough against an overlord it does not trust');
        trust(ai, lord, vassal, 100);
        assert.ok(withRandom(() => ai._independenceScore(vassal, lord)) < busy, 'trust holds it back');
        trust(ai, lord, vassal, 0);
        withRandom(() => ai._updateTreaties(), 0.01);
        assert.equal(ai._treaty(lord.kingdomId, vassal.kingdomId, 'vassal'), null, 'the oath is broken');
        assert.ok(vassal.isAtWarWith(lord.id), 'independence war');
        assert.ok(eventKeys(w).includes('event.independenceWar'));
    });

    test('T5 vassalage as peace: a beaten realm swears fealty to end the war', () => {
        const { ai, a: lord, b: weak } = twoRealms(5, 'orc', 'human');
        lord.population = 80;
        people(ai, lord, 25, 'soldier');
        weak.population = 5;
        atWar(ai, lord, weak);
        assert.ok(withRandom(() => ai._proposeTreaty('vassal', lord, weak, { to: 0.6 })));
        assert.equal(lord.isAtWarWith(weak.id), false, 'the war ends');
        assert.ok(ai._hasTruce(lord.kingdomId, weak.kingdomId), 'with a truce');
    });

    test('T5 an independence war ends the pair\'s truce: no blood feud "heals" while that war runs', () => {
        const { w, ai, a: lord, b: weak } = twoRealms(5, 'orc', 'human');
        lord.population = 80;
        people(ai, lord, 25, 'soldier');
        weak.population = 5;
        atWar(ai, lord, weak);
        lord.bloodFeuds.add(weak.kingdomId);
        weak.bloodFeuds.add(lord.kingdomId);
        assert.ok(withRandom(() => ai._proposeTreaty('vassal', lord, weak, { to: 0.6 })), 'fealty sworn mid-war');
        assert.ok(ai._hasTruce(lord.kingdomId, weak.kingdomId), 'the oath came with a truce');
        const key = treatyKey(lord.kingdomId, weak.kingdomId, 'vassal');
        ai._riseForIndependence(key, weak, lord);
        assert.ok(weak.isAtWarWith(lord.id), 'independence war');
        assert.equal(ai._hasTruce(lord.kingdomId, weak.kingdomId), false, 'the truce is over');
        ai.aiTick += 2400; // FEUD_HEAL_TICKS: long enough for a truce to heal a feud
        withRandom(() => ai._updateTreaties(), 0.99);
        assert.equal(eventKeys(w).includes('event.feudEnded'), false, 'no feud ends during the war');
        assert.ok(weak.bloodFeuds.has(lord.kingdomId), 'the feud stands');
    });

    test('T5 betrayal: breaking a treaty costs trust with every realm and stability; a ruthless strong realm may betray a weak rich partner', () => {
        const { w, ai, a, b } = twoRealms(3, 'orc', 'human');
        const c = addVillage(ai, new Village('elf', 100, 100, w), 10, 3);
        ai._formTreaty('nap', a.kingdomId, b.kingdomId);
        trust(ai, c, a, 30);
        a.stability = 60;
        const tB = ai._kingdomTrust(b.kingdomId, a.kingdomId);
        assert.equal(ai._breakTreaties(a.kingdomId, b.kingdomId), 1);
        assert.equal(ai._kingdomTrust(c.kingdomId, a.kingdomId), 30 - REPUTATION_TRUST, 'reputation');
        assert.ok(ai._kingdomTrust(b.kingdomId, a.kingdomId) < tB, 'the betrayed');
        assert.equal(a.stability, 60 - BETRAYAL_STABILITY, 'stability');
        assert.ok(eventKeys(w).includes('event.betrayal'));
        assert.equal(ai._treaty(a.kingdomId, b.kingdomId, 'nap'), null);

        // _considerWar: a bound partner (not a friend) is only a target when betraying is worth it.
        ai._formTreaty('nap', a.kingdomId, b.kingdomId);
        trust(ai, a, b, 0);
        a.population = 40;
        people(ai, a, 30, 'soldier');
        b.resources.gold = 600;
        const pick = (doctrine, bias) => {
            a.doctrine = doctrine;
            const real = ai._betrayalScore.bind(ai);
            ai._betrayalScore = (v, p) => real(v, p, bias);
            try {
                return withRandom(() => ai._considerWar(a, true), 0.01);
            } finally {
                delete ai._betrayalScore;
            }
        };
        assert.equal(pick('diplomatic', 0), null, 'a diplomat keeps its word');
        const p = pick('blood_hegemon', 2);
        assert.equal(p?.target, b, 'a hegemon breaks it');
        assert.equal(p.betray, true);
        // Path B carries it out: the pact is broken before war is declared.
        ai._considerWar = (v) => (v === a ? p : null);
        withRandom(() => ai._updateImperialGeopolitics(), 0.5);
        assert.ok(a.isAtWarWith(b.id));
        assert.equal(ai._treaty(a.kingdomId, b.kingdomId, 'nap'), null);
    });

    test('T5 proposals at the diplomacy cadence: willing realms sign, unwilling ones refuse (logged)', () => {
        const { w, ai, a, b } = twoRealms(3);
        a.doctrine = 'diplomatic';
        b.doctrine = 'diplomatic';
        withRandom(() => ai._updateTreatyProposals(), 0.1);
        assert.ok(ai._treaty(a.kingdomId, b.kingdomId, 'alliance') || ai._treaty(a.kingdomId, b.kingdomId, 'nap'), 'a treaty is signed');
        const r = twoRealms(2, 'human', 'orc');
        trust(r.ai, r.a, r.b, 0);
        r.a.doctrine = 'diplomatic';
        r.b.doctrine = 'blood_hegemon';
        withRandom(() => r.ai._updateTreatyProposals(), 0.1);
        assert.equal(r.ai._treaty(r.a.kingdomId, r.b.kingdomId, 'nap'), null);
        assert.ok(eventKeys(r.w).includes('event.treatyRefused'), 'the hegemon refuses the pact');
        assert.ok(eventKeys(w).some((k) => k === 'event.treatyAlliance' || k === 'event.treatyNap'));
    });

    test('T5 save: every treaty type, its terms and the war fought for an ally round-trip; malformed treaties are rejected', () => {
        const { w, ai, a, b } = twoRealms(5, 'human', 'human');
        a.government = 'monarchy';
        b.government = 'monarchy';
        const c = addVillage(ai, new Village('orc', 60, 90, w), 4, 2);
        ai.aiTick = 5000;
        ai._formTreaty('nap', a.kingdomId, c.kingdomId);
        ai._formTreaty('alliance', a.kingdomId, b.kingdomId);
        const m = withRandom(() => ai._proposeTreaty('marriage', a, b, { from: 2, to: 2 }));
        assert.ok(m);
        ai._formTreaty('vassal', b.kingdomId, c.kingdomId, { overlord: b.kingdomId, vassal: c.kingdomId, nextPayment: 5060, paid: 12.5 });
        const d = addVillage(ai, new Village('dwarf', 100, 20, w), 10, 3);
        atWar(ai, d, a);
        atWar(ai, b, d);
        ai._warLedger(b.kingdomId, d.kingdomId).callFor = a.kingdomId;
        ai.aiTick += 20;
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const { w: w2, ai: ai2 } = flatWorld();
        ai2.aiTick = 100;
        SaveManager.deserialize(engine(w2, ai2), JSON.parse(JSON.stringify(save)));
        const at = (v) => ai2.villages[ai.villages.indexOf(v)];
        const [a2, b2, c2, d2] = [a, b, c, d].map(at);
        assert.ok(ai2._treaty(a2.kingdomId, c2.kingdomId, 'nap'));
        assert.equal(ai2._treaty(a2.kingdomId, b2.kingdomId, 'alliance').until - ai2.aiTick, ai._treaty(a.kingdomId, b.kingdomId, 'alliance').until - ai.aiTick);
        const m2 = ai2._treaty(a2.kingdomId, b2.kingdomId, 'marriage');
        assert.deepEqual(m2.terms.spouses.map((s) => ai2.entityMap.get(s.id).name), m.terms.spouses.map((s) => ai.entityMap.get(s.id).name), 'spouses remapped');
        assert.deepEqual(m2.terms.spouses.map((s) => s.from), [a2.kingdomId, b2.kingdomId]);
        const v2 = ai2._treaty(b2.kingdomId, c2.kingdomId, 'vassal');
        assert.deepEqual([v2.terms.overlord, v2.terms.vassal, v2.terms.paid], [b2.kingdomId, c2.kingdomId, 12.5]);
        assert.equal(v2.terms.nextPayment - ai2.aiTick, 40, 'next payment kept relative');
        assert.equal(ai2._overlordOf(c2.kingdomId), b2.kingdomId);
        assert.equal(ai2.wars.get(treatyKey(b2.kingdomId, d2.kingdomId)).callFor, a2.kingdomId, 'the war fought for an ally');
        assert.deepEqual(ai2.checkInvariants(), []);

        const idx = (type) => save.treaties.findIndex((t) => t.type === type);
        const bad = [
            (s) => { s.treaties[idx('nap')].type = 'pact'; },
            (s) => { delete s.treaties[idx('marriage')].terms; },
            (s) => { s.treaties[idx('marriage')].terms.spouses = [{ id: 'x', from: a.kingdomId }]; },
            (s) => { s.treaties[idx('marriage')].terms.spouses[0].from = 999999; },
            (s) => { s.treaties[idx('vassal')].terms.overlord = s.treaties[idx('vassal')].terms.vassal; },
            (s) => { delete s.treaties[idx('vassal')].terms.vassal; },
            (s) => { s.treaties[idx('vassal')].terms.paid = -1; },
            (s) => { s.wars[0].callFor = 'ally'; },
        ];
        for (const mutate of bad) {
            const s = JSON.parse(JSON.stringify(save));
            mutate(s);
            const { w: w4, ai: ai4 } = flatWorld(80);
            const keep = addVillage(ai4, new Village('dwarf', 30, 30, w4));
            assert.throws(() => SaveManager.deserialize(engine(w4, ai4), s), /Corrupt save/, String(mutate));
            assert.deepEqual(ai4.villages, [keep], 'live world untouched');
        }
    });

    test('T5 visibility: every treaty event and inspector key exists in en, vi and it', () => {
        const keys = ['event.treatyNap', 'event.treatyAlliance', 'event.royalMarriage', 'event.vassalOath', 'event.treatyRefused',
            'event.treatyExpired', 'event.allianceLapsed', 'event.callToArms', 'event.betrayal', 'event.independenceWar',
            'event.dynasticClaim', 'insp.treaties', 'insp.vassalOf', 'insp.vassals',
            'treaty.truce', 'treaty.nap', 'treaty.alliance', 'treaty.marriage', 'treaty.vassal'];
        for (const lang of ['en', 'vi', 'it']) {
            for (const k of keys) assert.ok(typeof DICTIONARY[lang][k] === 'string' && DICTIONARY[lang][k].length > 0, `${lang}: ${k}`);
        }
    });
}
