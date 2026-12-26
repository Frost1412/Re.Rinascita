/**
 * Character (civilised people) rendering: look resolution, facing, animation frame selection,
 * lazy atlas caching and world-pass hookup for the procedural sprites of js/art/sprites/people.js.
 *
 * Per entity and frame the fast path is: a few field reads → integer pose code → (cached) atlas
 * entry → pass.addSprite. Entities that need legacy per-frame overlays (hover / focus box, boat,
 * swimming ripples, status tints, banner...) take the callback path (drawBody) instead, which
 * draws the same atlas sprite plus those overlays.
 *
 * Pure helpers (Node-testable): facingFromVector, selectPose, workKindFor, carryFor, weaponFor,
 * statusFor, poseCode, lookKey.
 */

import { EntityState } from '../entity.js';
import { TileType } from '../config.js';
import { SpriteAtlas, drawAtlasSprite } from '../art/spriteAtlas.js';
import { resolvePalette, eraBand } from '../art/palettes.js';
import { isWalking } from './motion.js';
import { compilePerson, compileStatusIcon, bodyMetrics, FEET_Y, CARRY_ITEMS, WORK_KINDS } from '../art/sprites/people.js';

export const DIRS = Object.freeze(['s', 'e', 'n', 'w']);
const ANIMS = ['idle', 'walk', 'work', 'attack', 'hurt', 'death', 'sleep',
    'talk', 'listen', 'wave', 'cheer', 'dance', 'sit', 'stretch', 'eat', 'mourn', 'pray'];
/** A glance to the side. */
const TURN = Object.freeze({ s: 'e', e: 'n', n: 'w', w: 's' });
const ANIM_ID = Object.freeze(Object.fromEntries(ANIMS.map((a, i) => [a, i])));

// --- pure helpers -----------------------------------------------------------------------------

/**
 * Facing from a movement / look vector (tile units, y down). The dominant axis wins; near
 * diagonals keep the previous facing when it is one of the two candidates (no flicker).
 */
export function facingFromVector(dx, dy, prev = 's') {
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (ax < 1e-4 && ay < 1e-4) return prev;
    const h = dx > 0 ? 'e' : 'w';
    const v = dy > 0 ? 's' : 'n';
    if (ax > ay * 1.25) return h;
    if (ay > ax * 1.25) return v;
    return prev === h || prev === v ? prev : h;
}

/** Leg-cycle frames per tile walked: short legs take more steps over the same ground. */
const STRIDE = Object.freeze({ human: 4.4, elf: 4.1, dwarf: 5.4, orc: 4 });
export function strideFor(look) {
    return (STRIDE[look.race] ?? 4.4) * (look.age === 'child' ? 1.45 : look.age === 'elder' ? 1.2 : 1);
}

/** Frame of a daily-life pose (social.js) at time t. */
export function lifeFrame(anim, t, ph, id = 0) {
    switch (anim) {
        case 'talk': return Math.floor(t * 3.2 + ph * 4) & 3;
        case 'listen': return (t * 0.8 + ph) % 1 < 0.22 ? 1 : 0;
        case 'wave': return Math.floor(t * 5) & 1;
        case 'cheer': return Math.floor(t * 6 + ph * 4) & 3;
        case 'dance': return Math.floor(t * 4 + (id & 1) * 2) & 3; // everyone on the beat
        case 'sit': {
            // mostly at rest, now and then a word or a sip
            const slot = Math.floor(t / 1.7 + ph * 9);
            const r = ((slot * 7 + (id % 97) * 13) % 11);
            if (r < 2) return 2;
            if (r < 4) return 3;
            return (t * 0.45 + ph) % 1 < 0.12 ? 1 : 0;
        }
        case 'eat': return Math.floor(t * 2.2 + ph * 2) & 1;
        default: return Math.floor(t * 1.3 + ph * 2) & 1;
    }
}

/**
 * Small habits of someone standing idle: which one, if any, at time t. Purely visual and different
 * for everyone: a look over the shoulder, a stretch, a scratch, a shift of weight.
 * Returns null | 'look' | 'lookBack' | 'stretch' | 'shift'.
 */
export function fidgetAt(t, id) {
    const T = 3.1 + (id % 7) * 0.23;
    const u = t / T + ((id * 0.7548777) % 1);
    const slot = Math.floor(u);
    const k = (Math.imul(slot + 1, 0x9e3779b1) ^ Math.imul(id + 1, 0x85ebca6b)) >>> 0;
    const r = (k >>> 8) % 100;
    const at = u - slot;
    if (r < 26) return at < 0.4 ? 'look' : null;
    if (r < 48) return at < 0.35 ? 'lookBack' : null;
    if (r < 56) return at < 0.32 ? 'stretch' : null;
    if (r < 78) return at < 0.5 ? 'shift' : null;
    return null;
}

/**
 * Animation + frame for an entity state.
 * s: { dead?, deathT?, hurt?, state, restReason?, moving, atWork?, act?, stride?, t, id, lod? }
 * act: daily-life pose (social.js) shown while standing; stride: leg-cycle position from the distance
 * walked (without it the legs run on the clock).
 * Returns { anim, frame }.
 */
export function selectPose(s) {
    const t = s.t || 0;
    const ph = ((s.id || 0) * 0.6180339) % 1;
    if (s.dead) {
        const d = s.deathT || 0;
        return { anim: 'death', frame: d < 0.14 ? 0 : d < 0.3 ? 1 : 2 };
    }
    if (s.hurt) return { anim: 'hurt', frame: 0 };
    if (s.state === EntityState.REST && s.restReason === 'sleep' && !s.moving) return { anim: 'sleep', frame: 0 };
    if (s.moving) {
        let f = Math.floor((s.stride ?? t * 8) + ph * 4) & 3;
        if (s.lod) f &= 2;
        return { anim: 'walk', frame: f };
    }
    if (s.state === EntityState.DEFEND) return { anim: 'attack', frame: Math.floor(t * 7 + ph * 3) % 3 };
    if ((s.state === EntityState.GATHER || s.state === EntityState.BUILD) && s.atWork) {
        let f = Math.floor(t * 6 + ph * 4) & 3;
        if (s.lod) f &= 2;
        return { anim: 'work', frame: f };
    }
    if (s.act && ANIM_ID[s.act] !== undefined) {
        const f = lifeFrame(s.act, t, ph, s.id || 0);
        return { anim: s.act, frame: s.lod ? f & 2 : f };
    }
    if (s.lod) return { anim: 'idle', frame: 0 };
    const cyc = (t + ph * 2.6) % 2.6;
    return { anim: 'idle', frame: cyc < 0.24 ? 1 : 0 };
}

/** Work kind from the entity state / target / target tile. */
export function workKindFor(state, resourceType, tile) {
    if (state === EntityState.BUILD) return 'build';
    if (tile && ((tile.isWater && tile.isWater()) || tile.resource === 'fish')) return 'fish';
    if (resourceType === 'wood') return 'chop';
    if (resourceType === 'stone' || resourceType === 'iron' || resourceType === 'gold' || resourceType === 'crystal') return 'dig';
    if (!resourceType && tile && tile.type === TileType.FOREST) return 'chop';
    return 'harvest';
}

/** Carried item id from an inventory (largest stack), or null. */
export function carryFor(inv, profession = null) {
    if (!inv) return null;
    const ore = (inv.iron || 0) + (inv.gold || 0) + (inv.crystal || 0);
    let best = null;
    let n = 0;
    if ((inv.wood || 0) > n) { best = 'wood'; n = inv.wood; }
    if ((inv.stone || 0) > n) { best = 'stone'; n = inv.stone; }
    if (ore > n) { best = 'ore'; n = ore; }
    if ((inv.food || 0) > n) { best = profession === 'fisher' ? 'fish' : 'grain'; n = inv.food; }
    if ((inv.herb || 0) > n) { best = 'herb'; n = inv.herb; }
    return best;
}

const WORKER_WEAPON = Object.freeze({ lumberjack: 'axe', miner: 'pick', farmer: 'sickle', builder: 'hammer' });

/**
 * Weapon shown for a look: carried at rest by soldiers / leaders, drawn by anyone attacking.
 * attacking = true returns the weapon used in the attack animation.
 */
export function weaponFor(role, outfit, era, attacking = false, militia = false) {
    if (role === 'soldier') {
        if (outfit === 'archer') return 'bow';
        if (outfit === 'cavalry') return 'spear';
        if (outfit === 'siege') return 'hammer';
        if (outfit === 'battlemage') return 'staff';
        return era === 'tribal' ? 'club' : 'sword';
    }
    if (role === 'leader') return attacking ? 'sword' : 'scepter';
    if (!attacking) return null;
    if (role === 'scout') return 'bow';
    if (militia) return 'spear';
    return WORKER_WEAPON[outfit] || 'club';
}

/** Status icon id (sleep > flee > hurt > hungry) or null. */
export function statusFor(e) {
    const rr = e.memory?.restReason;
    if (e.state === EntityState.REST && rr === 'sleep') return 'sleep';
    if ((e.state === EntityState.REST && (rr === 'flee' || rr === 'routed')) || (e.routedTimer ?? 0) > 0) return 'flee';
    if (e.maxHp > 0 && e.hp < e.maxHp * 0.35) return 'hurt';
    if ((e.hunger ?? 0) >= 75) return 'hungry';
    return null;
}

/** Emote bubble shown over a citizen (social.js), or null. */
export function emoteFor(e) {
    const m = e.memory;
    if (!m || !m.emote) return null;
    return m.emoteLeft > 0 && e.state !== EntityState.DEFEND ? m.emote : null;
}

/** Integer code of everything pose-dependent in a frame (the look is keyed separately). */
export function poseCode(anim, frame, dir, kind, carry, attackWeapon) {
    const a = ANIM_ID[anim] ?? 0;
    const d = Math.max(0, DIRS.indexOf(dir));
    const k = kind ? WORK_KINDS.indexOf(kind) + 1 : 0;
    const c = carry ? CARRY_ITEMS.indexOf(carry) + 1 : 0;
    return ((((a * 4 + (frame & 3)) * 4 + d) * 8 + k) * 8 + c) * 2 + (attackWeapon ? 1 : 0);
}

/** Look key: every appearance input of the sprite (also the palette cache key). */
export function lookKey(l) {
    return `${l.race}|${l.era}|${l.color}|${l.role}|${l.outfit}|${l.age}|${l.variant}|${l.gender}|${l.weapon ?? ''}`;
}

// --- runtime ----------------------------------------------------------------------------------

const looks = new Map();

function internLook(l) {
    const key = lookKey(l);
    let hit = looks.get(key);
    if (hit) return hit;
    const M = bodyMetrics(l.race, l.age);
    const contentRows = 1 + M.head + M.torso + M.legs;
    const topW = (contentRows - FEET_Y) / 2; // head top above the anchor, world units
    hit = Object.freeze({
        ...l,
        key,
        base: resolvePalette(l.race in { human: 1, elf: 1, dwarf: 1, orc: 1 } ? l.race : 'human', l.era, l.color),
        attackWeapon: weaponFor(l.role, l.outfit, l.era, true, l.militia),
        top: topW,
        lift: Math.max(0, Math.ceil(topW) - 9),
    });
    if (looks.size > 4096) looks.clear();
    looks.set(key, hit);
    return hit;
}

/** Appearance of an entity (cached on the entity, refreshed every ~32 frames). */
export function lookForEntity(e, ai) {
    const v = e.villageId !== null && e.villageId !== undefined ? ai?.getVillage?.(e.villageId) : null;
    const era = eraBand(v?.techLevel ?? 1);
    const age = e.isChild?.() ? 'child' : e.isElder?.() ? 'elder' : 'adult';
    const role = age === 'child' ? 'worker' : (e.role === 'leader' || e.role === 'soldier' || e.role === 'scout' ? e.role : 'worker');
    const outfit = role === 'soldier' ? (e.unitClass || 'vanguard') : role === 'worker' ? (age === 'child' ? 'child' : e.profession || 'laborer') : role;
    return internLook({
        race: e.race,
        era,
        color: v?.color ?? '#ffd166',
        role,
        outfit,
        age,
        variant: (e.variant ?? 0) & 3,
        gender: e.gender === 'f' ? 'f' : 'm',
        weapon: age === 'child' ? null : weaponFor(role, outfit, era, false),
        militia: Boolean(e.isMilitia),
    });
}

/** Sprite atlas for people, with its pixel uploads batched per page (one putImageData per frame). */
class PeopleAtlas extends SpriteAtlas {
    constructor(o) {
        super(o);
        this._dirty = new Set();
    }
    _put(page, px, x, y) {
        if (typeof ImageData === 'undefined' || !page.canvas || page.canvas.width !== this.pageSize) {
            super._put(page, px, x, y);
            return;
        }
        if (!page.stage) {
            page.stage = new ImageData(this.pageSize, this.pageSize);
            page.rows = new Map();
        }
        const S = this.pageSize;
        const dst = page.stage.data;
        const src = px.data;
        for (let j = 0; j < px.h; j++) {
            dst.set(src.subarray(j * px.w * 4, (j + 1) * px.w * 4), ((y + j) * S + x) * 4);
        }
        // Dirty area per shelf row (sprites packed side by side share a top edge): uploading one
        // tight box per row instead of the union keeps a wrap to the next shelf from re-sending a
        // full page-wide strip to the GPU.
        const rows = page.rows || (page.rows = new Map());
        const r = rows.get(y);
        if (r) {
            if (x < r[0]) r[0] = x;
            if (x + px.w > r[1]) r[1] = x + px.w;
            if (y + px.h > r[2]) r[2] = y + px.h;
        } else {
            rows.set(y, [x, x + px.w, y + px.h]);
        }
        this._dirty.add(page);
    }
    /** Uploads the pixels written since the last flush (call before drawing). */
    flushUploads() {
        if (!this._dirty.size) return;
        for (const page of this._dirty) {
            if (!page.ctx) page.ctx = page.canvas.getContext('2d');
            if (page.ctx && page.rows) {
                for (const [y0, r] of page.rows) page.ctx.putImageData(page.stage, 0, 0, r[0], y0, r[1] - r[0], r[2] - y0);
            }
            if (page.rows) page.rows.clear();
        }
        this._dirty.clear();
    }
    clear() {
        super.clear();
        if (this._dirty) this._dirty.clear();
    }
}

const CORPSE_LIFE = 1.4;
/** New sprite builds per frame before people fall back to their previous frame (~0.1 ms each). */
const BUILD_BUDGET = 32;
/** Above this, people with no sprite yet are skipped for a frame (first view of a crowded area). */
const BUILD_HARD_CAP = 120;

export class PeopleRenderer {
    constructor() {
        this.atlas = new PeopleAtlas({ pageSize: 1024, maxPages: 8 });
        this.corpses = [];
        this.frameNo = 0;
        this.builds = 0;
        this.icons = new Map();
        /** Doors with a sleeper behind them already marked this frame. */
        this.sleepers = new Set();
        this.lod = false;
    }

    /** Called once per frame before entities are collected. */
    beginFrame(r, pass, prevRecs, prevCount, t) {
        this.frameNo++;
        this.builds = 0;
        this.sleepers.clear();
        this.lod = r.camera.zoom < 1;
        this.showIcons = r.camera.zoom >= 1;
        // Deaths since last frame: entities drawn last frame that are no longer alive.
        for (let i = 0; i < prevCount; i++) {
            const e = prevRecs[i]?.e;
            if (e && !e._rcorpse && !(e.isAlive?.() ?? true) && e.raceDef?.isCivilized) this.noteDeath(e, t);
        }
        // Corpses (fall, then fade)
        const ts = r.world.tileSize;
        let w = 0;
        for (let i = 0; i < this.corpses.length; i++) {
            const c = this.corpses[i];
            const age = t - c.t0;
            if (age > CORPSE_LIFE || age < -1) continue;
            this.corpses[w++] = c;
            const pose = selectPose({ dead: true, deathT: age });
            const entry = this._entry(c.look, pose.anim, pose.frame, c.dir, null, null, false);
            const alpha = age < 0.6 ? 1 : Math.max(0, 1 - (age - 0.6) / (CORPSE_LIFE - 0.6));
            if (entry && alpha > 0) pass.addSprite(entry, Math.round(c.x * ts), Math.round(c.y * ts), Math.round(c.y * ts), alpha);
        }
        this.corpses.length = w;
    }

    noteDeath(e, t) {
        e._rcorpse = true;
        if (e.onVesselId != null || this.corpses.length >= 200) return;
        const look = e._rlook || null;
        if (!look) return;
        const d = e._rdir === 'n' || e._rdir === 's' ? 'e' : (e._rdir || 'e');
        this.corpses.push({ look, dir: d, t0: t, x: e.visualX ?? e.x, y: e.visualY ?? e.y });
    }

    /** Updates the per-entity render state (look, facing, pose) and returns the atlas entry. */
    prepare(r, e, ai, t) {
        if (!e._rlook || (this.frameNo + e.id) % 32 === 0) e._rlook = lookForEntity(e, ai);
        const look = e._rlook;
        const moving = isWalking(e);
        let dir = e._rdir || (e.facing < 0 ? 'w' : 'e');
        const tg = e.target;
        const act = moving ? null : e.memory?.act ?? null;
        let pose_ = act ? act.pose : null;
        if (moving) {
            dir = facingFromVector(e._mvDx, e._mvDy, dir);
            e._rstill = t;
        } else if (act && typeof act.lookX === 'number') {
            dir = facingFromVector(act.lookX - e.x, act.lookY - e.y, dir);
        } else if (tg && typeof tg.x === 'number' && (e.state === EntityState.GATHER || e.state === EntityState.BUILD || e.state === EntityState.DEFEND)) {
            dir = facingFromVector(tg.x - e.x, tg.y - e.y, dir);
        }
        e._rdir = dir;
        const st = e.state;
        if (!moving && !pose_ && !this.lod) {
            if (st === EntityState.REST && e.memory?.restReason === 'eat') {
                pose_ = 'eat';
            } else if (st === EntityState.IDLE && t - (e._rstill ?? 0) > 0.7) {
                // standing about: look around, stretch, shift from foot to foot
                const fid = fidgetAt(t, e.id);
                if (fid === 'stretch') pose_ = 'stretch';
                else if (fid === 'look') dir = TURN[dir];
                else if (fid === 'lookBack') dir = dir === 's' || dir === 'n' ? (e.id & 1 ? 'e' : 'w') : 's';
                else if (fid === 'shift') pose_ = 'listen';
            }
        }
        let atWork = false;
        if (!moving && (st === EntityState.GATHER || st === EntityState.BUILD)) {
            atWork = !tg || Math.abs(tg.x - e.x) + Math.abs(tg.y - e.y) < 1.8;
        }
        const pose = selectPose({
            hurt: (e.hitFlashTimer ?? 0) > 0,
            state: st,
            restReason: e.memory?.restReason,
            moving,
            atWork,
            act: pose_,
            stride: (e._mvDist ?? 0) * strideFor(look),
            t,
            id: e.id,
            lod: this.lod,
        });
        let kind = null;
        let carry = null;
        let attack = false;
        if (pose.anim === 'work') {
            const tile = tg ? r.world.getTile(Math.floor(tg.x), Math.floor(tg.y)) : null;
            kind = workKindFor(st, tg?.resourceType, tile);
        } else if (pose.anim === 'attack') {
            attack = true;
        } else if ((pose.anim === 'walk' || pose.anim === 'idle') && look.role === 'worker' && look.age !== 'child') {
            carry = carryFor(e.inventory, look.outfit);
        }
        return this._entryCached(e, look, pose.anim, pose.frame, dir, kind, carry, attack);
    }

    _entryCached(e, look, anim, frame, dir, kind, carry, attack) {
        const code = poseCode(anim, frame, dir, kind, carry, attack) * 2 + (this.lod ? 1 : 0);
        if (e._rcode === code && e._rlookUsed === look && e._rgen === this.atlas.generation && e._rent !== undefined) return e._rent;
        // Spread sprite compilation over frames: a burst of new poses (first view of a town, or the
        // atlas refilling after an eviction) would otherwise land in one long frame. Over budget, keep
        // drawing the previous sprite (its page canvas stays valid even after an eviction) and retry
        // next frame without caching the stale result.
        const atlasKey = look.key + '#' + code + (this.lod ? '#lod' : '');
        if (!this.atlas.has(atlasKey)) {
            if (this.builds >= BUILD_BUDGET && e._rent) return e._rent;
            if (this.builds >= BUILD_HARD_CAP) return null;
            this.builds++;
        }
        const entry = this._entry(look, anim, frame, dir, kind, carry, attack, code);
        e._rcode = code;
        e._rlookUsed = look;
        e._rgen = this.atlas.generation;
        e._rent = entry;
        return entry;
    }

    _entry(look, anim, frame, dir, kind, carry, attack, code = null) {
        const c = code ?? poseCode(anim, frame, dir, kind, carry, attack) * 2 + (this.lod ? 1 : 0);
        const key = look.key + '#' + c;
        const build = () => compilePerson(look, { anim, frame, dir, kind, carry, weapon: attack ? look.attackWeapon : look.weapon }, look.base);
        return this.lod ? this.atlas.getLod(key, build) : this.atlas.get(key, build);
    }

    iconEntry(id) {
        let e = this.icons.get(id);
        if (e === undefined || (e && e.gen !== this.atlas.generation)) {
            const ent = this.atlas.get('icon|' + id, () => compileStatusIcon(id));
            e = ent ? { ...ent, gen: this.atlas.generation } : null;
            this.icons.set(id, e);
        }
        return e;
    }

    /** True when the entity needs the callback path (legacy overlays drawn around the sprite). */
    needsOverlays(e, tile, hovered, focused) {
        if (hovered && hovered.id === e.id) return true;
        if (focused && focused.id === e.id) return true;
        if (tile && tile.isWater() && !tile.hasStilts) return true;
        if (e.isFavorite || e.infected || e.isBannerBearer) return true;
        if ((e.poisonTimer ?? 0) > 0 || (e.frozenTimer ?? 0) > 0) return true;
        return Boolean(e.traits && e.traits.length && e.traits.includes('blessed'));
    }

    /**
     * Queues a person into the world pass. Returns true when it was queued as a plain atlas
     * sprite (fast path); false when the caller must queue the callback item (drawBody).
     */
    collect(r, pass, rec, ai, t, hovered, focused) {
        const e = rec.e;
        const ts = r.world.tileSize;
        const wx = Math.round(e.visualX * ts);
        const wy = Math.round(e.visualY * ts);
        const entry = this.prepare(r, e, ai, t);
        const look = e._rlook;
        rec.wx = wx;
        rec.wy = wy;
        rec.bob = 0;
        rec.lift = look.lift;
        rec.pentry = entry;
        const tile = r.world.getTile(Math.floor(e.x), Math.floor(e.y));
        if (this.needsOverlays(e, tile, hovered, focused)) return false;
        const sortY = Math.round(wy);
        if (entry) pass.addSprite(entry, wx, wy, sortY);
        if (this.showIcons) this._queueIcon(pass, e, look, wx, wy, sortY, t);
        return true;
    }

    /** A torch in the free hand of someone walking in the dark. */
    queueTorch(pass, e, wx, wy, t) {
        if (this.lod) return;
        const ic = this.iconEntry((Math.floor(t * 7 + e.id) & 1) ? 'torch' : 'torch2');
        if (ic) pass.addSprite(ic, Math.round(wx + ((e._rdir ?? 'e') === 'w' ? -8 : 3)), Math.round(wy - 3), Math.round(wy) + 1);
    }

    /** Someone inside a building: one "Zzz" drifting over each door with a sleeper behind it. */
    noteIndoors(pass, e, wx, wy, ts, t) {
        if (!this.showIcons || e.memory.restReason !== 'sleep') return;
        const key = Math.floor(wy / ts) * 4096 + Math.floor(wx / ts);
        if (this.sleepers.has(key)) return;
        this.sleepers.add(key);
        const ic = this.iconEntry('sleep');
        if (!ic) return;
        const u = (t * 0.45 + (key % 7) / 7) % 1;
        pass.addSprite(ic, Math.round(wx + 2 + Math.sin(u * 6) * 1.5), Math.round(wy - 17 - u * 8), Math.round(wy) + ts, u < 0.75 ? 0.9 : (1 - u) * 3.6);
    }

    _queueIcon(pass, e, look, wx, wy, sortY, t) {
        const id = statusFor(e) ?? emoteFor(e);
        if (!id) return;
        const ic = this.iconEntry(id);
        if (!ic) return;
        const bob = (Math.floor(t * 2.2 + e.id * 0.37) & 1) ? -1 : 0;
        const rise = id === 'sleep' ? -((Math.floor(t * 3 + e.id) % 3)) : 0;
        pass.addSprite(ic, wx + 3, Math.round(wy - look.top + 2 + bob + rise), sortY);
    }

    /** Callback-path drawing (hover / focus, boats, swimming, status tints, banner). */
    drawBody(r, ctx, rec) {
        const e = rec.e;
        const ai = r._entAi;
        const t = r._entTime;
        const hovered = r._entHovered;
        const focused = r._entFocused;
        const wx = rec.wx;
        const wy = rec.wy;
        const L = rec.lift || 0;
        const onTile = r.world.getTile(Math.floor(e.x), Math.floor(e.y));
        const onBridge = Boolean(onTile && onTile.hasStilts);
        const onWater = Boolean(onTile && onTile.isWater() && !onBridge);
        const isSailing = onWater && e.canSail(ai);
        const isSwimming = onWater && !isSailing;

        const isHovered = hovered && e.id === hovered.id;
        const isFocused = focused && e.id === focused.id;
        if (isHovered || isFocused) {
            const pad = 7;
            const top = 12 + L;
            const pulse = Math.sin(t * 7) > 0;
            ctx.fillStyle = isFocused ? 'rgba(114, 239, 221, 0.16)' : 'rgba(255, 209, 102, 0.16)';
            ctx.fillRect(wx - pad, wy - top, pad * 2, top + 6);
            ctx.fillStyle = isFocused ? (pulse ? '#72efdd' : '#ffd166') : (pulse ? '#ffffff' : '#ffd166');
            ctx.fillRect(wx - pad, wy - top, 4, 1);
            ctx.fillRect(wx - pad, wy - top, 1, 4);
            ctx.fillRect(wx + pad - 4, wy - top, 4, 1);
            ctx.fillRect(wx + pad - 1, wy - top, 1, 4);
            ctx.fillRect(wx - pad, wy + 5, 4, 1);
            ctx.fillRect(wx - pad, wy + 2, 1, 4);
            ctx.fillRect(wx + pad - 4, wy + 5, 4, 1);
            ctx.fillRect(wx + pad - 1, wy + 2, 1, 4);
        }

        if (isSailing) {
            const village = e.villageId !== null ? ai.getVillage(e.villageId) : null;
            const flagColor = village?.color ?? '#ffd166';
            const sailSwell = Math.sin(t * 4 + e.id) > 0 ? 1 : 0;
            ctx.fillStyle = 'rgba(232, 249, 255, 0.55)';
            ctx.fillRect(wx - 9 - sailSwell, wy + 3, 3, 1);
            ctx.fillRect(wx + 6 + sailSwell, wy + 3, 3, 1);
            ctx.fillRect(wx - 7, wy + 5, 14, 1);
            ctx.fillStyle = '#3b2416';
            ctx.fillRect(wx - 7, wy, 14, 5);
            ctx.fillStyle = '#8d5524';
            ctx.fillRect(wx - 6, wy + 1, 12, 3);
            ctx.fillStyle = '#b07d4f';
            ctx.fillRect(wx - 5, wy + 1, 10, 1);
            ctx.fillStyle = '#4a3222';
            ctx.fillRect(wx - 1, wy - 10 - L, 1, 11 + L);
            ctx.fillStyle = '#f8f9fa';
            ctx.fillRect(wx, wy - 9 - L, 4 + sailSwell, 6);
            ctx.fillStyle = '#dee2e6';
            ctx.fillRect(wx + 3 + sailSwell, wy - 8 - L, 1, 4);
            ctx.fillStyle = flagColor;
            ctx.fillRect(wx - 4, wy - 10 - L, 3, 2);
        }

        if (e.isFavorite) {
            ctx.fillStyle = '#ffd166';
            ctx.fillRect(wx - 1, wy - 15 - L, 3, 3);
            ctx.fillStyle = '#fff8dc';
            ctx.fillRect(wx, wy - 14 - L, 1, 1);
        }

        const entry = rec.pentry;
        if (entry) {
            if (isSwimming) {
                // Sunk to the shoulders: clip at the water line
                ctx.save();
                ctx.beginPath();
                ctx.rect(wx - 16, wy - 40, 32, 41);
                ctx.clip();
                drawAtlasSprite(ctx, entry, wx, wy + 6);
                ctx.restore();
            } else {
                drawAtlasSprite(ctx, entry, wx, wy + (isSailing ? -1 : 0));
            }
        }
        if (isSwimming) {
            const rip = Math.sin(t * 6 + e.id) > 0 ? 1 : 0;
            ctx.fillStyle = 'rgba(220, 248, 255, 0.85)';
            ctx.fillRect(wx - 6 - rip, wy + 1, 12 + rip * 2, 1);
            ctx.fillStyle = 'rgba(148, 220, 245, 0.6)';
            ctx.fillRect(wx - 4, wy + 3, 8, 1);
        }

        if (e.infected) {
            ctx.fillStyle = '#9b5de5';
            ctx.fillRect(wx - 1, wy - 15 - L, 3, 2);
        }
        if ((e.poisonTimer ?? 0) > 0) {
            ctx.fillStyle = '#80ed99';
            ctx.fillRect(wx - 4, wy - 10 - L, 2, 2);
        }
        if ((e.frozenTimer ?? 0) > 0) {
            ctx.fillStyle = 'rgba(144, 224, 239, 0.55)';
            ctx.fillRect(wx - 5, wy - 11 - L, 10, 15 + L);
        }
        if (e.traits && e.traits.includes('blessed')) {
            ctx.fillStyle = 'rgba(255, 224, 102, 0.45)';
            ctx.fillRect(wx - 3, wy - 14 - L, 6, 1);
        }
        if (e.isBannerBearer && e.villageId !== null) {
            const bv = ai.getVillage(e.villageId);
            const bw = Math.sin(t * 7 + e.id) > 0 ? 1 : 0;
            ctx.fillStyle = '#e9ecef';
            ctx.fillRect(wx + 4, wy - 17 - L, 1, 16 + L);
            ctx.fillStyle = bv?.color ?? '#ffd166';
            ctx.fillRect(wx + 5, wy - 17 - L + bw, 5, 3);
        }
        if (this.showIcons) {
            const id = statusFor(e) ?? emoteFor(e);
            const ic = id ? this.iconEntry(id) : null;
            if (ic) drawAtlasSprite(ctx, ic, wx + 3, Math.round(wy - e._rlook.top + 2));
        }
    }

    /** UI portrait (inspector avatar): profile idle frame, 2× art pixels, head and torso. */
    drawAvatar(ctx, e, ai, w, h) {
        const look = lookForEntity(e, ai);
        const savedLod = this.lod;
        this.lod = false;
        const entry = this._entry(look, 'idle', 0, 'e', null, null, false);
        this.lod = savedLod;
        this.atlas.flushUploads();
        if (!entry) return;
        const k = 2;
        const C = Math.round(look.top * 2) + FEET_Y; // content rows of the standing figure
        const dx = Math.round(w / 2 - entry.ax * k);
        const dy = Math.round(h * 0.12 - (entry.ay + FEET_Y - C) * k);
        ctx.drawImage(entry.canvas, entry.sx, entry.sy, entry.w, entry.h, dx, dy, entry.w * k, entry.h * k);
    }
}

