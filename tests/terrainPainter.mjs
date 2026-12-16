// Terrain painter (32px biome textures, autotile transition masks, shore foam, decorations).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import {
    TEX, TERRAIN_KINDS, TEXTURE_VARIANTS, BIOME_PRIORITY, RELIEF, DECO_NAMES,
    kindForTile, familyOf, paintTexture, transitionLayers, edgeMask, composeTile, cliffFace, decoSprite,
    clearTerrainCaches,
} from '../js/art/terrainPainter.js';

const N = 32 * 32;
const rgb = (d, i) => (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2];
const colourSet = (d) => {
    const s = new Set();
    for (let i = 0; i < d.length / 4; i++) s.add(rgb(d, i));
    return s;
};
const FOAM = new Set([0xf4fcff, 0xb8ecff]);
const tile = (type, elevation = 0.5) => ({ type, elevation });

export default function register(test) {
    test('terrain: kind list, sizes and priorities match the brief', () => {
        assert.equal(TEX, 32);
        assert.equal(TEXTURE_VARIANTS, 4);
        assert.deepEqual(TERRAIN_KINDS, ['deep0', 'deep1', 'deep2', 'shallow0', 'shallow1', 'sand',
            'grass_spring', 'grass_summer', 'grass_autumn', 'grass_winter',
            'forest_spring', 'forest_summer', 'forest_autumn', 'forest_winter',
            'mountain0', 'mountain1', 'mountain2', 'snow', 'lava', 'ash']);
        const order = ['deep', 'shallow', 'sand', 'ash', 'grass', 'forest', 'snow', 'mountain', 'lava'];
        for (let i = 1; i < order.length; i++) assert.ok(BIOME_PRIORITY[order[i - 1]] < BIOME_PRIORITY[order[i]], order[i]);
        assert.equal(familyOf('deep2'), 'deep');
        assert.equal(familyOf('grass_autumn'), 'grass');
        assert.equal(familyOf('mountain1'), 'mountain');
        assert.equal(familyOf('sand'), 'sand');
        assert.equal(typeof RELIEF.cliffFace, 'function');
    });

    test('terrain: kindForTile reuses the renderer thresholds and seasons', () => {
        assert.equal(kindForTile(tile(TileType.DEEP_WATER, 0.1)), 'deep0');
        assert.equal(kindForTile(tile(TileType.DEEP_WATER, 0.2)), 'deep1');
        assert.equal(kindForTile(tile(TileType.DEEP_WATER, 0.25)), 'deep2');
        assert.equal(kindForTile(tile(TileType.SHALLOW_WATER, 0.29)), 'shallow0');
        assert.equal(kindForTile(tile(TileType.SHALLOW_WATER, 0.3)), 'shallow1');
        assert.equal(kindForTile(tile(TileType.MOUNTAIN, 0.7)), 'mountain0');
        assert.equal(kindForTile(tile(TileType.MOUNTAIN, 0.74)), 'mountain1');
        assert.equal(kindForTile(tile(TileType.MOUNTAIN, 0.8)), 'mountain2');
        assert.equal(kindForTile(tile(TileType.SAND)), 'sand');
        assert.equal(kindForTile(tile(TileType.SNOW)), 'snow');
        assert.equal(kindForTile(tile(TileType.LAVA)), 'lava');
        assert.equal(kindForTile(tile(TileType.ASH)), 'ash');
        for (const s of ['spring', 'summer', 'autumn', 'winter']) {
            assert.equal(kindForTile(tile(TileType.GRASS), s), `grass_${s}`);
            assert.equal(kindForTile(tile(TileType.FOREST), s), `forest_${s}`);
        }
        assert.equal(kindForTile(tile(TileType.GRASS)), 'grass_summer');
    });

    test('terrain: every kind x variant is a 32x32 opaque, deterministic, varied texture', () => {
        for (const k of TERRAIN_KINDS) {
            const first = [];
            for (let v = 0; v < TEXTURE_VARIANTS; v++) {
                const t = paintTexture(k, v);
                assert.ok(t instanceof Uint8ClampedArray, k);
                assert.equal(t.length, 4096, k);
                for (let i = 3; i < t.length; i += 4) assert.equal(t[i], 255, `${k}/${v} not opaque`);
                first.push(t.slice());
            }
            assert.notDeepEqual(first[0], first[1], `${k}: variants 0 and 1 are identical`);
            assert.ok(colourSet(first[0]).size >= 4, `${k} has only ${colourSet(first[0]).size} colours`);
        }
        clearTerrainCaches();
        for (const k of TERRAIN_KINDS) {
            for (let v = 0; v < TEXTURE_VARIANTS; v++) {
                const a = paintTexture(k, v).slice();
                clearTerrainCaches();
                assert.deepEqual(paintTexture(k, v), a, `${k}/${v} not deterministic`);
            }
        }
    });

    test('terrain: variants tile seamlessly (all variants share their border pixels)', () => {
        for (const k of TERRAIN_KINDS) {
            const a = paintTexture(k, 0);
            for (let v = 1; v < TEXTURE_VARIANTS; v++) {
                const b = paintTexture(k, v);
                for (let t = 0; t < 32; t++) {
                    for (const i of [t, 31 * 32 + t, t * 32, t * 32 + 31]) {
                        assert.equal(rgb(a, i), rgb(b, i), `${k} variant ${v} border pixel ${i} differs`);
                    }
                }
            }
        }
    });

    test('terrain: transitionLayers picks higher-priority families with diagonal dropping', () => {
        const g = (pos) => { const a = Array(8).fill(null); for (const p of pos) a[p] = 'grass'; return a; };
        assert.deepEqual(transitionLayers('sand', g([0])), [{ family: 'grass', mask: 0b00000001 }]);
        assert.deepEqual(transitionLayers('grass', Array(8).fill('sand')), []);
        assert.deepEqual(transitionLayers('sand', g([1])), [{ family: 'grass', mask: 0b10 }]);
        assert.deepEqual(transitionLayers('sand', g([0, 1])), [{ family: 'grass', mask: 0b01 }]);
        assert.deepEqual(transitionLayers('sand', g([1, 2])), [{ family: 'grass', mask: 0b100 }]);
        // ascending priority: sand, then grass, then mountain
        const mix = ['mountain', null, 'grass', null, 'sand', null, null, null];
        assert.deepEqual(transitionLayers('shallow', mix).map((l) => l.family), ['sand', 'grass', 'mountain']);
        assert.deepEqual(transitionLayers('shallow', mix).map((l) => l.mask), [0b10000, 0b100, 0b1]);
    });

    test('terrain: single-tile pond in sand gets mask 0b01010101, foam and no water in the outer ring', () => {
        const layers = transitionLayers('shallow', Array(8).fill('sand'));
        assert.deepEqual(layers, [{ family: 'sand', mask: 0b01010101 }]);
        const water = colourSet(paintTexture('shallow0', 0));
        for (const seed of [0, 1, 2, 3]) {
            const out = composeTile('shallow0', 0, [{ kind: 'sand', mask: layers[0].mask }], seed);
            assert.equal(out.length, 4096);
            let foam = 0;
            for (let i = 0; i < N; i++) if (FOAM.has(rgb(out, i))) foam++;
            assert.ok(foam > 20, `seed ${seed}: only ${foam} foam pixels`);
            for (let y = 0; y < 32; y++) {
                for (let x = 0; x < 32; x++) {
                    if (x >= 3 && x < 29 && y >= 3 && y < 29) continue;
                    const c = rgb(out, y * 32 + x);
                    assert.ok(!water.has(c) && !FOAM.has(c), `seed ${seed}: water at ${x},${y}`);
                }
            }
        }
    });

    test('terrain: shoreline sweep — every producible edge mask x seeds 0..3 x deep / shallow keeps foam and water off the land and foam on its edge', () => {
        // every mask transitionLayers can emit for one land family (diagonals only where both adjacent
        // orthogonals are clear, so e.g. 255 never occurs)
        const masks = new Set();
        for (let bits = 1; bits < 256; bits++) {
            const nbr = Array.from({ length: 8 }, (_, i) => ((bits >> i) & 1 ? 'sand' : null));
            for (const l of transitionLayers('shallow', nbr)) masks.add(l.mask);
        }
        assert.ok(masks.size >= 40 && !masks.has(255), `${masks.size} masks`);
        const near = (m, x, y) => (x > 0 && m[y * 32 + x - 1]) || (x < 31 && m[y * 32 + x + 1]) || (y > 0 && m[(y - 1) * 32 + x]) || (y < 31 && m[(y + 1) * 32 + x]);
        const buf = new Uint8ClampedArray(4096);
        for (const base of ['deep0', 'shallow0']) {
            for (let seed = 0; seed < 4; seed++) {
                const water = colourSet(paintTexture(base, seed));
                for (const mask of masks) {
                    const out = composeTile(base, seed, [{ kind: 'sand', mask }], seed, buf);
                    const cov = edgeMask(mask, seed);
                    let covered = 0, foam = 0;
                    for (let y = 0; y < 32; y++) {
                        for (let x = 0; x < 32; x++) {
                            const i = y * 32 + x, c = rgb(out, i);
                            const isFoam = c === 0xf4fcff || c === 0xb8ecff;
                            if (isFoam) foam++;
                            let bad = null;
                            if (cov[i]) {
                                covered++;
                                if (isFoam || water.has(c)) bad = 'foam / water on land';
                            } else if (near(cov, x, y)) {
                                if (c !== 0xf4fcff) bad = 'shoreline pixel is not outer foam';
                            } else if (c === 0xf4fcff) bad = 'outer foam off the shoreline';
                            if (bad) assert.fail(`${bad}: ${base} seed ${seed} mask ${mask.toString(2)} at ${x},${y}`);
                        }
                    }
                    assert.ok(covered > 0 && covered < N && foam > 0, `${base} seed ${seed} mask ${mask.toString(2)}: ${covered} covered, ${foam} foam`);
                }
            }
        }
    });

    test('terrain: composeTile without layers is the base texture; land over land has no foam', () => {
        assert.deepEqual(composeTile('grass_summer', 2, [], 5), paintTexture('grass_summer', 2));
        const out = composeTile('sand', 1, [{ kind: 'grass_summer', mask: 0b1 }], 0);
        for (let i = 0; i < N; i++) assert.ok(!FOAM.has(rgb(out, i)), 'foam on land');
        // the reusable output buffer is honoured
        const buf = new Uint8ClampedArray(4096);
        assert.equal(composeTile('sand', 1, [{ kind: 'grass_summer', mask: 0b1 }], 0, buf), buf);
        assert.deepEqual(buf, out);
    });

    test('terrain: edgeMask bands are crisp, 6..9 px deep, and meet neighbours at a fixed depth', () => {
        for (let s = 0; s < 4; s++) {
            const m = edgeMask(1, s);
            assert.ok(m instanceof Uint8Array);
            assert.equal(m.length, N);
            for (let i = 0; i < N; i++) assert.ok(m[i] === 0 || m[i] === 255, 'mask not crisp');
            for (let x = 0; x < 32; x++) {
                assert.equal(m[x], 255, `row 0 col ${x}`);
                assert.equal(m[31 * 32 + x], 0, `row 31 col ${x}`);
                let d = 0;
                while (d < 32 && m[d * 32 + x]) d++;
                assert.ok(d >= 6 && d <= 9, `seed ${s} column ${x} depth ${d}`);
                for (let y = d; y < 32; y++) assert.equal(m[y * 32 + x], 0, 'band has holes');
            }
            // seam rule: band ends and corner blobs cross a tile edge at the same depth for every seed
            const depthAt = (mask, x) => { let d = 0; const mm = edgeMask(mask, s); while (d < 32 && mm[d * 32 + x]) d++; return d; };
            assert.equal(depthAt(1, 0), depthAt(1, 31));
            assert.equal(depthAt(1, 31), depthAt(0b10, 31), 'NE blob meets the N band of the east neighbour');
            assert.equal(depthAt(1, 0), depthAt(1 << 7, 0), 'NW blob meets the N band of the west neighbour');
        }
        const ne = edgeMask(0b10, 0);
        assert.equal(ne[31], 255, 'NE corner covered');
        assert.equal(ne[31 * 32], 0, 'SW corner clear');
        assert.equal(edgeMask(1, 2), edgeMask(1, 6), 'memoised by seed & 3');
    });

    test('terrain: cliffFace is an opaque 32 x h stratified rock face', () => {
        for (const k of ['mountain0', 'mountain2', 'snow']) {
            for (const h of [8, 9, 10]) {
                const c = cliffFace(k, h);
                assert.equal(c.length, 32 * h * 4);
                for (let i = 3; i < c.length; i += 4) assert.equal(c[i], 255);
                assert.ok(colourSet(c).size >= 4, `${k} cliff too flat`);
            }
        }
        assert.equal(RELIEF.cliffFace, cliffFace);
    });

    test('terrain: every decoSprite compiles at scale 0.5, outlined, inside its tile box', () => {
        const names = ['res_gold', 'res_iron', 'res_crystal', 'res_berry', 'res_herb', 'res_wheat', 'res_fish', 'res_pearl', 'res_kelp',
            'flower_0', 'flower_1', 'flower_2', 'flower_3', 'flower_4', 'stone', 'toadstool', 'fern', 'snowdrift', 'leaves',
            'seashell', 'starfish', 'stilts'];
        assert.deepEqual([...DECO_NAMES].sort(), [...names].sort());
        for (const n of names) {
            const s = decoSprite(n);
            assert.equal(s.scale, 0.5, n);
            assert.ok(s.w > 0 && s.h > 0, `${n} empty`);
            let opaque = 0;
            let ink = false;
            for (let i = 0; i < s.w * s.h; i++) {
                if (s.data[i * 4 + 3] > 0) opaque++;
                if (s.data[i * 4 + 3] === 255 && rgb(s.data, i) === 0x2b1d14) ink = true;
            }
            assert.ok(opaque >= 12, `${n} has ${opaque} px`);
            assert.ok(ink, `${n} lacks the ink outline`);
            // anchor = tile top-left; content within [0, 32)^2
            assert.ok(-s.ax >= 0 && -s.ax + s.w <= 32, `${n} x out of tile (${-s.ax}+${s.w})`);
            assert.ok(-s.ay >= 0 && -s.ay + s.h <= 32, `${n} y out of tile (${-s.ay}+${s.h})`);
            assert.equal(decoSprite(n), s, 'memoised');
        }
        assert.throws(() => decoSprite('nope'));
    });
}
