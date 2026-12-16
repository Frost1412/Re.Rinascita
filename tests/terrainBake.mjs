// Terrain bake helpers (8-neighbour redraw set, progressive bake queue, transition layers per tile).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { terrainRedrawSet, BakeQueue, tileLayers, BLEND_SHADE } from '../js/render/terrainBake.js';
import { kindRank, composeTile, paintTexture } from '../js/art/terrainPainter.js';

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

    test('terrainBake: tileLayers draws a family through its lowest-rank kind, higher-rank kinds of it on top', () => {
        // sand centre; grass (autumn) north, grass (summer) east and north-east, forest south-west corner only
        const kinds = { '2,1': 'grass_autumn', '3,2': 'grass_summer', '3,1': 'grass_summer', '1,3': 'forest_winter' };
        const w = fakeWorld(5, 5, (x, y) => kinds[`${x},${y}`] || 'sand');
        const layers = tileLayers(w, w.getTile(2, 2), (t) => t.kind);
        assert.deepEqual(layers.map((l) => l.kind), ['grass_summer', 'grass_autumn', 'forest_winter']);
        assert.equal(layers[0].mask, 0b101, 'family mask N + E; NE dropped (adjacent orthogonals hold grass)');
        assert.equal(layers[1].mask, 1, 'autumn over its own N bit');
        assert.equal(layers[2].mask, 1 << 5, 'SW corner only');
        for (const l of layers) assert.equal(l.shade, undefined, 'cross-family layers keep the default shade rim');
        assert.deepEqual(tileLayers(w, w.getTile(2, 1), (t) => t.kind), [], 'grass gets no overlay from sand');
        // world edge: missing neighbours are null, not a family
        const edge = tileLayers(fakeWorld(2, 1, (x) => (x ? 'grass_summer' : 'sand')), { x: 0, y: 0, kind: 'sand' }, (t) => t.kind);
        assert.equal(edge.length, 1);
        assert.equal(edge[0].mask, 1 << 2);
    });

    test('terrainBake: same-family kind boundaries blend (higher rank over lower), same kinds do not', () => {
        assert.ok(kindRank('deep0') < kindRank('deep1') && kindRank('deep1') < kindRank('deep2'));
        assert.ok(kindRank('shallow0') < kindRank('shallow1'));
        assert.ok(kindRank('mountain0') < kindRank('mountain1') && kindRank('mountain1') < kindRank('mountain2'));
        const seasons = ['spring', 'summer', 'autumn', 'winter'];
        for (const f of ['grass', 'forest']) for (let i = 1; i < 4; i++) assert.ok(kindRank(`${f}_${seasons[i - 1]}`) < kindRank(`${f}_${seasons[i]}`));

        const kind = (t) => t.kind;
        // deep0 centre: deep2 north, deep1 east, deep0 elsewhere
        const kinds = { '2,1': 'deep2', '3,2': 'deep1' };
        const w = fakeWorld(5, 5, (x, y) => kinds[`${x},${y}`] || 'deep0');
        const layers = tileLayers(w, w.getTile(2, 2), kind);
        assert.deepEqual(layers.map((l) => [l.kind, l.mask]), [['deep1', 1 << 2], ['deep2', 1]], 'ascending rank, own bits');
        for (const l of layers) assert.equal(l.shade, BLEND_SHADE);
        assert.deepEqual(tileLayers(w, w.getTile(2, 1), kind), [], 'deep2 gets nothing from lower deep kinds');
        assert.deepEqual(tileLayers(fakeWorld(3, 3, () => 'grass_summer'), { x: 1, y: 1, kind: 'grass_summer' }, kind), [], 'same kind: no layer');
        // a season edge: summer grass next to winter grass gets a winter band; diagonal dropped next to its orthogonal
        const sw = fakeWorld(3, 3, (x) => (x === 2 ? 'grass_winter' : 'grass_summer'));
        assert.deepEqual(tileLayers(sw, sw.getTile(1, 1), kind).map((l) => [l.kind, l.mask]), [['grass_winter', 1 << 2]]);
        // shade 1 = no rim: every covered pixel is the overlay texture itself
        const base = paintTexture('deep0', 0), top = paintTexture('deep2', 0);
        const px = composeTile('deep0', 0, [{ kind: 'deep2', mask: 1 << 2, shade: 1 }], 0);
        let covered = 0;
        for (let i = 0; i < 32 * 32; i++) {
            const same = (d) => d[i * 4] === px[i * 4] && d[i * 4 + 1] === px[i * 4 + 1] && d[i * 4 + 2] === px[i * 4 + 2];
            assert.ok(same(base) || same(top), `pixel ${i} is base or overlay`);
            if (!same(base)) covered++;
        }
        assert.ok(covered > 100, 'east band covered');
    });

    test('terrainBake: tileLayers ignore() drops a neighbour from every overlay (cliff edges stay straight)', () => {
        // forest centre under a mountain row (N, NE, NW) with a mountain to the east too
        const w = fakeWorld(3, 3, (x, y) => (y === 0 || x === 2 ? 'mountain0' : 'forest_summer'));
        const all = tileLayers(w, w.getTile(1, 1), (t) => t.kind);
        assert.deepEqual(all.map((l) => [l.kind, l.mask]), [['mountain0', 0b101]]);
        const northRow = (i) => i === 7 || i <= 1;
        const noNorth = tileLayers(w, w.getTile(1, 1), (t) => t.kind, (i) => northRow(i));
        assert.deepEqual(noNorth.map((l) => [l.kind, l.mask]), [['mountain0', 1 << 2]], 'only the east band is left');
    });
}
