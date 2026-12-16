// Terrain bake helpers (8-neighbour redraw set, progressive bake queue, transition layers per tile).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { terrainRedrawSet, BakeQueue, tileLayers } from '../js/render/terrainBake.js';

/** Minimal world: w x h grid of { x, y, kind } tiles with a bounds-checked getTile. */
function fakeWorld(w, h, kindAt = () => 'grass_summer') {
    const tiles = [];
    for (let y = 0; y < h; y++) {
        const row = [];
        for (let x = 0; x < w; x++) row.push({ x, y, kind: kindAt(x, y) });
        tiles.push(row);
    }
    return {
        width: w,
        height: h,
        tiles,
        getTile: (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? tiles[y][x] : null),
    };
}

export default function register(test) {
    test('terrainBake: redraw set is the dirty tile plus its 8 neighbours (clipped to the world)', () => {
        const w = fakeWorld(5, 5);
        const centre = terrainRedrawSet(w, [w.getTile(2, 2)]);
        assert.equal(centre.size, 9);
        for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) assert.ok(centre.has(w.getTile(x, y)), `${x},${y}`);
        const corner = terrainRedrawSet(w, new Set([w.getTile(0, 0)]));
        assert.equal(corner.size, 4);
        const pair = terrainRedrawSet(w, [w.getTile(1, 1), w.getTile(2, 1)]);
        assert.equal(pair.size, 12, 'overlapping neighbourhoods are deduplicated');
    });

    test('terrainBake: BakeQueue drains nearest-first and stops when the clock passes the budget', () => {
        const dist = { 10: 50, 11: 5, 12: 30, 13: 1, 14: 99 };
        const q = new BakeQueue((i) => dist[i]);
        for (const i of [10, 11, 12, 13, 14, 12]) q.push(i);
        assert.equal(q.size, 5, 'push deduplicates');
        let t = 0;
        const baked = [];
        const n = q.drain(4, () => t, (i) => { baked.push(i); t += 1.5; });
        assert.equal(n, 3);
        assert.deepEqual(baked, [13, 11, 12]);
        assert.equal(q.size, 2);
        assert.ok(q.has(10) && q.has(14) && !q.has(13));
        q.delete(10);
        assert.equal(q.drain(4, () => t, (i) => baked.push(i)), 1);
        assert.deepEqual(baked, [13, 11, 12, 14]);
    });

    test('terrainBake: drain on an empty queue returns 0 and never calls bake', () => {
        const q = new BakeQueue();
        assert.equal(q.drain(4, () => 0, () => assert.fail('bake called')), 0);
    });

    test('terrainBake: tileLayers maps transition families to the kind of the first N,E,S,W,NE,SE,SW,NW neighbour', () => {
        // sand centre; grass (autumn) north, grass (summer) east, forest south-west corner only
        const kinds = { '2,1': 'grass_autumn', '3,2': 'grass_summer', '3,1': 'grass_summer', '1,3': 'forest_winter' };
        const w = fakeWorld(5, 5, (x, y) => kinds[`${x},${y}`] || 'sand');
        const layers = tileLayers(w, w.getTile(2, 2), (t) => t.kind);
        assert.deepEqual(layers.map((l) => l.kind), ['grass_autumn', 'forest_winter']);
        assert.equal(layers[0].mask, 0b101, 'N + E; NE dropped (adjacent orthogonals hold grass)');
        assert.equal(layers[1].mask, 1 << 5, 'SW corner only');
        assert.deepEqual(tileLayers(w, w.getTile(2, 1), (t) => t.kind), [], 'grass gets no overlay from sand');
        // world edge: missing neighbours are null, not a family
        const edge = tileLayers(fakeWorld(2, 1, (x) => (x ? 'grass_summer' : 'sand')), { x: 0, y: 0, kind: 'sand' }, (t) => t.kind);
        assert.equal(edge.length, 1);
        assert.equal(edge[0].mask, 1 << 2);
    });
}
