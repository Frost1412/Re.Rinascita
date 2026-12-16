// Terrain bake helpers (8-neighbour redraw set, progressive bake queue, transition layers per tile).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { terrainRedrawSet, BakeQueue, tileLayers, BLEND_SHADE } from '../js/render/terrainBake.js';
import { kindRank, composeTile, paintTexture, edgeMask, shoreDistance, shoreOverhang, OVERHANG_DEPTH } from '../js/art/terrainPainter.js';
import { waterGlints, coarseGlint, coarseStroke, COARSE_GLINT_PERIOD, surfOffset, surfRing, GLINT_H, lavaCrackPixels, lavaGlowAlpha, LAVA_GLOW_FADE } from '../js/render/waterAnim.js';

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

    test('waterAnim: waterGlints is deterministic for the same (x, y, t)', () => {
        let seen = 0;
        for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) for (const t of [0, 0.34, 1.01, 2.5, 7.9, 123.4]) {
            const a = waterGlints(x, y, t), b = waterGlints(x, y, t);
            assert.deepEqual(a, b, `${x},${y},${t}`);
            assert.ok(a.length <= 2, '0-2 glints');
            seen += a.length;
            // same frame (floor(t*3) % 8) -> same glints
            assert.deepEqual(waterGlints(x, y, t + 8 / 3), a, 'frame repeats every 8/3 s');
        }
        assert.ok(seen > 0, 'some tiles glint');
    });

    test('waterAnim: every glint lies inside [0, 16) both ways, half-unit rects', () => {
        for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) for (let f = 0; f < 8; f++) {
            for (const g of waterGlints(x, y, f / 3 + 0.01)) {
                assert.ok(g.dx >= 0 && g.dx + g.w <= 16, `x ${JSON.stringify(g)}`);
                assert.ok(g.dy >= 0 && g.dy + GLINT_H <= 16, `y ${JSON.stringify(g)}`);
                assert.ok(g.w > 0);
                for (const v of [g.dx, g.dy, g.w]) assert.equal(v * 2, Math.round(v * 2), 'half-unit grid');
            }
        }
        assert.equal(GLINT_H, 0.5);
    });

    test('waterAnim: coarse glints (zoomed-out water) are sparse, moving, deterministic and fit their tile at every zoom', () => {
        const zooms = [0.2, 0.35, 0.43, 0.52, 0.86, 1, 1.49];
        let lit = 0, total = 0;
        const changed = new Set();
        for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) {
            let prev = coarseGlint(x, y, 0);
            for (let f = 1; f <= COARSE_GLINT_PERIOD / 3 * 3; f++) {
                const t = f / 3 + 0.01;
                const g = coarseGlint(x, y, t);
                assert.equal(coarseGlint(x, y, t), g, 'deterministic (shared frozen entry)');
                assert.equal(coarseGlint(x, y, t + COARSE_GLINT_PERIOD / 3), g, 'repeats every period');
                total++;
                if (g) {
                    lit++;
                    for (const zd of zooms) {
                        const s = coarseStroke(zd);
                        const w = Math.max(g.w, s.w);
                        assert.ok(g.dx >= 0 && g.dx + w <= 16, `x ${JSON.stringify(g)} w ${w} @${zd}`);
                        assert.ok(g.dy >= 0 && g.dy + s.h <= 16, `y ${JSON.stringify(g)} h ${s.h} @${zd}`);
                    }
                }
                if (g !== prev) changed.add(y * 30 + x);
                prev = g;
            }
        }
        const share = lit / total;
        assert.ok(share > 0.04 && share < 0.16, `sparse: ${share.toFixed(3)} of tile-frames lit`);
        assert.equal(changed.size, 900, 'every tile animates over a period');
        // at least one device pixel tall whenever the zoom allows it inside a tile
        for (const zd of zooms) {
            const s = coarseStroke(zd);
            assert.ok(s.h * zd >= Math.min(1, 3 * zd) - 1e-9, `h ${s.h} @${zd}`);
            assert.ok(s.w >= s.h, 'a stroke, not a dot');
        }
    });

    test('waterAnim: surfOffset is in [0, 2.5] in 0.5 steps and reaches both ends', () => {
        const seen = new Set();
        for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) for (let k = 0; k < 60; k++) {
            const o = surfOffset(x, y, k * 0.137);
            assert.ok(o >= 0 && o <= 2.5, `${o}`);
            assert.equal(o * 2, Math.round(o * 2), `${o} is a multiple of 0.5`);
            seen.add(o);
        }
        assert.ok(seen.has(0) && seen.has(2.5));
    });

    test('waterAnim: shore surf follows the land coverage, never on a covered pixel, inside the tile', () => {
        const combos = [[1], [4], [1 << 2], [1 | 4], [1 << 1], [1 << 3, 1 << 7], [0b10101], [1, 1 << 2], [255], [0b1010]];
        for (let m = 1; m < 256; m += 17) combos.push([m]);
        for (const masks of combos) for (let seed = 0; seed < 4; seed++) {
            const cover = new Uint8Array(1024);
            for (const m of masks) { const e = edgeMask(m, seed); for (let i = 0; i < 1024; i++) if (e[i]) cover[i] = 1; }
            const dist = shoreDistance(masks, seed);
            assert.equal(dist.length, 1024);
            let any = 0;
            for (let o = 0; o <= 2.5; o += 0.5) {
                const ring = surfRing(dist, o);
                for (const i of ring) {
                    assert.ok(i >= 0 && i < 1024, 'inside the 32x32 tile');
                    assert.equal(cover[i], 0, `masks ${masks} seed ${seed} offset ${o}: pixel ${i} is land`);
                    assert.equal(dist[i], o * 2 + 1, 'ring sits offset*2+1 texels from the shoreline');
                    // 4-neighbour of the ring one texel nearer the shore exists (the ring hugs the mask)
                    const x = i & 31, y = i >> 5;
                    const nb = [x > 0 && dist[i - 1], x < 31 && dist[i + 1], y > 0 && dist[i - 32], y < 31 && dist[i + 32]];
                    assert.ok(nb.some((d) => d !== false && d === o * 2), 'adjacent to the previous ring');
                }
                any += ring.length;
            }
            if (!masks.includes(255)) assert.ok(any > 0, `masks ${masks} seed ${seed}: some surf`);
        }
        assert.equal(surfRing(shoreDistance([], 0), 0).length, 0, 'no land, no surf');
    });

    test('waterAnim: lava crack pulse lights only the texture\'s molten seams', () => {
        for (let v = 0; v < 4; v++) {
            const tex = paintTexture('lava', v);
            const { core, hot } = lavaCrackPixels(tex);
            assert.ok(core.length > 20 && hot.length > 20, `variant ${v}: cracks found`);
            assert.ok(core.length + hot.length < 1024 / 2, 'seams, not plates');
            for (const i of core) assert.deepEqual([tex[i * 4], tex[i * 4 + 1], tex[i * 4 + 2]], [0xff, 0xe0, 0x66]);
            for (const i of hot) assert.deepEqual([tex[i * 4], tex[i * 4 + 1], tex[i * 4 + 2]], [0xff, 0xa3, 0x1a]);
        }
        assert.equal(lavaCrackPixels(paintTexture('sand', 0)).core.length, 0);
    });

    test('terrainBake: shore overhang lies only on water pixels inside the tile, just under the organic land edge', () => {
        const combos = [[['sand', 1]], [['sand', 1 << 1]], [['grass_summer', 1 | 4]], [['sand', 1], ['snow', 1 << 2]], [['sand', 0b10000011]], [['sand', 1 << 7], ['forest_summer', 1 << 1]]];
        for (let m = 1; m < 256; m += 23) combos.push([['sand', m]]);
        for (const c of combos) for (let seed = 0; seed < 4; seed++) {
            const layers = c.map(([kind, mask]) => ({ kind, mask }));
            const top = new Int8Array(1024).fill(-1);
            layers.forEach((L, l) => { const e = edgeMask(L.mask, seed); for (let i = 0; i < 1024; i++) if (e[i]) top[i] = l; });
            const { idx, k, src } = shoreOverhang(layers, seed);
            assert.equal(idx.length, k.length);
            for (let n = 0; n < idx.length; n++) {
                const i = idx[n];
                assert.ok(i >= 0 && i < 1024, 'inside the tile');
                assert.equal(top[i], -1, `${JSON.stringify(c)} seed ${seed}: pixel ${i} is land`);
                assert.ok(k[n] >= 1 && k[n] <= OVERHANG_DEPTH);
                assert.ok((i >> 5) - k[n] >= 0);
                assert.equal(top[i - k[n] * 32], src[n], 'land k texels straight above, topmost layer');
                for (let d = 1; d < k[n]; d++) assert.equal(top[i - d * 32], -1, 'nearest land above');
            }
            if (c[0][1] === 1) assert.ok(idx.length >= 32, 'a bank under the north band');
        }
        assert.equal(shoreOverhang([{ kind: 'sand', mask: 1 << 4 }], 0).idx.length, 0, 'land to the south: no overhang');
        assert.equal(shoreOverhang([{ kind: 'sand', mask: 1 << 2 }], 0).idx.length, 0, 'land to the east: no overhang');
        assert.equal(shoreOverhang([], 0).idx.length, 0);
        // surf built with the bank as land never draws over it
        for (let seed = 0; seed < 4; seed++) {
            const bank = shoreOverhang([{ kind: 'sand', mask: 1 }], seed).idx;
            const dist = shoreDistance([1], seed, bank);
            for (const i of bank) assert.equal(dist[i], 0);
            for (let o = 0; o <= 2.5; o += 0.5) for (const i of surfRing(dist, o)) assert.ok(!bank.includes(i), 'surf off the bank');
        }
    });

    test('waterAnim: lava glow follows the lava coverage and fades out over 3 texels; cracks only on lava', () => {
        for (let seed = 0; seed < 4; seed++) for (const mask of [1, 1 << 3, 0b101, 0b1010101]) {
            const dist = shoreDistance([mask], seed);
            const a = lavaGlowAlpha(dist);
            for (let i = 0; i < 1024; i++) {
                if (dist[i] === 0) assert.equal(a[i], 255);
                else if (dist[i] < LAVA_GLOW_FADE.length) assert.ok(a[i] > 0 && a[i] < 255 && a[i] === Math.round(LAVA_GLOW_FADE[dist[i]] * 255));
                else assert.equal(a[i], 0, 'no glow beyond the fade');
            }
            const px = composeTile('sand', seed, [{ kind: 'lava', mask }], seed);
            const { core, hot } = lavaCrackPixels(px, dist);
            assert.ok(core.length + hot.length > 0, 'the lava band has seams');
            for (const i of [...core, ...hot]) assert.equal(dist[i], 0, 'pulse pixel is lava-covered');
        }
        assert.deepEqual(Array.from(LAVA_GLOW_FADE.slice(1)).every((v, i) => v < LAVA_GLOW_FADE[i]), true, 'monotone fade');
    });
}
