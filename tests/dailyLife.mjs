// Daily life of citizens and the look of it: the day clock, even visual motion, straight routes,
// chats, evenings by the fire, tag, crowd reactions, sleeping indoors; plus the simulation defects
// fixed with them (scouts, births, split couples, job claims, harbour trade, phoenix, decree).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity, EntityState } from '../js/entity.js';
import { Village } from '../js/village.js';
import { Building, BuildingType, occupyFootprint, distToBuilding } from '../js/building.js';
import { setSimRandomOverride } from '../js/simContext.js';
import { DAY_CYCLE_TICKS, NOON_TICK, MIDNIGHT_TICK, nightFactorAt, darknessAt, isMorningSide, dawnAt } from '../js/dayClock.js';
import { updateVisual, isWalking } from '../js/render/motion.js';
import { findPath, straightenPath, isLineWalkable, isTileWalkable } from '../js/pathfinding.js';
import { affinityOf } from '../js/mind.js';
import { isEvening, chatTopic } from '../js/social.js';
import { selectPose } from '../js/render/characterSprites.js';
import { ANIM_FRAMES, EMOTES, PERSON_RACES, composePerson, compileStatusIcon } from '../js/art/sprites/people.js';
import { DUSK_TICK, PROWL_WAVES, PROWL_WAVE_TICKS, updateBeastPressure } from '../js/beastPressure.js';
import { bedNoise, bedTargets } from '../js/audioAmbience.js';

function flatWorld(size = 50) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = TileType.GRASS;
            t.resource = null;
            t.zoneOwner = null;
        }
    }
    w.tickCount = NOON_TICK;
    return { w, ai: new AISystem(w, null) };
}

function addVillage(ai, w, race = 'human', x = 25, y = 25, era = 1) {
    const v = new Village(race, x, y, w);
    v.techLevel = era;
    v.resources.food = 300;
    v.resources.wood = 300;
    v.resources.stone = 300;
    ai.villages.push(v);
    ai.villageMap.set(v.id, v);
    return v;
}

function addBuilding(w, v, type, x, y) {
    const b = new Building(type, x, y, v.id, true);
    v.buildings.push(b);
    occupyFootprint(w, b);
    return b;
}

function person(ai, v, x, y, over = {}) {
    const e = new Entity(v.race, x, y, v.id);
    Object.assign(e, { age: e.maxAge * 0.3, role: 'worker', profession: 'builder', personality: null, traits: [], hunger: 0, fatigue: 0 }, over);
    ai._registerEntity(e);
    v.population = (v.population || 0) + 1;
    return e;
}

function run(ai, list, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each && each(t) === false) return;
        ai._rebuildSpatialHash();
        for (const e of list) if (e.isAlive()) e.update(0.25, ai);
    }
}

let current = null;
function withRandom(value, fn) {
    const outer = current;
    current = typeof value === 'function' ? value : () => value;
    setSimRandomOverride(current);
    try {
        return fn();
    } finally {
        setSimRandomOverride(outer);
        current = outer;
    }
}

/** Seeded dice (mulberry32), so that no run of the suite depends on luck. */
function dice(seed) {
    let a = seed;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export default function register(register0) {
    const seed = Number(globalThis.process?.env?.DAILY_LIFE_SEED ?? 20261226);
    const test = (name, fn) => register0(name, () => withRandom(dice(seed), fn));
    test('Day clock: one smooth cycle for the light, bedtime and dawn', () => {
        assert.ok(nightFactorAt(NOON_TICK) < 1e-9 && nightFactorAt(MIDNIGHT_TICK) > 1 - 1e-9);
        assert.equal(darknessAt(NOON_TICK), 0);
        assert.equal(darknessAt(MIDNIGHT_TICK), 1);
        let dark = 0;
        for (let t = 0; t < DAY_CYCLE_TICKS; t++) {
            assert.ok(Math.abs(nightFactorAt(t + 1) - nightFactorAt(t)) < 0.002, 'no jump');
            if (darknessAt(t) > 0.2) dark++;
        }
        assert.ok(dark / DAY_CYCLE_TICKS > 0.25 && dark / DAY_CYCLE_TICKS < 0.45, 'about a third of the day is night');
        assert.equal(isMorningSide(MIDNIGHT_TICK - 5), false);
        assert.equal(isMorningSide(MIDNIGHT_TICK + 5), true);
        assert.equal(dawnAt(MIDNIGHT_TICK), 0);
        const { w } = flatWorld(8);
        w.tickCount = MIDNIGHT_TICK;
        assert.equal(w.getNightFactor(), nightFactorAt(MIDNIGHT_TICK), 'the world reads the same clock');
        // evening is the falling light only
        const at = (t) => ((w.tickCount = t), isEvening(w));
        assert.equal(at(NOON_TICK), false);
        assert.equal(at(Math.round(DAY_CYCLE_TICKS * 0.58)), true);
        assert.equal(at(MIDNIGHT_TICK), false);
        assert.equal(at(Math.round(DAY_CYCLE_TICKS * 0.92)), false, 'mornings do not count');
    });

    test('Day clock: wolf packs come at night, in waves, and leave the day in peace', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, w, 'human', 30, 30);
        v.population = 20;
        const nights = [];
        for (let t = 1; t <= DAY_CYCLE_TICKS; t++) {
            w.tickCount = t;
            const before = ai.entities.length;
            updateBeastPressure(ai);
            if (ai.entities.length > before) nights.push(t);
        }
        assert.equal(nights.length, PROWL_WAVES);
        assert.deepEqual(nights, Array.from({ length: PROWL_WAVES }, (_, i) => DUSK_TICK + i * PROWL_WAVE_TICKS));
        for (const t of nights) assert.ok(nightFactorAt(t) > 0.5, 'after dusk');
        assert.equal(ai.entities.filter((e) => e.prowlVillageId != null).length, 0, 'all gone by the end of the day');
    });

    test('Motion: a walker updated every fifth tick is drawn at an even speed, stops when it stops, snaps when moved', () => {
        const e = { id: 3, x: 10, y: 10, visualX: 10, visualY: 10 };
        const speeds = [];
        let px = 10;
        for (let f = 0; f <= 60 * 4; f++) {
            const now = (f / 60) * 20; // 60 fps, 20 ticks a second
            const tick = Math.floor(now);
            if (tick % 5 === e.id % 5 && e.tick !== tick && now < 60) {
                e.tick = tick;
                e.x += 0.35;
            }
            updateVisual(e, now);
            if (f > 40 && now < 60) {
                speeds.push(e.visualX - px);
                assert.ok(isWalking(e), `walking at frame ${f}`);
            }
            px = e.visualX;
        }
        const mean = speeds.reduce((a, b) => a + b, 0) / speeds.length;
        const worst = Math.max(...speeds.map((s) => Math.abs(s - mean))) / mean;
        assert.ok(worst < 0.05, `speed varies by ${(worst * 100).toFixed(1)} %`);
        assert.equal(isWalking(e), false, 'legs stop with the body');
        assert.ok(Math.abs(e.visualX - e.x) < 1e-9, 'and it stands where the simulation has it');
        const walked = e._mvDist;
        e.x += 12;
        updateVisual(e, 90);
        assert.equal(e.visualX, e.x, 'a teleport is not a slide');
        assert.ok(e._mvDist - walked < 1e-9);
    });

    test('Routes: walked straight over open ground, never through a building corner', () => {
        const { w, ai } = flatWorld(40);
        const v = addVillage(ai, w, 'human', 20, 20);
        const open = findPath(w, 5.5, 5.5, 13.5, 9.5);
        const straight = straightenPath(w, 5.5, 5.5, open);
        assert.ok(straight.length < open.length && straight.length <= 2, `${open.length} waypoints became ${straight.length}`);
        const b = addBuilding(w, v, BuildingType.HOUSE, 18, 18);
        const fp = [];
        for (let y = 15; y < 24; y++) for (let x = 15; x < 24; x++) if (w.getTile(x, y).buildingId === b.id && !isTileWalkable(w, x, y)) fp.push([x, y]);
        assert.ok(fp.length > 0, 'the house blocks tiles');
        // from every free tile round the house to every other: each leg can really be walked
        const free = [];
        for (let y = 16; y < 23; y++) for (let x = 16; x < 23; x++) if (isTileWalkable(w, x, y)) free.push([x + 0.5, y + 0.5]);
        for (const [sx, sy] of free) {
            for (const [gx, gy] of free) {
                const raw = findPath(w, sx, sy, gx, gy);
                if (!raw?.length) continue;
                let ax = sx;
                let ay = sy;
                for (const p of straightenPath(w, sx, sy, raw)) {
                    assert.ok(isLineWalkable(w, ax, ay, p.x, p.y), `${ax},${ay} → ${p.x},${p.y} cuts through the house`);
                    ax = p.x;
                    ay = p.y;
                }
            }
        }
    });

    test('Chat: two idle friends walk up, face each other, take turns and part closer than before', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w);
        const a = person(ai, v, 24.5, 28.5);
        const b = person(ai, v, 27.5, 28.5);
        ai._rebuildSpatialHash();
        withRandom(0.4, () => {
            assert.equal(a._startChat(ai, v), true);
            assert.equal(a.memory.act.scene, b.memory.act.scene, 'one conversation');
            const poses = new Set();
            let faced = false;
            run(ai, [a, b], 14, () => {
                if (a.memory.act?.kind === 'chat') poses.add(`${a.memory.act.pose}/${b.memory.act?.pose}`);
                if (a.memory.act?.pose === 'talk') faced = Math.abs(a.memory.act.lookX - b.x) < 0.01 && Math.hypot(a.x - b.x, a.y - b.y) < 2;
                return a.memory.act !== null || b.memory.act !== null;
            });
            assert.ok(poses.has('talk/listen') && poses.has('listen/talk'), `they take turns: ${[...poses]}`);
            assert.ok(faced, 'close together, looking at each other');
        });
        assert.ok(affinityOf(a, b.id) > 0 && affinityOf(b, a.id) > 0, 'the bond grew');
        assert.ok(a.memory.socialRest > 0, 'and they do not start again at once');
    });

    test('Chat: danger, a full day of work elsewhere or a stranger of another realm is no occasion', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w);
        const o = addVillage(ai, w, 'elf', 40, 40);
        const a = person(ai, v, 24.5, 28.5);
        person(ai, o, 26.5, 28.5);
        ai._rebuildSpatialHash();
        assert.equal(a._startChat(ai, v), false, 'a foreigner');
        const b = person(ai, v, 25.5, 29.5, { state: EntityState.GATHER });
        ai._rebuildSpatialHash();
        assert.equal(a._startChat(ai, v), false, 'someone at work is left alone');
        b.state = EntityState.IDLE;
        assert.equal(a._startChat(ai, v), true);
        v.activeDecree = 'crisis_defense';
        run(ai, [a, b], 0.5);
        assert.ok(a.memory.act?.kind !== 'chat' && b.memory.act?.kind !== 'chat', 'the alarm ends the talk');
    });

    test('Evening: people gather at the fire at dusk, each in a place of their own, and are gone by deep night', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w);
        const fire = addBuilding(w, v, BuildingType.CAMPFIRE, 25, 28);
        const folk = Array.from({ length: 8 }, (_, i) => person(ai, v, 19.5 + (i % 4) * 3, 24.5 + (i > 3 ? 8 : 0)));
        w.tickCount = Math.round(DAY_CYCLE_TICKS * 0.55);
        ai._rebuildSpatialHash();
        for (const e of folk) assert.equal(e._startEvening(ai, v), true);
        let most = 0;
        run(ai, folk, 14, () => {
            const there = folk.filter((e) => e.memory.act?.kind === 'evening' && e.memory.act.there);
            most = Math.max(most, there.length);
            for (const e of there) assert.ok(distToBuilding(e.x, e.y, fire) <= 3.2);
        });
        assert.ok(most >= 6, `${most} of 8 sat down`);
        run(ai, folk, 30);
        assert.equal(folk.filter((e) => e.memory.act?.kind === 'evening' && e.memory.act.left > 26).length, 0, 'no evening lasts for ever');
    });

    test('Children: a game of tag keeps two children running, then ends', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w);
        const kids = [person(ai, v, 24.5, 27.5), person(ai, v, 26.5, 27.5)];
        for (const k of kids) {
            k.age = k.maxAge * 0.06;
            assert.ok(k.isChild());
        }
        ai._rebuildSpatialHash();
        assert.equal(kids[0]._startTag(ai), true);
        const start = kids.map((k) => [k.x, k.y]);
        let ran = 0;
        run(ai, kids, 6, () => {
            for (let i = 0; i < 2; i++) {
                ran += Math.hypot(kids[i].x - start[i][0], kids[i].y - start[i][1]);
                start[i] = [kids[i].x, kids[i].y];
            }
        });
        assert.ok(ran > 6, `they ran ${ran.toFixed(1)} tiles`);
        run(ai, kids, 20);
        assert.ok(kids.every((k) => k.memory.act?.kind !== 'tag' || k.memory.act.left > 0));
    });

    test('Crowds: idle townsfolk near by react, workers, soldiers on campaign and other towns do not', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w);
        const o = addVillage(ai, w, 'human', 40, 40);
        const near = person(ai, v, 25.5, 28.5);
        const worker = person(ai, v, 26.5, 28.5, { state: EntityState.BUILD });
        const soldier = person(ai, v, 24.5, 28.5, { role: 'soldier', campaignId: 7 });
        const guest = person(ai, o, 25.5, 29.5);
        const far = person(ai, v, 40.5, 10.5);
        ai._rebuildSpatialHash();
        const n = ai.crowdReact(25.5, 27.5, 6, 'cheer', { villageId: v.id, chance: 1 });
        assert.equal(n, 1);
        assert.equal(near.memory.act.pose, 'cheer');
        for (const e of [worker, soldier, guest, far]) assert.equal(e.memory.act ?? null, null);
        assert.equal(ai.crowdReact(25, 25, 5, 'no such feeling'), 0);
        run(ai, [near], 4);
        assert.ok(near.memory.act?.kind !== 'react', 'and back to the day');
    });

    test('Night: a tired citizen sleeps inside the house, out of reach of clicks, and is up in the morning', () => {
        const { w, ai } = flatWorld();
        const v = addVillage(ai, w);
        const house = addBuilding(w, v, BuildingType.HOUSE, 24, 27);
        const e = person(ai, v, 22.5, 30.5);
        e.memory.fatigue = 60;
        e.homeBuildingId = house.id;
        w.tickCount = MIDNIGHT_TICK - 60;
        let slept = 0;
        run(ai, [e], 90, () => {
            w.tickCount += 5;
            if (e.memory.indoors && e.state === EntityState.REST) slept++;
            return w.tickCount % DAY_CYCLE_TICKS > 100;
        });
        assert.ok(slept > 20, `slept indoors for ${slept / 4} s`);
        w.tickCount = DAY_CYCLE_TICKS + 200;
        run(ai, [e], 8, () => void (w.tickCount += 5));
        assert.ok(e.state !== EntityState.REST || !e.memory.indoors, 'up with the light');
        e.memory.indoors = { x: e.x, y: e.y };
        ai._rebuildSpatialHash();
        assert.notEqual(ai.findNearestEntityAt(e.x, e.y, 2), e, 'nobody to click on in the street');
    });

    test('Looks: every pose of daily life draws for every race, every emote used exists', () => {
        const poses = ['talk', 'listen', 'wave', 'cheer', 'dance', 'sit', 'stretch', 'eat', 'mourn', 'pray'];
        for (const race of PERSON_RACES) {
            for (const anim of poses) {
                assert.ok(ANIM_FRAMES[anim] >= 2, `${anim} is animated`);
                for (const dir of ['s', 'e', 'n', 'w']) {
                    const drawn = new Set();
                    for (let frame = 0; frame < ANIM_FRAMES[anim]; frame++) {
                        const layer = composePerson({ race, age: 'adult', gender: 'm', role: 'worker', era: 1 }, { anim, frame, dir }).layers[0];
                        assert.ok(layer.rows.length > 12, `${race} ${anim} ${dir}${frame}`);
                        drawn.add(JSON.stringify(layer));
                    }
                    assert.ok(drawn.size >= 2, `${race} ${anim} ${dir} moves`);
                }
            }
        }
        for (const id of EMOTES) assert.ok(compileStatusIcon(id), id);
        const { w, ai } = flatWorld(30);
        const v = addVillage(ai, w, 'human', 15, 15);
        const a = person(ai, v, 14.5, 18.5);
        const b = person(ai, v, 15.5, 18.5);
        for (const prof of ['farmer', 'fisher', 'miner', 'lumberjack', 'builder', 'scholar', 'healer', 'merchant', 'smith', 'hunter', null]) {
            a.profession = prof;
            for (let r = 0; r < 1; r += 0.05) withRandom(r, () => assert.ok(EMOTES.includes(chatTopic(a, b, v)), `${prof} ${r}`));
        }
        const pose = selectPose({ state: EntityState.IDLE, act: 'dance', t: 1.3, id: 4 });
        assert.equal(pose.anim, 'dance');
        assert.equal(selectPose({ state: EntityState.IDLE, act: 'dance', moving: true, t: 1, id: 4 }).anim, 'walk', 'legs first');
    });

    test('Scouts: a scout goes out, comes back with a report, and works in town before the next round', () => {
        const { w, ai } = flatWorld(70);
        const v = addVillage(ai, w, 'human', 35, 35);
        for (let y = 5; y < 65; y += 3) for (let x = 5; x < 65; x += 3) if (Math.hypot(x - 35, y - 35) > 8) w.getTile(x, y).resource = (x + y) % 2 ? 'iron' : 'gold';
        const s = person(ai, v, 35.5, 37.5, { role: 'scout', profession: null });
        v.taskBoard = [{ kind: 'forage_food', x: 38.5, y: 36.5, priority: 60, assigneeId: null, buildingId: null }];
        const phases = new Set();
        let reports = 0;
        const orig = w.logEvent.bind(w);
        w.logEvent = (icon, key, ...rest) => {
            if (key === 'event.scoutReport') reports++;
            return orig(icon, key, ...rest);
        };
        run(ai, [s], 120, () => {
            w.tickCount = NOON_TICK;
            phases.add(s.scoutPhase);
            return reports === 0;
        });
        assert.ok(phases.has('explore') && phases.has('return'), 'jobs on the board do not keep it home');
        assert.equal(reports, 1);
        assert.ok(s.memory.scoutRest > w.tickCount, 'then it stays a while');
        assert.ok(v.knownNodes.length > 0);
    });

    test('Scouts: the report is handed in at the wall of a town hall on the shore', () => {
        for (let k = 0; k < 6; k++) {
            const { w, ai } = flatWorld(60);
            const v = addVillage(ai, w, 'elf', 30, 30, 3); // its centre is a corner of the 3x3 hall, water behind
            v.buildings.length = 0; // the hall it was founded with
            for (let y = 24; y < 40; y++) for (let x = 20; x < 45; x++) w.getTile(x, y).buildingId = null;
            addBuilding(w, v, BuildingType.TOWN_HALL, 28, 28);
            for (let y = 24; y < 40; y++) for (let x = 29 + (y < 31 ? 2 : 0); x < 45; x++) w.getTile(x, y).type = TileType.DEEP_WATER;
            const s = person(ai, v, 20.5, 26.5 + k * 2, { role: 'scout', profession: null, scoutPhase: 'return' });
            s.scoutMemory = [{ kind: 'iron', x: 5, y: 5 }];
            run(ai, [s], 40, () => {
                w.tickCount = NOON_TICK;
                return s.scoutPhase === 'return';
            });
            assert.notEqual(s.scoutPhase, 'return', `path ${k}: stands at ${s.x.toFixed(1)},${s.y.toFixed(1)}`);
        }
    });

    test('Homeward: a soldier left far away by a campaign turns back in time to eat before starving', () => {
        const { w, ai } = flatWorld(80);
        const v = addVillage(ai, w, 'human', 12, 12);
        const near = person(ai, v, 14.5, 16.5, { role: 'soldier', hunger: 45 });
        const far = person(ai, v, 52.5, 52.5, { role: 'soldier', hunger: 45 });
        let worst = 0;
        run(ai, [near, far], 1, () => { w.tickCount = NOON_TICK; });
        assert.notEqual(near.memory.restReason, 'eat', 'at home there is no hurry');
        assert.equal(far.memory.restReason, 'eat');
        run(ai, [far], 60, () => {
            w.tickCount = NOON_TICK;
            worst = Math.max(worst, far.hunger);
            return far.hunger > 20;
        });
        assert.ok(far.hunger <= 45, `it ate (${far.hunger})`);
        assert.ok(worst < 99, `and never starved on the way (${worst})`);
    });

    test('Families: born at the mother\'s door; a couple split between towns reunites or parts', () => {
        const { w, ai } = flatWorld(80);
        const v = addVillage(ai, w, 'human', 20, 20);
        const o = addVillage(ai, w, 'human', 40, 20);
        o.kingdomId = v.kingdomId;
        v.maxPop = 30;
        o.maxPop = 30;
        const house = addBuilding(w, v, BuildingType.HOUSE, 22, 22);
        const ma = person(ai, v, 23.5, 27.5, { gender: 'f', homeBuildingId: house.id });
        const pa = person(ai, v, 70.5, 70.5, { gender: 'm' });
        ma.spouseId = pa.id;
        pa.spouseId = ma.id;
        const known = new Set(ai.entities.map((e) => e.id));
        withRandom(0.5, () => ai._updateFamilies());
        const child = ai.entities.find((e) => !known.has(e.id));
        assert.ok(child, 'a child is born');
        assert.ok(distToBuilding(child.x, child.y, house) < 1.6, `at the door, not at ${child.x},${child.y}`);
        assert.ok(isTileWalkable(w, Math.floor(child.x), Math.floor(child.y)));
        // the father has moved to the colony, which has room: the family is together again
        pa.villageId = o.id;
        v.population = 12;
        o.population = 3;
        ai._reuniteCouple(ma, pa);
        assert.equal(ma.villageId, o.id, 'she follows to the smaller town');
        assert.equal(ma.spouseId, pa.id);
        // a father in another realm: free to marry again
        pa.villageId = v.id;
        o.kingdomId = 'elsewhere';
        ai._reuniteCouple(ma, pa);
        assert.equal(ma.spouseId, null);
        assert.equal(pa.spouseId, null);
    });

    test('Village: job claims outlive the board, dug-out and threat notes give way to real ore', () => {
        const { w, ai } = flatWorld(60);
        const v = addVillage(ai, w, 'human', 30, 30);
        const e = person(ai, v, 30.5, 33.5);
        w.getTile(36, 30).resource = 'iron';
        v.resources.iron = 0;
        v.knownNodes = [
            { kind: 'threat', x: 10, y: 10 }, { kind: 'fish', x: 12, y: 10 }, { kind: 'threat', x: 14, y: 10 },
            { kind: 'gold', x: 16, y: 10 }, { kind: 'iron', x: 36, y: 30 },
        ];
        v.refreshTaskBoard(w, ai);
        const ore = v.taskBoard.filter((j) => j.kind === 'mine_ore' && Math.floor(j.x) === 36 && Math.floor(j.y) === 30);
        assert.ok(ore.length >= 1, 'the fifth note is the real one');
        assert.ok(!v.taskBoard.some((j) => j.kind === 'mine_ore' && Math.floor(j.x) === 16), 'a dug-out node is no job');
        const job = ore[0];
        job.assigneeId = e.id;
        e.target = { kind: 'tile', x: job.x, y: job.y };
        v.refreshTaskBoard(w, ai);
        const again = v.taskBoard.find((j) => j.kind === 'mine_ore' && j.x === job.x && j.y === job.y);
        assert.equal(again.assigneeId, e.id, 'still theirs');
        e.target = null;
        v.refreshTaskBoard(w, ai);
        assert.equal(v.taskBoard.find((j) => j.kind === 'mine_ore' && j.x === job.x && j.y === job.y).assigneeId, null, 'free once they leave it');
    });

    test('World: harbour trade looks past a poor partner; an old phoenix is reborn young', () => {
        const { w, ai } = flatWorld(80);
        const seller = addVillage(ai, w, 'human', 15, 15);
        const poor = addVillage(ai, w, 'elf', 40, 15);
        const rich = addVillage(ai, w, 'dwarf', 60, 15);
        for (const p of [poor, rich]) addBuilding(w, p, BuildingType.HARBOR, p.centerX + 3, p.centerY + 3);
        seller.resources.food = 500;
        poor.resources.gold = 0;
        rich.resources.gold = 200;
        assert.equal(ai._tryHarborTrade(seller), true);
        assert.ok(rich.resources.gold < 200);
        const bird = ai.spawnEntity('phoenix', 50.5, 50.5);
        bird.age = bird.maxAge + 1;
        bird.dead = true;
        for (let i = 0; i < 40; i++) {
            w.tickCount++;
            ai.step(0.05);
        }
        assert.ok(ai.entities.includes(bird) && bird.isAlive() && bird.age < bird.maxAge * 0.1);
    });

    test('Ambience: noise beds loop without a seam; rain silences the birds', () => {
        for (const kind of ['brown', 'pink', 'rain']) {
            const sr = 8000;
            const y = bedNoise(kind, sr, 3, 0.8);
            assert.equal(y.length, sr * 3);
            let step = 0;
            let peak = 0;
            for (let i = 1; i < y.length; i++) {
                assert.ok(Number.isFinite(y[i]));
                step += (y[i] - y[i - 1]) ** 2;
                peak = Math.max(peak, Math.abs(y[i]));
            }
            step = Math.sqrt(step / y.length);
            assert.ok(Math.abs(y[0] - y[y.length - 1]) < step * 6, `${kind}: the loop point is a step like any other`);
            assert.ok(peak > 0.02 && peak < 3, `${kind} peak ${peak}`);
            const rms = (a, b) => Math.sqrt(y.slice(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
            if (kind === 'pink') assert.ok(Math.abs(20 * Math.log10(rms(0, sr * 0.8) / rms(sr, sr * 3))) < 3, 'no dip or swell where the ends overlap');
        }
        const env = { water: 0, forest: 0.4, green: 0.6, high: 0, winter: 0, fires: 0, lava: 0 };
        const dry = bedTargets(env, { night: 0, zoom: 1 });
        const wet = bedTargets(env, { night: 0, zoom: 1, rain: 1 });
        assert.equal(dry.rain, 0);
        assert.equal(wet.rain, 1);
        assert.ok(wet.birds < dry.birds * 0.3 && wet.wind > dry.wind);
    });
}
