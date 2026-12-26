// NPC AI upgrade, phase A3 ("creature behaviour & identity") scenario tests: courage-based threat
// response with a scored flee direction, the danger map (fire, god-power impact zones), home ranges
// and boss lairs, wolf packs sharing a target, herds fleeing together, and species signatures
// (kraken vs ships, undead by day / night, ents guarding the forest, boar retaliation, unicorn
// guardians / healers) plus citizen hunting that respects wildlife minimums. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { EntityState, UNDEAD_DAY_DMG_MULT, UNDEAD_NIGHT_DMG_MULT } from '../js/entity.js';
import { RACES, RaceId, raceBehavior } from '../js/race.js';
import { GodPowers } from '../js/godPowers.js';
import { Village } from '../js/village.js';
import { Vessel } from '../js/vessel.js';
import { NOON_TICK, MIDNIGHT_TICK } from '../js/dayClock.js';

/** Night factor 0 at noon, 1 at midnight (dayClock.js). */
const NOON = NOON_TICK;
const MIDNIGHT = MIDNIGHT_TICK;

function flatWorld(size = 40, type = TileType.GRASS) {
    const w = new World(size, size, 16);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const t = w.getTile(x, y);
            t.type = type;
            t.resource = null;
            t.zoneOwner = null;
        }
    }
    w.tickCount = 0; // night factor 0.5: neither day-resting nor night-resting
    return { w, ai: new AISystem(w, null) };
}

/** Runs the given entities' own updates (no ecosystem / village bookkeeping) in 0.25 s steps. */
function runEntities(ai, list, secs, each = null) {
    for (let t = 0; t < secs; t += 0.25) {
        if (each && each(t) === false) return;
        ai._rebuildSpatialHash();
        for (const e of list) if (e.isAlive()) e.update(0.25, ai);
    }
}

/** Adult of `race` with only its innate traits (a random 'fireproof' / 'fast' would skew scenarios). */
function adult(ai, race, x, y) {
    const e = ai.spawnEntity(race, x, y);
    assert.ok(e, `spawned ${race} at ${x},${y}`);
    e.age = e.maxAge * 0.3;
    e.traits = [...(RACES[race].innateTraits || [])];
    if (RACES[race].fireImmune && !e.traits.includes('fireproof')) e.traits.push('fireproof');
    e.maxHp = RACES[race].maxHp;
    for (const tr of e.traits) if (tr === 'giant') e.maxHp = Math.round(e.maxHp * 1.4);
    e.hp = e.maxHp;
    return e;
}

/** Frozen conspecifics parked in the corners (keeps predator restraint / hunting minimums off). */
function decoys(ai, race, size, n = 3) {
    const spots = [[1.5, 1.5], [size - 1.5, 1.5], [1.5, size - 1.5], [size - 1.5, size - 1.5], [size / 2, 1.5], [1.5, size / 2], [size - 1.5, size / 2]];
    for (let i = 0; i < n; i++) adult(ai, race, spots[i][0], spots[i][1]).frozenTimer = 1e9;
}

const pinned = (e) => {
    e.frozenTimer = 1e9;
    return e;
};

export default function register(test) {
    console.log('\n=== NPC AI A3: CREATURE BEHAVIOUR & IDENTITY ===');

    test('A3 data: behaviour params come from race.js (courage derived from aggression)', () => {
        for (const id of Object.keys(RACES)) {
            const b = raceBehavior(id);
            assert.ok(b.courage > 0 && b.fleeHp > 0 && b.homeRadius > 0, `${id} has threat / home params`);
        }
        assert.ok(raceBehavior(RaceId.WOLF).courage > raceBehavior(RaceId.BEAR).courage, 'aggressive wolves are braver than bears');
        assert.strictEqual(raceBehavior(RaceId.WOLF).group, 'pack');
        assert.strictEqual(raceBehavior(RaceId.SHEEP).group, 'herd');
        for (const boss of [RaceId.DRAGON, RaceId.DEMON, RaceId.HYDRA, RaceId.FROSTWYRM, RaceId.KRAKEN, RaceId.CRABZILLA, RaceId.PHOENIX]) {
            assert.ok(raceBehavior(boss).lairRadius > 0 && raceBehavior(boss).fearless, `${boss} is a fearless lair boss`);
        }
    });

    test('A3 pack: three wolves near three different sheep converge on one shared target', () => {
        const { ai } = flatWorld(50);
        decoys(ai, RaceId.SHEEP, 50);
        const wolves = [adult(ai, RaceId.WOLF, 20, 20), adult(ai, RaceId.WOLF, 20, 24), adult(ai, RaceId.WOLF, 24, 20)];
        const sheep = [pinned(adult(ai, RaceId.SHEEP, 18, 17)), pinned(adult(ai, RaceId.SHEEP, 17, 28)), pinned(adult(ai, RaceId.SHEEP, 28, 19))];
        // Without packs each wolf would take its own nearest sheep.
        ai._rebuildSpatialHash();
        const own = new Set(wolves.map((w) => ai.findNearestEnemyFor(w, 7.5)?.id));
        assert.strictEqual(own.size, 3, 'each wolf has a different nearest sheep');
        runEntities(ai, wolves, 1.5);
        const targets = new Set(wolves.map((w) => w.combatTargetId));
        assert.strictEqual(targets.size, 1, `wolves share one target (got ${[...targets].join(',')})`);
        assert.ok(sheep.some((s) => s.id === [...targets][0]), 'the shared target is one of the sheep');
    });

    test('A3 herd: a threat seen by one sheep makes the whole herd flee', () => {
        const { ai } = flatWorld(50);
        decoys(ai, RaceId.SHEEP, 50);
        pinned(adult(ai, RaceId.WOLF, 14, 20));
        const herd = [adult(ai, RaceId.SHEEP, 19.5, 20), adult(ai, RaceId.SHEEP, 23, 20), adult(ai, RaceId.SHEEP, 23, 22), adult(ai, RaceId.SHEEP, 24, 19)];
        const x0 = herd.map((s) => s.x);
        assert.ok(herd.slice(1).every((s) => Math.hypot(s.x - 14, s.y - 20) > raceBehavior(RaceId.SHEEP).alertRange), 'only the first sheep can see the wolf');
        runEntities(ai, herd, 1.25);
        herd.forEach((s, i) => assert.ok(s.x - x0[i] > 0.6, `sheep ${i} fled east (dx ${(s.x - x0[i]).toFixed(2)})`));
        assert.ok(herd.slice(1).every((s) => s.memory.intent === 'flee_herd' || s.memory.intent === 'flee'), 'the others ran on the shared alarm');
    });

    test('A3 flee: a sheep with water behind it escapes along the shore, never into the water', () => {
        const { w, ai } = flatWorld(40);
        for (let y = 0; y < 40; y++) {
            for (let x = 0; x < 14; x++) w.getTile(x, y).type = x < 10 ? TileType.DEEP_WATER : TileType.SHALLOW_WATER;
        }
        const wolf = pinned(adult(ai, RaceId.WOLF, 20.5, 20.5));
        for (const [x, y] of [[30, 2], [38, 38], [30, 38]]) pinned(adult(ai, RaceId.SHEEP, x, y));
        const sheep = adult(ai, RaceId.SHEEP, 16.5, 20.5);
        let wet = 0;
        let escaped = 0;
        runEntities(ai, [sheep], 8, () => {
            if (w.getTile(Math.floor(sheep.x), Math.floor(sheep.y)).isWater()) wet++;
            escaped = Math.max(escaped, Math.hypot(sheep.x - wolf.x, sheep.y - wolf.y));
        });
        assert.strictEqual(wet, 0, 'sheep never stepped into the water');
        // Out of the wolf's sight (alert range) it stops running: it slid along the shore to get there.
        assert.ok(escaped > raceBehavior(RaceId.SHEEP).alertRange, `sheep got away along the shore (${escaped.toFixed(1)} tiles)`);
    });

    test('A3 courage: a lone wolf retreats from six adult humans; a boss never flees', () => {
        const { ai } = flatWorld(50);
        const wolf = adult(ai, RaceId.WOLF, 25, 25);
        const people = [];
        for (let i = 0; i < 6; i++) people.push(pinned(adult(ai, RaceId.HUMAN, 28 + (i % 3) * 0.8, 24 + Math.floor(i / 3) * 1.5)));
        ai._rebuildSpatialHash();
        assert.ok(wolf._assessThreats(ai, raceBehavior(RaceId.WOLF)).flee, 'wolf is outnumbered');
        const x0 = wolf.x;
        runEntities(ai, [wolf], 2);
        assert.ok(wolf.x < x0 - 1.5, 'wolf ran away from the group');
        const dragon = adult(ai, RaceId.DRAGON, 30, 26);
        ai._rebuildSpatialHash();
        const t = dragon._assessThreats(ai, raceBehavior(RaceId.DRAGON));
        assert.ok(t && !t.flee, 'a fearless boss holds its ground');
    });

    test('A3 danger: creatures never walk into burning tiles and leave fire at once', () => {
        const { w, ai } = flatWorld(40);
        for (let y = 0; y < 40; y++) for (const x of [22, 23]) w.igniteTile(w.getTile(x, y), 100000);
        const grazers = [adult(ai, RaceId.SHEEP, 20.5, 20.5), adult(ai, RaceId.DEER, 19.5, 12.5), adult(ai, RaceId.BOAR, 20.5, 30.5)];
        const onFire = adult(ai, RaceId.SHEEP, 22.5, 8.5);
        let burnt = 0;
        let fireTicks = 0;
        runEntities(ai, [...grazers, onFire], 30, (t) => {
            for (const g of grazers) if (w.getTile(Math.floor(g.x), Math.floor(g.y)).isBurning) burnt++;
            if (t >= 1.5 && w.getTile(Math.floor(onFire.x), Math.floor(onFire.y)).isBurning) fireTicks++;
        });
        assert.strictEqual(burnt, 0, 'wandering animals never stood on a burning tile');
        assert.strictEqual(fireTicks, 0, 'the sheep caught in the fire got out within 1.5 s');
    });

    test('A3 danger: animals scatter from a god-power impact zone before the meteor lands', () => {
        const { w, ai } = flatWorld(40);
        globalThis.performance ??= { now: () => Date.now() };
        const gp = new GodPowers(w, ai, null, null);
        gp._lastTriggerAt.set('meteor', -1e9); // the click cooldown is wall-clock based: never in the way here
        const near = [adult(ai, RaceId.SHEEP, 22.5, 20.5), adult(ai, RaceId.BOAR, 20.5, 23.5), adult(ai, RaceId.WOLF, 18.5, 19.5)];
        const d0 = near.map((e) => Math.hypot(e.x - 20.5, e.y - 20.5));
        assert.ok(gp.apply('meteor', 20, 20, 1));
        assert.ok(ai.dangerAt(20.5, 20.5) > 0, 'impact area is on the danger map');
        runEntities(ai, near, 3);
        near.forEach((e, i) => {
            const d = Math.hypot(e.x - 20.5, e.y - 20.5);
            assert.ok(d > d0[i] + 2, `${e.race} moved away from the impact (${d0[i].toFixed(1)} -> ${d.toFixed(1)})`);
        });
        // The zone expires with simulated time.
        for (let i = 0; i < 160; i++) ai._tickDangerZones(0.05);
        assert.strictEqual(ai.dangerAt(20.5, 20.5), 0, 'danger zone expired');
    });

    test('A3 home range: a deer wanders within its home range and prefers its favoured biome', () => {
        const { w, ai } = flatWorld(60, TileType.SAND);
        for (let y = 20; y < 40; y++) for (let x = 20; x < 40; x++) w.getTile(x, y).type = TileType.FOREST;
        const deer = adult(ai, RaceId.DEER, 30.5, 30.5);
        const hr = raceBehavior(RaceId.DEER).homeRadius;
        let fav = 0;
        let n = 0;
        let maxD = 0;
        runEntities(ai, [deer], 120, () => {
            n++;
            if (w.getTile(Math.floor(deer.x), Math.floor(deer.y)).type === TileType.FOREST) fav++;
            maxD = Math.max(maxD, Math.hypot(deer.x - deer.homeX, deer.y - deer.homeY));
        });
        assert.ok(fav / n > 0.8, `deer stays on favoured forest (${((100 * fav) / n).toFixed(0)}%)`);
        assert.ok(maxD < hr + 4, `deer stays near home (max ${maxD.toFixed(1)} tiles, radius ${hr})`);
    });

    test('A3 lair: a dragon carried far from its lair flies back to it; it does not chase prey beyond its leash', () => {
        const { ai } = flatWorld(60, TileType.MOUNTAIN);
        const dragon = adult(ai, RaceId.DRAGON, 15.5, 15.5);
        const lair = { x: dragon.homeX, y: dragon.homeY };
        const lairR = raceBehavior(RaceId.DRAGON).lairRadius;
        dragon.x = 50.5;
        dragon.y = 50.5;
        runEntities(ai, [dragon], 40);
        const d = Math.hypot(dragon.x - lair.x, dragon.y - lair.y);
        assert.ok(d <= lairR + 1.5, `dragon is back at its lair (${d.toFixed(1)} tiles, lair radius ${lairR})`);
        // Prey outside the leash (2 x lairRadius from the lair) is ignored even when within chase range.
        dragon.x = lair.x + lairR - 2;
        dragon.y = lair.y;
        const sheep = pinned(adult(ai, RaceId.SHEEP, lair.x + lairR * 2 + 1, lair.y));
        ai._rebuildSpatialHash();
        assert.strictEqual(dragon._chooseCreatureTarget(ai, raceBehavior(RaceId.DRAGON)), null, 'no chase beyond the leash');
        sheep.x = lair.x - 2;
        sheep.y = lair.y + 2;
        ai._rebuildSpatialHash();
        assert.strictEqual(dragon._chooseCreatureTarget(ai, raceBehavior(RaceId.DRAGON))?.id, sheep.id, 'intruder in the lair is attacked');
    });

    test('A3 kraken: attacks and sinks a nearby ship', () => {
        const { ai } = flatWorld(40, TileType.DEEP_WATER);
        const kraken = adult(ai, RaceId.KRAKEN, 20.5, 20.5);
        const ship = new Vessel('human', 'trader', 999, 26.5, 20.5);
        ship.state = 'outbound';
        ai.vessels.push(ship);
        const hp0 = ship.hp;
        let hit = false;
        runEntities(ai, [kraken], 30, () => {
            if (ship.hp < hp0) hit = true;
            return ai.vessels.includes(ship);
        });
        assert.ok(hit || !ai.vessels.includes(ship), 'kraken damaged the ship');
        assert.ok(!ai.vessels.includes(ship), 'ship sunk within 30 s');
    });

    test('A3 undead: skeletons hit harder at night, weaker in daylight unless shaded, and seek shade by day', () => {
        const { w, ai } = flatWorld(40);
        for (let y = 0; y < 40; y++) for (let x = 27; x < 32; x++) w.getTile(x, y).type = TileType.FOREST;
        const sk = adult(ai, RaceId.SKELETON, 20.5, 20.5);
        w.tickCount = NOON;
        const day = sk.getDamage(ai);
        const daySpeed = sk.getSpeed(ai);
        w.tickCount = MIDNIGHT;
        const night = sk.getDamage(ai);
        const nightSpeed = sk.getSpeed(ai);
        const base = RACES.skeleton.damage;
        assert.strictEqual(day, Math.round(base * UNDEAD_DAY_DMG_MULT));
        assert.strictEqual(night, Math.round(base * UNDEAD_NIGHT_DMG_MULT));
        assert.ok(day < base && base < night && daySpeed < nightSpeed, `day ${day} / night ${night}`);
        // By day it walks into the forest shade, where the daylight penalty no longer applies.
        w.tickCount = NOON;
        runEntities(ai, [sk], 10);
        assert.strictEqual(w.getTile(Math.floor(sk.x), Math.floor(sk.y)).type, TileType.FOREST, 'skeleton reached forest shade');
        assert.strictEqual(sk.getDamage(ai), base, 'no daylight penalty in the shade');
    });

    test('A3 ent: puts out a burning forest tile and attacks a woodcutter in its grove', () => {
        const { w, ai } = flatWorld(40, TileType.FOREST);
        const ent = adult(ai, RaceId.ENT, 20.5, 20.5);
        const fire = w.getTile(24, 20);
        w.igniteTile(fire, 100000);
        runEntities(ai, [ent], 10, () => fire.isBurning);
        assert.ok(!fire.isBurning, 'ent extinguished the forest fire');

        const cutter = pinned(adult(ai, RaceId.HUMAN, ent.x + 2, ent.y));
        cutter.state = EntityState.GATHER;
        cutter.target = { kind: 'resource', resourceType: 'wood', x: cutter.x + 1, y: cutter.y };
        const tree = `t:${Math.floor(cutter.target.x)},${Math.floor(cutter.target.y)}`;
        cutter.memory.lastChopTick = w.tickCount;
        const hp0 = cutter.hp;
        runEntities(ai, [ent], 4);
        assert.ok(cutter.hp < hp0, 'woodcutter was struck');
        assert.strictEqual(cutter.target, null, 'woodcutter dropped the tree');
        assert.ok(cutter._isSkippedTarget(tree), 'that tree is left alone for a while');
        // A citizen who is not felling trees is left alone.
        const walker = pinned(adult(ai, RaceId.HUMAN, ent.x - 2, ent.y));
        runEntities(ai, [ent], 3);
        assert.strictEqual(walker.hp, walker.maxHp, 'passers-by are not attacked');
    });

    test('A3 boar: ignores people until hit, then retaliates against the attacker', () => {
        const { ai } = flatWorld(40);
        const boar = adult(ai, RaceId.BOAR, 20.5, 20.5);
        const hunter = pinned(adult(ai, RaceId.HUMAN, 22, 20.5));
        runEntities(ai, [boar], 2);
        assert.strictEqual(hunter.hp, hunter.maxHp, 'boar leaves people alone');
        boar.takeDamage(5, { source: hunter });
        let targeted = false;
        runEntities(ai, [boar], 4, () => {
            if (boar.combatTargetId === hunter.id) targeted = true;
        });
        assert.ok(targeted, 'boar turned on its attacker');
        assert.ok(hunter.hp < hunter.maxHp, 'boar gored the hunter');
    });

    test('A3 unicorn: defends a sheep from a wolf and heals allies (not monsters)', () => {
        const { ai } = flatWorld(40);
        decoys(ai, RaceId.SHEEP, 40);
        const sheep = pinned(adult(ai, RaceId.SHEEP, 20.5, 20.5));
        const wolf = adult(ai, RaceId.WOLF, 23, 20.5);
        const unicorn = adult(ai, RaceId.UNICORN, 25, 23);
        let defended = false;
        runEntities(ai, [wolf, unicorn], 6, () => {
            if (unicorn.combatTargetId === wolf.id) defended = true;
        });
        assert.ok(defended, 'unicorn engaged the wolf');
        assert.ok(wolf.hp < wolf.maxHp, 'wolf took damage from the unicorn');
        assert.ok(sheep.id > 0);
        // Heal aura: the most wounded ally of any race, never a predator.
        const human = adult(ai, RaceId.HUMAN, unicorn.x + 1, unicorn.y);
        human.hp = 30;
        wolf.x = unicorn.x - 1;
        wolf.y = unicorn.y;
        wolf.hp = 5;
        ai._rebuildSpatialHash();
        assert.strictEqual(unicorn._findWoundedAlly(ai, 3.5)?.id, human.id, 'heals the wounded citizen, not the wolf');
    });

    test('A3 hunting: a hunter runs down a fleeing deer and brings the meat home', () => {
        const { w, ai } = flatWorld(50);
        const v = new Village('human', 15, 25, w);
        ai.villages.push(v);
        ai.villageMap.set(v.id, v);
        v.resources.meat = 0;
        decoys(ai, RaceId.DEER, 50, 6);
        const deer = adult(ai, RaceId.DEER, 26.5, 25.5);
        const hunter = adult(ai, RaceId.HUMAN, 22.5, 25.5);
        hunter.villageId = v.id;
        hunter.hunger = 0;
        hunter.state = EntityState.DEFEND;
        hunter.target = { kind: 'hunt', entityId: deer.id, x: deer.x, y: deer.y };
        hunter.memory.huntTime = 0;
        let maxFlee = 0;
        let killedAt = null;
        runEntities(ai, [hunter, deer], 60, (t) => {
            hunter.hunger = 0;
            if (deer.isAlive()) maxFlee = Math.max(maxFlee, Math.hypot(deer.x - 26.5, deer.y - 25.5));
            else if (killedAt === null) killedAt = t;
            return (v.resources.meat ?? 0) === 0;
        });
        assert.ok(maxFlee > 3, `deer fled the hunter (${maxFlee.toFixed(1)} tiles)`);
        assert.ok(killedAt !== null, 'hunter killed the deer');
        assert.ok(v.resources.meat >= RACES.deer.meatYield, `meat delivered to the village (${v.resources.meat})`);
    });

    test('A3 hunting: game at its wildlife minimum is not hunted', () => {
        const { w, ai } = flatWorld(50);
        const v = new Village('human', 25, 25, w);
        ai.villages.push(v);
        ai.villageMap.set(v.id, v);
        const floor = RACES.deer.wildFloor;
        const herd = [];
        for (let i = 0; i < floor + 1; i++) herd.push(adult(ai, RaceId.DEER, 28 + i * 0.7, 28));
        assert.ok(ai.isHuntableGame(herd[0]), 'above the minimum: huntable');
        assert.strictEqual(v.getWildGame(ai, 24).length, floor + 1);
        ai._removeEntity(herd[floor]);
        assert.ok(!ai.isHuntableGame(herd[0]), 'at the minimum: protected');
        assert.strictEqual(v.getWildGame(ai, 24).length, 0, 'no huntable game listed');
        // A hunter already chasing one gives it up.
        const hunter = adult(ai, RaceId.HUMAN, 26, 26);
        hunter.villageId = v.id;
        hunter.state = EntityState.DEFEND;
        hunter.target = { kind: 'hunt', entityId: herd[0].id, x: herd[0].x, y: herd[0].y };
        runEntities(ai, [hunter], 0.25);
        assert.ok(hunter.target?.kind !== 'hunt', 'hunt abandoned');
    });
}
