/**
 * Creature + vessel sprite drawing for the renderer (Phase 4).
 *
 * - Picks the facing (s / n / e / w) from the movement vector, the animation (idle / move / attack)
 *   from the entity state and the frame from the clock; compiles lazily into the world atlas.
 * - Keeps a short-lived corpse list so a creature that dies plays its death frames (stagger, fall,
 *   fade) in the y-sorted world pass instead of vanishing.
 * - Vessels: one atlas sprite per (class, race, kingdom colour, crew count, frame, facing).
 *
 * Pure helpers (pickCreatureView, creatureAnim, animFrame, deathFrame) are unit-tested in Node.
 */

import { spriteKey } from '../art/spriteAtlas.js';
import { compileSprite } from '../art/spriteCompiler.js';
import { SPECIES, CREATURE_IDS, ANIM_FRAMES, creatureDef, frameCount } from '../art/sprites/creatures.js';
import { isWalking } from './motion.js';
import { HABITAT } from '../race.js';
import { VESSEL_CLASSES, vesselClassOf, vesselDef } from '../art/sprites/vessels.js';

const VIEW_IDX = { s: 0, n: 1, e: 2, w: 3 };
const ANIM_IDX = { idle: 0, move: 1, attack: 2, death: 3 };
const RACE_IDX = Object.fromEntries(CREATURE_IDS.map((id, i) => [id, i]));

/** Frames per second per animation (giants move slower and heavier). */
const RATES = {
    small: { idle: 2.4, move: 9, attack: 8 },
    medium: { idle: 2, move: 8, attack: 7 },
    large: { idle: 1.6, move: 6.5, attack: 6 },
    giant: { idle: 3, move: 4.5, attack: 5 },
};

export const DEATH_DURATION = 0.95;

/**
 * Facing from a movement vector (world units, +y = down / toward the viewer). Mostly-vertical
 * motion faces the viewer ('s') or away ('n'); otherwise sideways. No motion keeps the previous
 * view (side views follow the sim's left/right `facing`).
 */
export function pickCreatureView(dx, dy, prev = 's', facing = 1) {
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax < 0.02 && ay < 0.02) {
        if (prev === 'e' || prev === 'w') return facing < 0 ? 'w' : 'e';
        return prev || 's';
    }
    if (ay > ax * 1.3) return dy > 0 ? 's' : 'n';
    return dx > 0 ? 'e' : 'w';
}

/** Animation for an entity's state flags. */
export function creatureAnim(moving, fighting) {
    if (fighting) return 'attack';
    return moving ? 'move' : 'idle';
}

/** Frame index for (species, animation) at time t; `seed` de-synchronises individuals. */
export function animFrame(raceId, anim, t, seed = 0) {
    const sp = SPECIES[raceId];
    if (!sp) return 0;
    const n = ANIM_FRAMES[sp.cls][anim] ?? 1;
    const rate = RATES[sp.cls][anim] ?? 4;
    return Math.floor(t * rate + seed * 0.618) % n;
}

/** Leg frame of a walking creature after `walked` tiles (the clock rate at a normal pace of 2 tiles/s). */
export function strideFrame(raceId, walked, seed = 0) {
    return animFrame(raceId, 'move', walked / 2, seed);
}

/** Death frame (0 stagger, 1 fallen, 2 fading) and alpha for an age in seconds; null when done. */
export function deathFrame(age) {
    if (age < 0 || age >= DEATH_DURATION) return null;
    if (age < 0.18) return { frame: 0, alpha: 1 };
    if (age < 0.5) return { frame: 1, alpha: 1 };
    return { frame: 2, alpha: Math.max(0, 1 - (age - 0.5) / (DEATH_DURATION - 0.5)) };
}

/** Whitened copy of compiled pixels (hit flash); the ink outline stays dark. */
function whiten(px) {
    const d = new Uint8ClampedArray(px.data);
    for (let i = 0; i < d.length; i += 4) {
        if (!d[i + 3]) continue;
        if (d[i] === 0x2b && d[i + 1] === 0x1d && d[i + 2] === 0x14) continue;
        d[i] = 255 - (255 - d[i]) * 0.25;
        d[i + 1] = 255 - (255 - d[i + 1]) * 0.25;
        d[i + 2] = 255 - (255 - d[i + 2]) * 0.25;
    }
    return { ...px, data: d };
}

export class CreatureSprites {
    constructor(atlas) {
        this.atlas = atlas;
        this.cache = new Map();
        this.vcache = new Map();
        this.gen = atlas.generation;
        this.seen = new Map();
        this.prevSeen = new Map();
        this.corpses = [];
        this.boxes = new Map();
    }

    static has(raceId) {
        return Object.prototype.hasOwnProperty.call(SPECIES, raceId);
    }

    _sync() {
        if (this.gen !== this.atlas.generation) {
            this.cache.clear();
            this.vcache.clear();
            this.gen = this.atlas.generation;
        }
    }

    /** Atlas entry for one creature frame (lazy). */
    entry(raceId, view, anim, frame, lod = false, hit = false) {
        this._sync();
        const flip = view === 'w';
        const v = flip ? 'e' : view;
        const code = ((((((RACE_IDX[raceId] * 4 + VIEW_IDX[v]) * 4 + ANIM_IDX[anim]) * 4 + frame) * 2 + (flip ? 1 : 0)) * 2 + (hit ? 1 : 0)) * 2) + (lod ? 1 : 0);
        let e = this.cache.get(code);
        if (e !== undefined) return e;
        const key = spriteKey('creature', raceId, '', '', frame, `${view}:${anim}${hit ? ':hit' : ''}`);
        const build = () => {
            const px = compileSprite(creatureDef(raceId, v, anim, frame), { flip });
            return hit ? whiten(px) : px;
        };
        e = lod ? this.atlas.getLod(key, build) : this.atlas.get(key, build);
        this.cache.set(code, e);
        return e;
    }

    /** Half-extent / top of a species' side sprite in world units (hover box). */
    box(raceId) {
        let b = this.boxes.get(raceId);
        if (b) return b;
        const def = creatureDef(raceId, 'e', 'idle', 0);
        const L = def.layers[0];
        const w = L ? L.rows[0].length : 16;
        const top = L ? -L.oy : 16;
        b = { pad: Math.max(7, Math.ceil(Math.max(-L.ox, L.ox + w) * 0.5) + 2), top: Math.max(11, Math.ceil(top * 0.5) + 2) };
        this.boxes.set(raceId, b);
        return b;
    }

    /**
     * Draws one creature at (wx, wy) (feet). Returns false when the race has no sprite.
     * lod: use the half-resolution box-filtered version (zoomed out).
     */
    draw(ctx, e, wx, wy, t, lod, fighting) {
        const race = e.race;
        if (!CreatureSprites.has(race)) return false;
        const moving = isWalking(e);
        let view;
        // Sea creatures surface sideways; fighters face their target (the sim's left/right facing)
        if (fighting || SPECIES[race].water) view = (e.facing ?? 1) < 0 ? 'w' : 'e';
        else if (moving) view = pickCreatureView(e._mvDx, e._mvDy, e._cView, e.facing ?? 1);
        else view = pickCreatureView(0, 0, e._cView, e.facing ?? 1);
        e._cView = view;
        const anim = creatureAnim(moving, fighting);
        // Walkers move their legs with the ground they cover; swimmers and flyers beat on the clock.
        const frame = anim === 'move' && !SPECIES[race].water && e.habitat !== HABITAT.FLYING
            ? strideFrame(race, e._mvDist ?? 0, e.id ?? 0)
            : animFrame(race, anim, t, e.id ?? 0);
        const hit = (e.hitFlashTimer ?? 0) > 0;
        const ent = this.entry(race, view, anim, frame, lod, hit);
        this.seen.set(e.id, e);
        if (!ent) return true;
        const s = ent.scale * (e.isChild?.() ? 0.72 : 1);
        ctx.drawImage(ent.canvas, ent.sx, ent.sy, ent.w, ent.h, wx - ent.ax * s, wy - ent.ay * s, ent.w * s, ent.h * s);
        return true;
    }

    /**
     * Turns creatures drawn last frame that have since died into corpses and queues every live
     * corpse into the world pass (call once per frame, before the pass is flushed).
     */
    collectCorpses(pass, t, ts, lod, bounds) {
        for (const e of this.prevSeen.values()) {
            if (e.dead && !e._corpse && this.corpses.length < 64) {
                e._corpse = true;
                this.corpses.push({ race: e.race, x: (e.visualX ?? e.x) * ts, y: (e.visualY ?? e.y) * ts, view: (e.facing ?? 1) < 0 ? 'w' : 'e', t0: t, child: e.isChild?.() ?? false });
            }
        }
        const swap = this.prevSeen;
        this.prevSeen = this.seen;
        this.seen = swap;
        this.seen.clear();
        let w = 0;
        for (let i = 0; i < this.corpses.length; i++) {
            const c = this.corpses[i];
            const d = deathFrame(t - c.t0);
            if (!d) continue;
            this.corpses[w++] = c;
            if (bounds && (c.x < bounds.left - 64 || c.x > bounds.right + 64 || c.y < bounds.top - 32 || c.y > bounds.bottom + 96)) continue;
            const ent = this.entry(c.race, c.view, 'death', Math.min(d.frame, frameCount(c.race, 'death') - 1), lod, false);
            pass.addSprite(ent, Math.round(c.x), Math.round(c.y), Math.round(c.y), d.alpha);
        }
        this.corpses.length = w;
    }

    /** Portrait for the inspector avatar canvas: the front view scaled to fit. */
    drawAvatar(actx, e, w, h) {
        if (!CreatureSprites.has(e.race)) return false;
        const c = this.entry(e.race, 's', 'idle', 0);
        if (!c) return false;
        const k = Math.max(1, Math.floor(Math.min((w - 8) / c.w, (h - 8) / c.h)));
        const dw = c.w * k, dh = c.h * k;
        actx.drawImage(c.canvas, c.sx, c.sy, c.w, c.h, Math.round((w - dw) / 2), Math.round((h - dh) / 2), dw, dh);
        return true;
    }

    // --- vessels ---------------------------------------------------------------------------------

    /** Atlas entry for a vessel (class from s.kind, race hull colours, kingdom colour, crew on deck). */
    vesselEntry(s, kingdom, t, lod) {
        this._sync();
        const cls = vesselClassOf(s.kind, s.isLarge);
        const spec = VESSEL_CLASSES[cls];
        const crewN = Math.min(spec.crew, s.passengers?.length ?? 0);
        const frame = Math.floor(t * 1.6 + (s.id ?? 0) * 0.37) % spec.frames;
        const facing = (s.facing ?? 1) < 0 ? -1 : 1;
        const withCatch = cls === 'fishing' && s.state === 'returning';
        const key = spriteKey('vessel', s.race, cls, kingdom ?? '', frame, `${crewN}:${facing}:${withCatch ? 1 : 0}`);
        const ck = lod ? key + '#lod' : key;
        let e = this.vcache.get(ck);
        if (e !== undefined) return e;
        const build = () => compileSprite(vesselDef(cls, s.race, kingdom, crewN, frame, withCatch), { flip: facing < 0 });
        e = lod ? this.atlas.getLod(key, build) : this.atlas.get(key, build);
        if (this.vcache.size > 4000) this.vcache.clear();
        this.vcache.set(ck, e);
        return e;
    }
}

/** Half length (world units) of a vessel's hull, for culling / wake placement. */
export function vesselHalfLength(s) {
    const cls = vesselClassOf(s.kind, s.isLarge);
    return VESSEL_CLASSES[cls].tiles * 8;
}
