// Phase 6 (building sprites + roads) unit tests: the procedural generator covers every building type
// x race x era x state, sprites match their footprints and class heights, kingdom colour / night
// windows are palette swaps, construction stages and ruins derive from the footprint, auto-joining,
// per-building sprite caching and road tile shapes. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { BUILDING_DEFS, BUILDING_FOOTPRINT_CLASS, Building, occupyFootprint } from '../js/building.js';
import { World } from '../js/world.js';
import { SpriteAtlas } from '../js/art/spriteAtlas.js';
import { parseColor } from '../js/art/spriteCompiler.js';
import { R, SLOT, TAG, buildingPalette } from '../js/art/buildingPainter.js';
import {
    BUILDING_ART, BUILDING_STATES, ART_RACES, ART_ERAS, CLASS_HEIGHT, EMBLEMS, TILE_PX,
    buildingIndexed, compileBuildingSprite, designHeight, heightRange, constructionStage, artClassOf,
} from '../js/art/sprites/buildings.js';
import { BuildingSprites, buildingState, joinMask } from '../js/render/buildingSprites.js';
import { roadTilePixels, roadStyle, ROAD_PX } from '../js/render/roads.js';

const TYPES = Object.keys(BUILDING_DEFS);
const KING = new Set(R.king);
const fakeAtlas = () => new SpriteAtlas({ pageSize: 1024, maxPages: 4, createCanvas: () => ({ getContext: () => ({ putPixels() {} }) }) });

export default function register(test) {
    test('P6 every building type has a recipe, a class height range and an authored emblem', () => {
        assert.equal(TYPES.length, 90);
        for (const t of TYPES) {
            assert.ok(BUILDING_ART[t], `no art recipe for ${t}`);
            assert.ok(CLASS_HEIGHT[BUILDING_FOOTPRINT_CLASS[t]], `${t} has no class height`);
            assert.ok(EMBLEMS[BUILDING_ART[t].params.emblem], `${t} emblem`);
        }
        for (const rows of Object.values(EMBLEMS)) assert.ok(rows.length === 7 && rows.every((r) => r.length === 7));
    });

    test('P6 every type x race x era x state compiles; width = footprint, height in the class range, anchored at the footprint', () => {
        for (const t of TYPES) {
            const fp = BUILDING_DEFS[t].footprint;
            const [lo, hi] = heightRange(t);
            for (const race of ART_RACES) {
                for (const era of ART_ERAS) {
                    const H = designHeight(t, race, era);
                    assert.ok(H >= Math.round(lo * TILE_PX) && H <= Math.round(hi * TILE_PX), `${t} ${race} ${era} height ${H}`);
                    for (const state of BUILDING_STATES) {
                        const ix = buildingIndexed(t, { race, era, state });
                        assert.equal(ix.W, fp.w * TILE_PX, `${t} width`);
                        assert.equal(ix.H, Math.max(fp.h * TILE_PX, H), `${t} sprite height`);
                        assert.equal(ix.ay, ix.H - fp.h * TILE_PX, `${t} anchor`);
                        assert.ok(ix.idx.some((s) => s !== 0), `${t} ${race} ${era} ${state} is empty`);
                        if (state === 'complete' && H > fp.h * TILE_PX) {
                            // A building taller than its footprint actually reaches its height
                            let top = ix.H;
                            for (let y = 0; y < ix.H && top === ix.H; y++) for (let x = 0; x < ix.W; x++) if (ix.idx[y * ix.W + x]) { top = y; break; }
                            assert.ok(top <= 6, `${t} ${race} ${era} reaches ${ix.H - top}px of ${H}px`);
                        }
                    }
                }
            }
        }
    });

    test('P6 kingdom colour is present in every complete sprite and swaps by palette', () => {
        for (const t of TYPES) for (const race of ART_RACES) for (const era of ART_ERAS) {
            const ix = buildingIndexed(t, { race, era });
            assert.ok(ix.idx.some((s) => KING.has(s)), `${t} ${race} ${era} has no kingdom colour`);
        }
        const a = compileBuildingSprite('town_hall', { race: 'human', color: '#3a86ff' });
        const b = compileBuildingSprite('town_hall', { race: 'human', color: '#e63946' });
        const has = (s, hex) => { const c = parseColor(hex); for (let i = 0; i < s.data.length; i += 4) if (s.data[i] === c[0] && s.data[i + 1] === c[1] && s.data[i + 2] === c[2]) return true; return false; };
        assert.ok(has(a, '#3a86ff') && !has(a, '#e63946'));
        assert.ok(has(b, '#e63946') && !has(b, '#3a86ff'));
        assert.equal(a.w, b.w);
    });

    test('P6 night only swaps the window slot; modern teal is an accent, never the whole building', () => {
        const ix = buildingIndexed('house', { race: 'human', era: 'classical' });
        const day = compileBuildingSprite('house', { race: 'human', era: 'classical' });
        const night = compileBuildingSprite('house', { race: 'human', era: 'classical', night: true });
        let diff = 0;
        for (let i = 0; i < ix.idx.length; i++) {
            const same = day.data[i * 4] === night.data[i * 4] && day.data[i * 4 + 1] === night.data[i * 4 + 1] && day.data[i * 4 + 2] === night.data[i * 4 + 2];
            if (!same) { diff++; assert.equal(ix.idx[i], SLOT.win, 'only windows change at night'); }
        }
        assert.ok(diff > 0, 'house has windows');
        const pal = buildingPalette('human', 'classical', null, true);
        assert.deepEqual([...pal.slice(SLOT.win * 4, SLOT.win * 4 + 3)], parseColor('#ffe066').slice(0, 3));
        const TEAL = new Set(R.teal);
        for (const t of ['house', 'market', 'library', 'workshop', 'wonder']) {
            const m = buildingIndexed(t, { race: 'elf', era: 'modern' });
            const solid = m.idx.filter((s) => s > 3).length;
            const teal = m.idx.filter((s) => TEAL.has(s)).length;
            assert.ok(teal / solid < 0.06, `${t}: teal ${teal}/${solid}`);
        }
    });

    test('P6 construction stages grow with progress, ruins keep the footprint, legacy 1x1 draws one tile', () => {
        assert.equal(constructionStage(0, 30), 0);
        assert.equal(constructionStage(12, 30), 1);
        assert.equal(constructionStage(25, 30), 2);
        assert.equal(constructionStage(30, 30), 2);
        const count = (ix) => ix.idx.reduce((n, s) => n + (s > 3 ? 1 : 0), 0);
        const topOf = (ix) => { for (let y = 0; y < ix.H; y++) for (let x = 0; x < ix.W; x++) if (ix.idx[y * ix.W + x] > 3 && ix.tags[y * ix.W + x] !== TAG.ground) return y; return ix.H; };
        for (const t of ['house', 'smithy', 'temple', 'cathedral']) {
            const s0 = buildingIndexed(t, { state: 'build0' }), s1 = buildingIndexed(t, { state: 'build1' });
            const s2 = buildingIndexed(t, { state: 'build2' }), done = buildingIndexed(t, { state: 'complete' });
            const ruin = buildingIndexed(t, { state: 'ruin' });
            assert.ok(topOf(s0) > topOf(s1) && topOf(s1) >= topOf(s2), `${t} stages rise`);
            assert.ok(count(done) > count(s0), `${t} complete > foundation`);
            assert.ok(ruin.idx.some((s) => s >= R.char[0] && s <= R.char[2]), `${t} ruin is charred`);
            assert.equal(ruin.W, done.W);
            assert.ok(topOf(ruin) > topOf(done), `${t} ruin is lower`);
            assert.ok(!ruin.idx.some((s, i) => s && ruin.tags[i] === TAG.roof), 'ruin has no roof');
        }
        const leg = buildingIndexed('cathedral', { legacy: true });
        assert.equal(leg.W, TILE_PX);
        assert.equal(artClassOf('cathedral', true), 'legacy');
        assert.equal(artClassOf('watchtower', true), 'tower');
        const lh = designHeight('cathedral', 'human', 'classical', true);
        assert.ok(lh >= CLASS_HEIGHT.legacy[0] * TILE_PX && lh <= CLASS_HEIGHT.legacy[1] * TILE_PX);
    });

    test('P6 era bands change materials and height; races change architecture', () => {
        const sig = (ix) => ix.idx.join(',');
        const tr = buildingIndexed('house', { race: 'human', era: 'tribal' });
        const cl = buildingIndexed('house', { race: 'human', era: 'classical' });
        const mo = buildingIndexed('house', { race: 'human', era: 'modern' });
        assert.ok(designHeight('house', 'human', 'tribal') < designHeight('house', 'human', 'modern'));
        assert.notEqual(sig(tr), sig(cl));
        assert.notEqual(sig(cl), sig(mo));
        const races = ART_RACES.map((r) => sig(buildingIndexed('barracks', { race: r })));
        assert.equal(new Set(races).size, 4);
        // Neighbouring types in the same class are distinct images
        for (const cls of ['small', 'workshopWide', 'public', 'tower', 'great4']) {
            const ts = TYPES.filter((t) => BUILDING_FOOTPRINT_CLASS[t] === cls);
            const sigs = new Set(ts.map((t) => sig(buildingIndexed(t, { race: 'dwarf' }))));
            assert.equal(sigs.size, ts.length, `${cls} types are distinguishable`);
        }
    });

    test('P6 runtime selection: state, join mask, per-building caching, frames and LOD', () => {
        const w = new World(20, 20, 16);
        w.generate('continents', 3);
        for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) { const t = w.tiles[y][x]; t.type = 'grass'; t.buildingId = null; }
        const walls = [new Building('wall', 5, 5, 1), new Building('wall', 6, 5, 1), new Building('wall', 6, 6, 1)];
        w.buildingIndex = new Map();
        for (const b of walls) occupyFootprint(w, b);
        assert.equal(joinMask(w, walls[0]) & 15, 1, 'east neighbour');
        assert.equal(joinMask(w, walls[1]) & 15, 2 | 8, 'west + south');
        assert.equal(joinMask(w, new Building('house', 1, 1, 1)), 0);
        const b = new Building('smithy', 10, 10, 1, false);
        assert.equal(buildingState(b), 'build0');
        b.addWork(b.buildWork * 0.5);
        assert.equal(buildingState(b), 'build1');
        b.addWork(b.buildWork);
        assert.equal(buildingState(b), 'complete');
        b.takeDamage(1e9);
        assert.equal(buildingState(b), 'ruin');
        b.resetForRebuild();
        b.addWork(b.buildWork);
        const atlas = fakeAtlas();
        const bs = new BuildingSprites(atlas);
        const v = { race: 'dwarf', techLevel: 4, color: '#3a86ff' };
        bs.beginFrame(0, false, false);
        const e1 = bs.entry(b, v, w);
        const builds = atlas.builds;
        assert.equal(bs.entry(b, v, w), e1, 'cached per building');
        assert.equal(atlas.builds, builds, 'no rebuild');
        assert.equal(e1.w, 96);
        assert.equal(e1.scale, 0.5);
        bs.beginFrame(0.5, false, false);
        const e2 = bs.entry(b, v, w);
        assert.notEqual(e2, e1, 'animation frame 2');
        v.color = '#e63946';
        assert.notEqual(bs.entry(b, v, w), e2, 'kingdom colour change rebuilds');
        bs.beginFrame(0, true, true);
        const lod = bs.entry(b, v, w);
        assert.equal(lod.w, 48, 'LOD halves the sprite');
        assert.equal(lod.scale, 1);
        b.legacy1x1 = true;
        bs.beginFrame(0, false, false);
        assert.equal(bs.entry(b, v, w).w, 32, 'legacy 1x1');
    });

    test('P6 roads: auto-connecting tile shapes and era surfaces', () => {
        const a = (px, x, y) => px[(y * ROAD_PX + x) * 4 + 3];
        const dot = roadTilePixels('cobble', 'human', 0);
        assert.equal(a(dot, 8, 8), 255);
        assert.ok(a(dot, 0, 8) < 255 && a(dot, 8, 0) < 255, 'isolated tile: no arms');
        const ew = roadTilePixels('cobble', 'human', 2 | 8);
        assert.equal(a(ew, 0, 8), 255); assert.equal(a(ew, 15, 8), 255);
        assert.ok(a(ew, 8, 0) < 255, 'no north arm');
        const cross = roadTilePixels('flag', 'dwarf', 15);
        for (const [x, y] of [[8, 0], [15, 8], [8, 15], [0, 8]]) assert.equal(a(cross, x, y), 255);
        assert.equal(roadStyle('tribal'), 'dirt');
        assert.equal(roadStyle('classical'), 'cobble');
        assert.equal(roadStyle('modern'), 'flag');
        assert.equal(roadStyle(2), 'cobble');
        assert.notDeepEqual(roadTilePixels('dirt', 'orc', 5), roadTilePixels('cobble', 'orc', 5));
        assert.notDeepEqual(roadTilePixels('cobble', 'elf', 5), roadTilePixels('cobble', 'dwarf', 5));
    });
}
