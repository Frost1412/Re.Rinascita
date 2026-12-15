// Phase 4 (creatures + vessels) unit tests: pure sprite recipes, size classes, frame & facing selection,
// vessel kind mapping, atlas caching and the corpse lifecycle. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { RACES } from '../js/race.js';
import { Vessel } from '../js/vessel.js';
import { SpriteAtlas } from '../js/art/spriteAtlas.js';
import { PixelGrid } from '../js/art/pixelKit.js';
import { SPECIES, SIZE_CLASSES, ANIM_FRAMES, ANIMS, VIEWS, CREATURE_IDS, creatureDef, compileCreature, frameCount, sizeClassOf } from '../js/art/sprites/creatures.js';
import { VESSEL_KIND_CLASS, VESSEL_CLASSES, vesselClassOf, vesselDef, compileVessel } from '../js/art/sprites/vessels.js';
import { CreatureSprites, pickCreatureView, creatureAnim, animFrame, deathFrame, DEATH_DURATION } from '../js/render/creatureSprites.js';

const fakeAtlas = () => new SpriteAtlas({ pageSize: 512, maxPages: 4, createCanvas: () => ({ getContext: () => ({ putPixels() {} }) }) });

export default function register(test) {
    test('P4 every creature race in js/race.js maps to a size class and the spec species are in their class', () => {
        const creatures = Object.values(RACES).filter((r) => !r.isCivilized).map((r) => r.id);
        assert.ok(creatures.length >= 29);
        for (const id of creatures) {
            assert.ok(SPECIES[id], `no sprite recipe for ${id}`);
            assert.ok(SIZE_CLASSES[sizeClassOf(id)], `${id} has no size class`);
        }
        for (const id of CREATURE_IDS) assert.ok(RACES[id] && !RACES[id].isCivilized, `${id} is not a creature race`);
        const spec = {
            small: ['chicken', 'rabbit', 'crab', 'fox', 'penguin', 'scorpion', 'slime'],
            medium: ['sheep', 'wolf', 'deer', 'boar', 'turtle', 'skeleton', 'zombie'],
            large: ['bear', 'demon', 'unicorn', 'ent'],
            giant: ['dragon', 'golem', 'crabzilla'],
        };
        for (const [cls, ids] of Object.entries(spec)) for (const id of ids) assert.equal(sizeClassOf(id), cls, id);
        assert.equal(sizeClassOf('human'), null);
    });

    test('P4 drawn creature size (largest extent, 32px per tile) lies in its size class range', () => {
        for (const id of CREATURE_IDS) {
            let m = 0;
            for (const v of VIEWS) {
                const p = compileCreature(id, v, 'idle', 0);
                m = Math.max(m, p.w, p.h);
            }
            const tiles = m / 32;
            const c = SIZE_CLASSES[SPECIES[id].cls];
            assert.ok(tiles >= c.min && tiles <= c.max, `${id}: ${tiles.toFixed(2)} tiles outside ${c.min}-${c.max}`);
            assert.ok(SPECIES[id].tiles >= c.min && SPECIES[id].tiles <= c.max, `${id} nominal size`);
        }
    });

    test('P4 every species compiles every view x animation x frame (non-empty, feet anchor, 32px art at 0.5)', () => {
        for (const id of CREATURE_IDS) {
            for (const anim of ANIMS) {
                const n = frameCount(id, anim);
                assert.equal(n, ANIM_FRAMES[SPECIES[id].cls][anim]);
                for (const v of VIEWS) {
                    for (let f = 0; f < n; f++) {
                        const def = creatureDef(id, v, anim, f);
                        assert.equal(def.scale, 0.5);
                        const px = compileCreature(id, v, anim, f);
                        assert.ok(px.w > 0 && px.h > 0, `${id} ${v} ${anim} ${f} empty`);
                        assert.ok(px.ay >= px.h - 8 && px.ay <= px.h + 1, `${id} ${v} ${anim} ${f}: anchor not at the feet (${px.ay}/${px.h})`);
                    }
                }
            }
            // move frames differ (animation actually moves) and small creatures have exactly 2
            const a = compileCreature(id, 'e', 'move', 0).data.join();
            const b = compileCreature(id, 'e', 'move', 1).data.join();
            assert.notEqual(a, b, `${id} move frames identical`);
        }
        assert.equal(ANIM_FRAMES.small.move, 2);
        assert.ok(ANIM_FRAMES.giant.idle >= 4);
        // the ink outline is brown, never pure black
        const px = compileCreature('wolf', 'e', 'idle', 0);
        let ink = 0, black = 0;
        for (let i = 0; i < px.data.length; i += 4) {
            if (px.data[i + 3] !== 255) continue;
            if (px.data[i] === 0x2b && px.data[i + 1] === 0x1d && px.data[i + 2] === 0x14) ink++;
            if (!px.data[i] && !px.data[i + 1] && !px.data[i + 2]) black++;
        }
        assert.ok(ink > 20);
        assert.equal(black, 0);
        // west = mirrored east
        const e = compileCreature('fox', 'e', 'idle', 0);
        const w = compileCreature('fox', 'e', 'idle', 0, true);
        assert.equal(w.ax, e.w - e.ax);
    });

    test('P4 pixel kit: shading follows the top-left light, outline wraps the silhouette, scale k', () => {
        const g = new PixelGrid(64);
        g.mat('m', ['#ffffff', '#808080', '#000000']);
        g.ellipse(0, -8, 6, 6, 'm');
        const ch = (x, y) => String.fromCharCode(g.get(x, y));
        const [L, , D] = g.mats.get('m').chars;
        assert.equal(ch(-3, -12), L, 'upper-left is lit');
        assert.equal(ch(3, -4), D, 'lower-right is in shade');
        g.outline();
        assert.equal(ch(0, -15), 'o');
        assert.equal(ch(-7, -8), 'o');
        const h = new PixelGrid(64);
        h.mat('m', '#fff');
        h.k = 2;
        h.rect(0, -2, 2, 2, 'm');
        const b = h.bounds();
        assert.deepEqual([b.x1 - b.x0 + 1, b.y1 - b.y0 + 1], [4, 4]);
    });

    test('P4 frame & facing selection (movement vector, hysteresis, attack, death fade)', () => {
        assert.equal(pickCreatureView(0, 1), 's');
        assert.equal(pickCreatureView(0, -1), 'n');
        assert.equal(pickCreatureView(1, 0.2), 'e');
        assert.equal(pickCreatureView(-1, 0.5), 'w');
        assert.equal(pickCreatureView(1, 1.2), 'e', 'diagonals stay sideways');
        assert.equal(pickCreatureView(0, 0, 'n', 1), 'n', 'standing keeps the view');
        assert.equal(pickCreatureView(0, 0, 'e', -1), 'w', 'standing side view follows sim facing');
        assert.equal(pickCreatureView(0, 0, undefined, 1), 's');
        assert.equal(creatureAnim(true, false), 'move');
        assert.equal(creatureAnim(false, false), 'idle');
        assert.equal(creatureAnim(true, true), 'attack');
        for (const id of CREATURE_IDS) {
            for (const anim of ['idle', 'move', 'attack']) {
                const seen = new Set();
                for (let t = 0; t < 4; t += 0.01) {
                    const f = animFrame(id, anim, t, 7);
                    assert.ok(f >= 0 && f < frameCount(id, anim));
                    seen.add(f);
                }
                assert.equal(seen.size, frameCount(id, anim), `${id} ${anim} cycles every frame`);
            }
        }
        assert.notEqual(animFrame('wolf', 'move', 1, 1), animFrame('wolf', 'move', 1, 2), 'individuals out of phase');
        assert.deepEqual(deathFrame(0.05), { frame: 0, alpha: 1 });
        assert.equal(deathFrame(0.3).frame, 1);
        const late = deathFrame(DEATH_DURATION - 0.05);
        assert.equal(late.frame, 2);
        assert.ok(late.alpha > 0 && late.alpha < 0.2);
        assert.equal(deathFrame(DEATH_DURATION), null);
        assert.equal(animFrame('human', 'move', 1), 0);
    });

    test('P4 vessel kinds map to the 5 hull classes with the spec lengths, kingdom flag & deck crew', () => {
        const kinds = ['fishing', 'trader', 'expedition', 'ferry', 'warship'];
        const classes = kinds.map((k) => vesselClassOf(k));
        assert.deepEqual(classes, ['fishing', 'merchant', 'explorer', 'transport', 'warship']);
        assert.equal(new Set(Object.values(VESSEL_KIND_CLASS)).size, 5);
        assert.equal(vesselClassOf('mystery', true), 'merchant');
        assert.equal(vesselClassOf('mystery', false), 'fishing');
        for (const k of kinds) {
            const v = new Vessel('human', k, 1, 5, 5);
            assert.ok(VESSEL_CLASSES[vesselClassOf(v.kind, v.isLarge)]);
        }
        for (const [cls, spec] of Object.entries(VESSEL_CLASSES)) {
            const px = compileVessel(cls, 'orc', '#123456', spec.crew, 0, 1);
            // hull length without bowsprit / rigging: count the waterline row width
            const tiles = px.w / 32;
            assert.ok(tiles >= spec.tiles * 0.9 && tiles <= spec.tiles * 1.4, `${cls} ${tiles.toFixed(2)} tiles vs ${spec.tiles}`);
            const flipped = compileVessel(cls, 'orc', '#123456', spec.crew, 0, -1);
            assert.equal(flipped.ax, px.w - px.ax);
        }
        const hasColour = (px, [r, g, b]) => {
            for (let i = 0; i < px.data.length; i += 4) if (px.data[i] === r && px.data[i + 1] === g && px.data[i + 2] === b && px.data[i + 3] === 255) return true;
            return false;
        };
        assert.ok(hasColour(compileVessel('warship', 'human', '#123456', 0, 0), [0x12, 0x34, 0x56]), 'warship flies the kingdom colour');
        const empty = vesselDef('merchant', 'human', '#123456', 0, 0).layers[0].rows.join('');
        const crewed = vesselDef('merchant', 'human', '#123456', 4, 0).layers[0].rows.join('');
        assert.notEqual(empty, crewed, 'deck crew drawn');
    });

    test('P4 CreatureSprites caches atlas entries, draws by state and turns dead creatures into fading corpses', () => {
        const atlas = fakeAtlas();
        const cs = new CreatureSprites(atlas);
        const calls = [];
        const ctx = { drawImage: (...a) => calls.push(a) };
        const wolf = { id: 3, race: 'wolf', x: 5, y: 5, visualX: 5, visualY: 5, facing: -1, path: [{ x: 5, y: 8 }], dead: false, hitFlashTimer: 0 };
        assert.equal(cs.draw(ctx, wolf, 80, 80, 1, false, false), true);
        assert.equal(wolf._cView, 's', 'moving down faces the viewer');
        const builds = atlas.builds;
        cs.draw(ctx, wolf, 80, 80, 1, false, false);
        assert.equal(atlas.builds, builds, 'cached');
        wolf.path = [];
        cs.draw(ctx, wolf, 80, 80, 1, false, true);
        assert.equal(wolf._cView, 'w', 'fighting faces the target side');
        assert.equal(cs.draw(ctx, { id: 9, race: 'human', x: 0, y: 0 }, 0, 0, 0, false, false), false);
        assert.equal(calls.length, 3);
        // corpse lifecycle
        const pass = { items: [], addSprite(e, x, y, sy, a) { this.items.push({ e, x, y, a }); } };
        cs.collectCorpses(pass, 2, 16, false, null);
        assert.equal(pass.items.length, 0);
        cs.draw(ctx, wolf, 80, 80, 2, false, false);
        wolf.dead = true;
        cs.collectCorpses(pass, 2.1, 16, false, null);
        assert.equal(pass.items.length, 1);
        assert.equal(pass.items[0].x, 80);
        cs.collectCorpses(pass, 2.1 + DEATH_DURATION * 0.8, 16, false, null);
        assert.ok(pass.items[1].a < 1, 'fading');
        cs.collectCorpses(pass, 2.1 + DEATH_DURATION + 0.1, 16, false, null);
        assert.equal(pass.items.length, 2, 'corpse gone');
        assert.equal(cs.corpses.length, 0);
        const box = cs.box('dragon');
        assert.ok(box.pad > 20 && box.top > 30);
        // vessel entries: cached per class / colour / crew / frame / facing
        const ship = new Vessel('elf', 'warship', 1, 3, 3);
        ship.passengers.push(1, 2);
        const v1 = cs.vesselEntry(ship, '#ff0000', 0, false);
        assert.ok(v1 && v1.w > 90);
        const n = atlas.builds;
        cs.vesselEntry(ship, '#ff0000', 0, false);
        assert.equal(atlas.builds, n);
        assert.ok(cs.vesselEntry(ship, '#ff0000', 0, true).w < v1.w, 'LOD is half size');
    });
}
