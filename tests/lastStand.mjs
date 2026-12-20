// A people's last town capitulates instead of falling (js/diplomacy.js _capitulate): through the peace
// evaluation when it is beaten (even by a crushing winner at its gates) and at once when its hall falls
// with the enemy in its core. A town whose people have another town still falls as before.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village, treatyKey } from '../js/village.js';
import { BuildingType } from '../js/building.js';
import { setSimRandomOverride } from '../js/simContext.js';

function flatWorld(width = 120, height = 120) {
    const w = new World(width, height, 16);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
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

function people(ai, v, n, role = 'worker', dx = 0) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const e = new Entity(v.race, v.centerX + dx + (i % 3) * 0.6, v.centerY + 1 + Math.floor(i / 3) * 0.6, v.id);
        e.age = e.maxAge * 0.3;
        e.role = role;
        e.hunger = 0;
        ai._registerEntity(e);
        out.push(e);
    }
    return out;
}

function withRandom(fn, value = 0.5) {
    setSimRandomOverride(() => value);
    try {
        return fn();
    } finally {
        setSimRandomOverride(null);
    }
}

const eventKeys = (w) => w.majorEvents.concat(w.activityEvents).map((e) => e.textKey);

/** A crushing orc realm at war with human town L, whose capture is under way, and L beaten in the ledger. */
function beatenTown() {
    const { w, ai } = flatWorld();
    ai.aiTick = 5000;
    const W = addVillage(ai, new Village('orc', 20, 20, w), 25);
    const L = addVillage(ai, new Village('human', 70, 20, w), 4);
    people(ai, W, 10, 'soldier');
    W.doctrine = 'blood_hegemon';
    ai._setKingdomRelation(W.kingdomId, L.kingdomId, 'war');
    W.bloodFeuds.add(L.kingdomId);
    const war = ai._warLedger(W.kingdomId, L.kingdomId);
    const sW = W.kingdomId < L.kingdomId ? 0 : 1;
    war.deaths[1 - sW] = 11;
    war.score = sW === 0 ? 11 : -11;
    L.capturingKingdomId = W.kingdomId;
    L.captureProgress = 40;
    Object.assign(L.resources, { gold: 500, iron: 0, stone: 0 });
    return { w, ai, W, L };
}

export default function register(test) {
    console.log('\n=== LAST STAND: A PEOPLE\'S LAST TOWN CAPITULATES ===');

    test('Last stand: a town is its people\'s last while no other town of its race has anyone left', () => {
        const { w, ai } = flatWorld();
        const a = addVillage(ai, new Village('elf', 20, 20, w), 6);
        addVillage(ai, new Village('orc', 60, 20, w), 6);
        assert.equal(ai._lastOfRace(a), true);
        const kin = addVillage(ai, new Village('elf', 20, 80, w), 3);
        assert.equal(ai._lastOfRace(a), false, 'another elf town lives');
        assert.equal(ai._lastOfRace(kin), false);
        kin.population = 0;
        assert.equal(ai._lastOfRace(a), true, 'an empty town does not count');
    });

    test('Last stand: a beaten last town capitulates to a crushing winner at its gates (tribute, truce, no conquest)', () => {
        const { w, ai, W, L } = beatenTown();
        const goldW = W.resources.gold;
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.equal(W.isAtWarWith(L.id), false, 'the war is over');
        assert.equal(L.race, 'human', 'the people keep their town');
        assert.equal(L.kingdomId, L.id, 'and their realm');
        assert.ok(ai.villageMap.has(L.id));
        assert.ok(W.resources.gold > goldW, 'tribute paid');
        const truce = ai.treaties.get(treatyKey(W.kingdomId, L.kingdomId));
        assert.equal(truce?.type, 'truce');
        assert.equal(truce.terms.tributeFrom, L.kingdomId, 'a tributary: it pays again when the truce runs out');
        assert.equal(truce.terms.kind, undefined);
        assert.ok(eventKeys(w).includes('event.capitulation'));
        assert.deepEqual(ai.checkInvariants(), []);
    });

    test('Last stand: a town whose people have another town is still fought for to the end', () => {
        const { w, ai, W, L } = beatenTown();
        const kin = addVillage(ai, new Village('human', 70, 100, w), 6);
        kin.setRelation(W.id, 'peace');
        W.setRelation(kin.id, 'peace');
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.ok(W.isAtWarWith(L.id), 'the siege goes on (T3: no peace while a town is being taken)');
        assert.ok(!eventKeys(w).includes('event.capitulation'));
    });

    test('Last stand: from the winner\'s fifth era the last town swears fealty instead', () => {
        const { ai, W, L } = beatenTown();
        W.techLevel = 5;
        L.techLevel = 5;
        withRandom(() => ai._evaluatePeace(), 0.5);
        assert.equal(W.isAtWarWith(L.id), false);
        assert.equal(ai._overlordOf(L.kingdomId), W.kingdomId, 'a vassal of the winner');
        assert.ok(ai._treaty(W.kingdomId, L.kingdomId, 'vassal'));
        assert.equal(L.race, 'human');
    });

    test('Last stand: when its hall falls with the enemy in its core the last town capitulates at once', () => {
        const run = (withKin) => {
            const { w, ai } = flatWorld(60, 40);
            const orc = addVillage(ai, new Village('orc', 10, 20, w), 0);
            const human = addVillage(ai, new Village('human', 26, 20, w), 0);
            human.exodusDone = true; // the refugees have already left (A5 exodus, npcAiA5.mjs)
            orc.setRelation(human.id, 'war');
            human.setRelation(orc.id, 'war');
            people(ai, orc, 1, 'leader');
            people(ai, orc, 5, 'soldier').forEach((s, i) => {
                s.x = human.centerX - 1 + (i % 3);
                s.y = human.centerY - 1 + Math.floor(i / 3);
            });
            people(ai, human, 4, 'worker', 2);
            if (withKin) {
                const kin = addVillage(ai, new Village('human', 50, 34, w), 0);
                people(ai, kin, 3);
            }
            human.buildings.find((b) => b.type === BuildingType.TOWN_HALL).takeDamage(1e6);
            let progress = 0;
            for (let i = 0; i < 30 && ai.villageMap.has(human.id) && human.isAtWarWith(orc.id); i++) {
                ai.step(0.25);
                progress = Math.max(progress, human.captureProgress || 0);
            }
            return { w, ai, orc, human, progress };
        };
        const last = run(false);
        assert.equal(last.human.isAtWarWith(last.orc.id), false, 'capitulated');
        assert.equal(last.progress, 0, 'no capture progress: it gave in as the hall fell');
        assert.ok(last.ai.villageMap.has(last.human.id) && last.human.race === 'human' && last.human.kingdomId === last.human.id);
        assert.ok(eventKeys(last.w).includes('event.capitulation'));
        assert.deepEqual(last.ai.checkInvariants(), []);
        const kin = run(true);
        assert.ok(kin.progress > 0, 'with kin elsewhere the town is taken as before');
        assert.ok(!eventKeys(kin.w).includes('event.capitulation'));
    });
}
