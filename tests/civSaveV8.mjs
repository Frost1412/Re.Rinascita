// Civ-intelligence Task 1: save v8 — kingdom treaties (truces as ticks left, tribute terms), tactic
// memory, raid / caravan cooldowns, kingdoms that lost their founding village; v7 saves still load.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem, TRUCE_TICKS } from '../js/simulationAI.js';
import { Village, treatyKey } from '../js/village.js';
import { SaveManager, SAVE_VERSION } from '../js/saveManager.js';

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
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, v, pop = 10) {
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    v.population = pop;
    v.resources.food = 300;
    return v;
}

/** A colony of `home`'s kingdom (same kingdom id, its own village). */
function colonyOf(ai, home, x, y, w) {
    const c = addVillage(ai, new Village(home.race, x, y, w));
    c.kingdomId = home.kingdomId;
    c.kingdomName = home.kingdomName;
    c.isCapital = false;
    c.trust = new Map(home.trust);
    return c;
}

const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

function reload(save, size = 80) {
    const { w, ai } = flatWorld(size);
    ai.aiTick = 5000; // a load does not reset the live AI tick: saved times must be relative
    SaveManager.deserialize(engine(w, ai), JSON.parse(JSON.stringify(save)));
    return ai;
}

export default function register(test) {
    console.log('\n=== CIV INTEL T1: SAVE v8 ===');

    test('T1 save v8: a kingdom that lost its founding village stays one kingdom and keeps its trust', () => {
        const { w, ai } = flatWorld(100);
        const founder = addVillage(ai, new Village('human', 15, 15, w));
        const c1 = colonyOf(ai, founder, 15, 50, w);
        const c2 = colonyOf(ai, founder, 15, 85, w);
        const other = addVillage(ai, new Village('dwarf', 70, 50, w));
        ai._adjustKingdomTrust(founder.kingdomId, other.kingdomId, 30);
        ai._adjustKingdomTrust(other.kingdomId, founder.kingdomId, -40);
        other.bloodFeuds.add(founder.kingdomId);
        ai._removeVillage(founder);
        assert.equal(c1.kingdomId, c2.kingdomId);
        const save = SaveManager.serialize(engine(w, ai));
        assert.equal(save.version, SAVE_VERSION);
        assert.equal(SAVE_VERSION, 8);
        const ai2 = reload(save, 100);
        const [r1, r2, ro] = ai2.villages;
        assert.equal(r1.kingdomId, r2.kingdomId, 'colonies stay one kingdom');
        assert.equal(r1.kingdomId, r1.id, 'the kingdom id maps to its first surviving village');
        assert.equal(ai2._kingdomTrust(r1.kingdomId, ro.kingdomId), 30);
        assert.equal(r2.getTrust(ro.kingdomId), 30);
        assert.equal(ai2._kingdomTrust(ro.kingdomId, r1.kingdomId), -40, 'foreign trust toward the kingdom kept');
        assert.ok(ro.bloodFeuds.has(r1.kingdomId), 'feud kept');
        assert.deepEqual(ai2.checkInvariants(), []);
    });

    test('T1 save v8: truces (ticks left, tribute terms), tactic memory and raid / caravan cooldowns round-trip', () => {
        const { w, ai } = flatWorld(80);
        ai.aiTick = 1000;
        const h = addVillage(ai, new Village('human', 15, 15, w));
        const o = addVillage(ai, new Village('orc', 60, 30, w));
        const e = addVillage(ai, new Village('elf', 15, 60, w));
        ai._signTruce(h.kingdomId, o.kingdomId, TRUCE_TICKS, { tributeFrom: h.kingdomId, tributeTo: o.kingdomId, priceMult: 1.5 });
        ai.aiTick = 1300;
        ai._signTruce(h.kingdomId, e.kingdomId, 500);
        o.tacticHistory = ['orc_waaagh', 'orc_pillage'];
        o.tacticRecord = { orc_waaagh: { win: 2, loss: 1 } };
        o.raidCooldownUntil = ai.aiTick + 250;
        h.caravanRaidedUntil = ai.aiTick + 90;
        const save = SaveManager.serialize(engine(w, ai));
        const ai2 = reload(save);
        const [h2, o2, e2] = ai2.villages;
        const ho = ai2.treaties.get(treatyKey(h2.kingdomId, o2.kingdomId));
        assert.equal(ho.type, 'truce');
        assert.equal(ho.until - ai2.aiTick, 1000 + TRUCE_TICKS - 1300, 'ticks left kept');
        assert.equal(ai2.aiTick - ho.since, 300, 'age kept');
        assert.deepEqual(ho.terms, { tributeFrom: h2.kingdomId, tributeTo: o2.kingdomId, priceMult: 1.5 }, 'tribute terms remapped');
        assert.ok(ai2._hasTruce(h2.kingdomId, e2.kingdomId));
        assert.equal(ai2.treaties.get(treatyKey(h2.kingdomId, e2.kingdomId)).terms, null);
        assert.deepEqual(o2.tacticHistory, ['orc_waaagh', 'orc_pillage']);
        assert.deepEqual(o2.tacticRecord, { orc_waaagh: { win: 2, loss: 1 } });
        assert.equal(o2.raidCooldownUntil - ai2.aiTick, 250);
        assert.equal(h2.caravanRaidedUntil - ai2.aiTick, 90);
        assert.equal(e2.raidCooldownUntil ?? 0, 0);
        // An expired truce lapses on load as it would have live.
        ai2.aiTick += 600;
        ai2._updateTreaties();
        assert.equal(ai2._hasTruce(h2.kingdomId, e2.kingdomId), false);
    });

    test('T1 save v8: a v7 save (no treaties / tactic memory / cooldowns) still loads with defaults', () => {
        const { w, ai } = flatWorld(80);
        const h = addVillage(ai, new Village('human', 15, 15, w));
        const o = addVillage(ai, new Village('orc', 60, 30, w));
        ai._signTruce(h.kingdomId, o.kingdomId);
        o.tacticHistory = ['orc_waaagh'];
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        save.version = 7;
        delete save.treaties;
        for (const sv of save.villages) {
            delete sv.tacticHistory;
            delete sv.tacticRecord;
            delete sv.raidCooldownLeft;
            delete sv.caravanRaidedLeft;
        }
        const ai2 = reload(save);
        assert.equal(ai2.villages.length, 2);
        assert.equal(ai2.treaties.size, 0);
        assert.deepEqual(ai2.villages[1].tacticHistory, []);
        assert.deepEqual(ai2.villages[1].tacticRecord, {});
        assert.equal(ai2.villages[1].raidCooldownUntil, 0);
        assert.deepEqual(ai2.checkInvariants(), []);
    });

    test('T1 save v8: malformed treaties and tactic memory are rejected (validate-then-swap)', () => {
        const { w, ai } = flatWorld(80);
        addVillage(ai, new Village('human', 15, 15, w));
        const good = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        const bad = [
            (d) => { d.treaties = [{ kingdoms: [1], type: 'truce', left: 5 }]; },
            (d) => { d.treaties = [{ kingdoms: [1, 2], type: 'marriage', left: 5 }]; },
            (d) => { d.treaties = [{ kingdoms: [1, 2], type: 'truce', left: 'soon' }]; },
            (d) => { d.villages[0].tacticHistory = [3]; },
            (d) => { d.villages[0].tacticRecord = { orc_waaagh: { win: 'x' } }; },
            (d) => { d.villages[0].raidCooldownLeft = 'x'; },
        ];
        for (const mutate of bad) {
            const d = JSON.parse(JSON.stringify(good));
            mutate(d);
            const { w: w2, ai: ai2 } = flatWorld(80);
            const keep = addVillage(ai2, new Village('dwarf', 30, 30, w2));
            assert.throws(() => SaveManager.deserialize(engine(w2, ai2), d), /Corrupt save/);
            assert.deepEqual(ai2.villages, [keep], 'live world untouched');
        }
    });
}
