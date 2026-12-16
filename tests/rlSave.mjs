// revo_v29 Task 3: save v7 stores the village culture Q-table and each citizen's personal Q
// (sparse Int16), with counters; v6-and-older saves, or a save without `rl`, load blank brains.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { SaveManager, SAVE_VERSION } from '../js/saveManager.js';
import { N_ACTIONS } from '../js/rlBrain.js';

function flatWorld(size = 40) {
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

const engine = (w, ai) => ({ world: w, ai, camera: { fitToWorld() {} } });

function livedInWorld() {
    const { w, ai } = flatWorld();
    const v = new Village('human', 15, 15, w);
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    const e = new Entity('human', 16, 16, v.id);
    ai.entities.push(e);
    const c = v.rlCulture;
    c.qTable[0] = 1.5;
    c.qTable[7 * N_ACTIONS + 3] = -4.25;
    c.qTable[215 * N_ACTIONS + 8] = 11.9;
    c.visited = 3;
    c.lessonsLearned = 4;
    c.defianceCount = 2;
    c.avgMastery = 3 / 1944;
    e.rl.personalQ.set(12, 0.731);
    e.rl.personalQ.set(100, -2.002);
    e.rl.cultureShare = 0.55;
    e.rl.lastSource = 'culture';
    return { w, ai, v, e };
}

function reload(save) {
    const { w, ai } = flatWorld();
    SaveManager.deserialize(engine(w, ai), JSON.parse(JSON.stringify(save)));
    return { ai, v: ai.villages[0], e: ai.entities.find((x) => x.rl) };
}

export default function register(test) {
    test('RL save v7: culture and personal Q round-trip within 0.005, counters kept', () => {
        const { w, ai } = livedInWorld();
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        assert.ok(SAVE_VERSION >= 7, 'v7+ saves carry RL brains');
        assert.equal(save.version, SAVE_VERSION);
        assert.equal(save.villages[0].rl.v, 1);
        assert.equal(save.entities[0].rl.v, 1);
        assert.deepEqual(save.villages[0].rl.q.length, 6, 'sparse: three cells → six numbers');

        const { v, e } = reload(save);
        const q = v.rlCulture.qTable;
        assert.ok(Math.abs(q[0] - 1.5) < 0.005);
        assert.ok(Math.abs(q[7 * N_ACTIONS + 3] + 4.25) < 0.005);
        assert.ok(Math.abs(q[215 * N_ACTIONS + 8] - 11.9) < 0.005);
        assert.equal(q.filter((x) => x !== 0).length, 3);
        assert.equal(v.rlCulture.visited, 3);
        assert.equal(v.rlCulture.lessonsLearned, 4);
        assert.equal(v.rlCulture.defianceCount, 2);
        assert.ok(Math.abs(v.rlCulture.avgMastery - 3 / 1944) < 1e-9);
        assert.ok(Math.abs(e.rl.personalQ.get(12) - 0.731) < 0.005);
        assert.ok(Math.abs(e.rl.personalQ.get(100) + 2.002) < 0.005);
        assert.equal(e.rl.personalQ.size, 2);
        assert.equal(e.rl.cultureShare, 0.55);
        assert.equal(e.rl.lastSource, 'culture');
    });

    test('RL save v7: a v6 save, or one without rl, loads blank brains', () => {
        const { w, ai } = livedInWorld();
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        for (const old of [6, 7]) {
            const s = JSON.parse(JSON.stringify(save));
            s.version = old;
            delete s.villages[0].rl;
            delete s.entities[0].rl;
            const { v, e } = reload(s);
            assert.equal(v.rlCulture.qTable.some((x) => x !== 0), false, `v${old}: blank culture`);
            assert.equal(v.rlCulture.lessonsLearned, 0);
            assert.equal(v.rlCulture.visited, 0);
            assert.equal(e.rl.personalQ.size, 0, `v${old}: blank personal Q`);
            assert.equal(e.rl.cultureShare, -1);
            assert.equal(e.rl.lastSource, 'instinct');
        }
        // A v6 save that somehow carries rl data ignores it (the format did not exist yet)
        const s6 = JSON.parse(JSON.stringify(save));
        s6.version = 6;
        const { v } = reload(s6);
        assert.equal(v.rlCulture.qTable.some((x) => x !== 0), false);
    });

    test('RL save v7: malformed rl blocks load as blank brains, never throw', () => {
        const { w, ai } = livedInWorld();
        const save = JSON.parse(JSON.stringify(SaveManager.serialize(engine(w, ai))));
        save.villages[0].rl = { v: 1, q: 'nope', lessons: -3, defiance: 'x', mastery: NaN };
        save.entities[0].rl = { v: 99, q: [1, 2], share: 7, lastSource: '<script>' };
        const { v, e } = reload(save);
        assert.equal(v.rlCulture.qTable.some((x) => x !== 0), false);
        assert.equal(v.rlCulture.lessonsLearned, 0);
        assert.equal(v.rlCulture.defianceCount, 0);
        assert.equal(e.rl.personalQ.size, 0, 'unknown rl version → blank');
        assert.equal(e.rl.lastSource, 'instinct');
    });
}
