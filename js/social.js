/**
 * Daily life: what citizens do between jobs, with each other. Two friends stop for a chat, people sit
 * around the fire when the light goes, children play tag, a crowd cheers a finished house or the
 * festival, a walker pauses to look at the sea or pray at the temple.
 *
 * An activity is an "act" held in the entity's transient memory (never saved):
 *   { kind, pose, left, lookX?, lookY?, scene? }
 * pose / lookX / lookY are what the renderer shows (render/characterSprites.js); memory.emote with
 * memory.emoteLeft is the bubble over the head. A scene is one object shared by everyone in it
 * (a chat, a game of tag); each member runs its own act and leaves the scene when it ends.
 *
 * Acts only live in the IDLE state of people with nothing urgent to do: any threat, order, hunger or
 * bedtime moves the citizen to another state and the act is dropped (Entity._updateCitizenFSM).
 * All choices use the seeded simulation RNG.
 *
 * SocialMethods are mixed into Entity.prototype, SocialAIMethods into AISystem.prototype.
 */
import { simRandom } from './simContext.js';
import { BuildingType, buildingCenter, buildingRingPoint, distToBuilding } from './building.js';
import { isTileWalkable } from './pathfinding.js';
import { TileType } from './config.js';
import { addAffinity, affinityOf } from './mind.js';

const ST_IDLE = 'idle';
/** Night factor of the evening: work winds down and people gather until they go to bed. */
export const EVENING_FROM = 0.5;
export const EVENING_TO = 0.92;
/** How far a citizen looks for someone to talk to (tiles). */
const CHAT_REACH = 6;
/** Two people talking stand this far apart (just outside the separation distance). */
const CHAT_GAP = 1.04;
const CHAT_MIN = 4;
const CHAT_SPAN = 4.5;
const CHAT_MEET_SECONDS = 6;
/** Bond gained by a chat, by an evening together, by a game. */
const AFFINITY_CHAT = 2;
const AFFINITY_EVENING = 2;
/** Seconds before the same person feels like chatting again. */
const SOCIAL_REST = 14;
const PLAY_REACH = 8;
const PLAY_SECONDS = 11;
const PLAY_RADIUS = 5;
/** Children grow bored of the same game. */
const PLAY_REST = 7;
const EVENING_REACH = 22;
const GATHER_SEATS = 14;

/** Where people meet in the evening, best first. */
const EVENING_PLACES = Object.freeze({
    [BuildingType.CAMPFIRE]: 3, [BuildingType.TAVERN]: 3, [BuildingType.AMPHITHEATER]: 2.4, [BuildingType.GRAND_THEATER]: 2.4,
    [BuildingType.ARTISAN_PLAZA]: 2, [BuildingType.MARKET]: 1.6, [BuildingType.WELL]: 1.6, [BuildingType.TOTEM]: 1.6,
    [BuildingType.MONUMENT]: 1.4, [BuildingType.TOWN_HALL]: 1,
});

/** What a visitor does on arriving somewhere: [pose, seconds, emotes]. */
const PLACE_ACTS = Object.freeze({
    [BuildingType.MONUMENT]: ['mourn', 2.6, ['star', 'crown', null]],
    [BuildingType.GOLDEN_MONUMENT]: ['mourn', 2.6, ['star', 'crown', null]],
    [BuildingType.CATHEDRAL]: ['pray', 4, ['star', null]],
    [BuildingType.TEMPLE]: ['pray', 4, ['star', null]],
    [BuildingType.TOTEM]: ['pray', 3.4, ['star', 'paw', null]],
    [BuildingType.LIBRARY]: ['sit', 4.2, ['book', 'ask', null]],
    [BuildingType.OBSERVATORY]: ['listen', 3.4, ['star', 'ask']],
    [BuildingType.TAVERN]: ['sit', 4.4, ['ale', 'laugh', 'bread']],
    [BuildingType.MARKET]: ['talk', 3.2, ['coin', 'bread', 'fish', 'coin']],
    [BuildingType.HARBOR]: ['wave', 2.4, ['fish', 'sun', null]],
    [BuildingType.LIGHTHOUSE]: ['wave', 2.4, ['sun', null]],
    [BuildingType.AMPHITHEATER]: ['cheer', 3, ['note', 'laugh']],
    [BuildingType.BOTANICAL_GARDEN]: ['sit', 4.4, ['sun', 'heart', null]],
    [BuildingType.BRIDGE]: ['listen', 3, ['fish', null]],
});

/** Topics by trade: what a citizen talks shop about. */
const TRADE_TOPIC = Object.freeze({
    farmer: 'grain', fisher: 'fish', miner: 'ore', lumberjack: 'axe', builder: 'hammer', scholar: 'book', healer: 'heart',
    merchant: 'coin', smith: 'hammer', hunter: 'paw',
});

const TAU = Math.PI * 2;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const pick = (list) => list[Math.floor(simRandom() * list.length)];

/** Evening by the sim's clock (the light going, before the deep of the night); mornings do not count. */
export function isEvening(world) {
    const nf = world?.getNightFactor?.() ?? 0;
    if (nf < EVENING_FROM || nf > EVENING_TO) return false;
    return !world.isMorningSide?.();
}

/** True when a town is calm enough for its people to stop and talk. */
export function atPeace(v) {
    return Boolean(v) && v.activeDecree !== 'crisis_defense' && !v.blackboard?.underAttack && !v.activeDefense && !(v.monsterThreatIds?.size > 0);
}

/** What two citizens talk about: the day's worries first, then love, then work, then nothing much. */
export function chatTopic(a, b, v) {
    const r = simRandom();
    if ((a.hunger > 55 || (v?.resources?.food ?? 99) < 6) && r < 0.6) return 'bread';
    if (v?.isAtWar?.() && r < 0.6) return r < 0.4 ? 'sword' : 'shield';
    if ((a.mind?.grief ?? 0) > 0 && r < 0.7) return r < 0.4 ? 'tear' : 'skull';
    if (a.spouseId === b.id) return r < 0.7 ? 'heart' : 'home';
    if (r < 0.12) return 'laugh';
    if (r < 0.2 && (a.loyalty ?? 60) < 30) return 'angry';
    if (r < 0.26) return 'crown';
    if (r < 0.34) return 'coin';
    if (r < 0.42) return 'sun';
    if (r < 0.7) return TRADE_TOPIC[a.profession] ?? (a.role === 'soldier' ? 'sword' : 'chat');
    if (r < 0.78 && affinityOf(a, b.id) >= 15) return 'heart';
    return 'chat';
}

export const SocialMethods = {
    /** Shows an emote bubble for `seconds`. */
    _emote(id, seconds = 1.6) {
        const m = this.memory;
        if (!m || !id) return;
        m.emote = id;
        m.emoteLeft = seconds;
    },

    /** Free to be drawn into something by someone else: idle, unhurried, not already busy. */
    _isSociable() {
        const m = this.memory;
        return Boolean(m) && this.state === ST_IDLE && this.isAlive() && !m.act && !m.session && this.onVesselId == null &&
            this.campaignId == null && !this.infected && (this.role !== 'scout' || this.scoutPhase === 'depart') && m.escortChildId == null && m.holdFromId == null &&
            m.intent !== 'flee_fire' && m.intent !== 'emigrate' && (this.hunger ?? 0) < 68;
    },

    _endAct(rest = 0.3) {
        const m = this.memory;
        const act = m.act;
        if (!act) return;
        m.act = null;
        if (act.scene) act.scene.over = true;
        if (this.state === ST_IDLE) this.stateTimer = Math.max(0, Math.min(this.stateTimer, rest));
    },

    /** A short solo act: a pose held on the spot (the way on is kept and resumed afterwards). */
    _pose(kind, pose, seconds, emote = null, look = null) {
        const act = { kind, pose, left: seconds };
        if (look) {
            act.lookX = look.x;
            act.lookY = look.y;
        }
        this.memory.act = act;
        if (emote) this._emote(emote, Math.min(seconds, 2.2));
        this.stateTimer = Math.max(this.stateTimer, seconds + 0.2);
    },

    /** Runs the current act; true while it lasts (the idle planner waits). */
    _lifeTick(dt, ai, village) {
        const m = this.memory;
        const act = m.act;
        if (!act) return false;
        act.left -= dt;
        if (act.left <= 0 || (village && !atPeace(village) && act.kind !== 'react')) {
            this._endAct();
            return false;
        }
        switch (act.kind) {
            case 'chat': return this._chatTick(dt, ai, village, act);
            case 'evening': return this._eveningTick(dt, ai, village, act);
            case 'tag': return this._tagTick(dt, ai, act);
            default: return true; // a held pose
        }
    },

    // ---- chats -------------------------------------------------------------------------------

    /** Looks for someone near to talk to; true when a chat was struck up. */
    _startChat(ai, village, onlyId = null) {
        let best = null;
        let bestScore = 0;
        ai._forEntitiesInRadius(this.x, this.y, CHAT_REACH, (o) => {
            if (o === this || !o.raceDef.isCivilized || (onlyId !== null && o.id !== onlyId)) return;
            if (o.kingdomIdOf?.(ai) !== this.kingdomIdOf(ai) || o.isChild() !== this.isChild() || !o._isSociable()) return;
            if ((o.memory.socialRest ?? 0) > 0 && o.id !== this.spouseId) return;
            const d = dist(this.x, this.y, o.x, o.y);
            if (d > CHAT_REACH) return;
            const s = 1 + affinityOf(this, o.id) * 0.06 + (o.id === this.spouseId ? 3 : 0) + (CHAT_REACH - d) * 0.35;
            if (s > bestScore) {
                bestScore = s;
                best = o;
            }
        });
        if (!best) return false;
        // Stand side by side facing each other; the near side first.
        const w = ai.world;
        const side = this.x <= best.x ? -1 : 1;
        let spot = null;
        for (const [dx, dy] of [[side, 0], [-side, 0], [side * 0.8, 0.6], [side * 0.8, -0.6]]) {
            const sx = best.x + dx * CHAT_GAP;
            const sy = best.y + dy * CHAT_GAP;
            const t = w.getTile(Math.floor(sx), Math.floor(sy));
            if (t && !t.isWater() && !t.isBurning && isTileWalkable(w, t.x, t.y, this.isFireImmune(), false)) {
                spot = { x: sx, y: sy };
                break;
            }
        }
        if (!spot) return false;
        const scene = { a: this.id, b: best.id, talking: false, turn: simRandom() < 0.5 ? this.id : best.id, turnLeft: 0, topic: 'chat', over: false };
        const long = CHAT_MIN + simRandom() * CHAT_SPAN;
        for (const [e, o] of [[this, best], [best, this]]) {
            e.memory.act = { kind: 'chat', pose: null, left: CHAT_MEET_SECONDS, talk: long, withId: o.id, lookX: o.x, lookY: o.y, scene };
            e.memory.intent = e.spouseId === o.id ? 'family_talk' : 'chat';
            e.memory.intentReason = `Talking with ${o.name}`;
            e.stateTimer = Math.max(e.stateTimer, 1);
        }
        best.path = [];
        this.path = dist(this.x, this.y, spot.x, spot.y) > 0.3 ? [spot] : [];
        this.pathGoal = null;
        return true;
    },

    _chatTick(dt, ai, village, act) {
        const s = act.scene;
        const o = ai.getEntity(act.withId);
        if (s.over || !o || !o.isAlive() || o.state !== ST_IDLE || o.memory.act?.scene !== s) {
            this._endAct();
            return false;
        }
        act.lookX = o.x;
        act.lookY = o.y;
        if (!s.talking) {
            if (this.path.length > 0) this._followPath(dt, ai);
            if (this.path.length === 0 && o.path.length === 0) {
                if (dist(this.x, this.y, o.x, o.y) > 2) {
                    this._endAct(); // the way was blocked
                    return false;
                }
                s.talking = true;
                act.left = act.talk;
                o.memory.act.left = act.talk;
                this._emote(this.spouseId === o.id ? 'heart' : pick(['sun', 'chat', 'laugh']), 1.1);
                act.pose = 'wave';
                o.memory.act.pose = 'wave';
                s.turnLeft = 0.9;
            }
            return true;
        }
        // One of the two keeps the conversation going.
        if (this.id === s.a) {
            s.turnLeft -= dt;
            if (s.turnLeft <= 0) {
                s.turn = s.turn === s.a ? s.b : s.a;
                s.turnLeft = 1.1 + simRandom() * 1.1;
                const [sp, li] = s.turn === this.id ? [this, o] : [o, this];
                sp.memory.act.pose = 'talk';
                li.memory.act.pose = 'listen';
                if (simRandom() < 0.4) s.topic = chatTopic(sp, li, village);
                sp._emote(s.topic === 'chat' && simRandom() < 0.3 ? 'ask' : s.topic, s.turnLeft);
                if (s.topic === 'laugh') li._emote('laugh', 0.9);
                const snd = ai._sfxNear?.(this.x, this.y);
                if (s.topic === 'laugh') snd?.playLaugh?.(sp.gender);
                else snd?.playChatter?.(sp.gender, sp.isChild());
            }
        }
        if (act.left <= dt) {
            // Both say goodbye together.
            s.over = true;
            for (const [e, q] of [[this, o], [o, this]]) {
                addAffinity(e, q.id, AFFINITY_CHAT);
                e.memory.morale = Math.min(100, (e.memory.morale ?? 70) + 5);
                e.memory.socialRest = SOCIAL_REST + simRandom() * SOCIAL_REST;
                e._pose('bye', 'wave', 0.8, null, q);
            }
        }
        return true;
    },

    // ---- evenings ----------------------------------------------------------------------------

    /** Joins the evening crowd at the nearest good place; true when on the way. */
    _startEvening(ai, village) {
        let best = null;
        let bestScore = -Infinity;
        for (const b of village.buildings) {
            const like = EVENING_PLACES[b.type];
            if (!like || !b.constructed || b.ruined) continue;
            const d = distToBuilding(this.x, this.y, b);
            if (d > EVENING_REACH) continue;
            const score = like * 6 - d;
            if (score > bestScore) {
                bestScore = score;
                best = b;
            }
        }
        if (!best) return false;
        const seat = this._freeSeat(ai, best);
        if (!seat || !this._walkTo(ai, seat.x, seat.y)) return false;
        const c = buildingCenter(best);
        this.memory.act = { kind: 'evening', pose: null, left: 26, stay: 7 + simRandom() * 9, there: false, lookX: c.x, lookY: c.y, beat: 0, dancer: false, b: best };
        this.memory.intent = 'evening';
        this.memory.intentReason = best.type === BuildingType.TAVERN ? 'Evening at the tavern' : 'Evening by the fire';
        this.stateTimer = Math.max(this.stateTimer, 1);
        return true;
    },

    /** A free place in the rings around building `b` (two rings, people an arm's length apart). */
    _freeSeat(ai, b) {
        const w = ai.world;
        const first = Math.floor(simRandom() * GATHER_SEATS);
        for (let k = 0; k < GATHER_SEATS * 2; k++) {
            const ring = k < GATHER_SEATS ? 0.75 : 1.8;
            const ang = ((first + k) / GATHER_SEATS) * TAU + (ring > 1 ? TAU / GATHER_SEATS / 2 : 0);
            const p = buildingRingPoint(b, ang, ring);
            const t = w.getTile(Math.floor(p.x), Math.floor(p.y));
            if (!t || t.isWater() || t.isBurning || t.type === TileType.LAVA || !isTileWalkable(w, t.x, t.y, this.isFireImmune(), false)) continue;
            let taken = false;
            ai._forEntitiesInRadius(p.x, p.y, 1, (o) => {
                if (o !== this && o.isAlive() && !o.memory?.indoors && dist(o.x, o.y, p.x, p.y) < 0.95) taken = true;
            });
            if (!taken) return p;
        }
        return null;
    },

    _eveningTick(dt, ai, village, act) {
        if (!act.there) {
            this._followPath(dt, ai);
            if (this.path.length > 0) return true;
            if (distToBuilding(this.x, this.y, act.b) > 3.2) {
                this._endAct();
                return false;
            }
            act.there = true;
            act.left = act.stay;
            act.dancer = simRandom() < (this.personality === 'charismatic' || this.personality === 'brave' ? 0.45 : 0.18);
            act.pose = act.dancer ? 'dance' : 'sit';
            act.beat = 0.6 + simRandom() * 2;
        }
        act.beat -= dt;
        if (act.beat <= 0) {
            act.beat = 2 + simRandom() * 3;
            const r = simRandom();
            const snd = ai._sfxNear?.(this.x, this.y);
            if (act.dancer) this._emote('note', 1.4);
            else if (r < 0.3) {
                this._emote('laugh', 1.3);
                snd?.playLaugh?.(this.gender);
            } else if (r < 0.55) this._emote(act.b.type === BuildingType.TAVERN || simRandom() < 0.4 ? 'ale' : 'bread', 1.4);
            else if (r < 0.75) {
                this._emote(chatTopic(this, this, village), 1.4);
                snd?.playChatter?.(this.gender, this.isChild());
            }
        }
        if (act.left <= dt) {
            // The company of the evening is remembered.
            let near = null;
            ai._forEntitiesInRadius(this.x, this.y, 2.4, (o) => {
                if (near === null && o !== this && o.memory?.act?.kind === 'evening' && o.memory.act.there) near = o;
            });
            if (near) {
                addAffinity(this, near.id, AFFINITY_EVENING);
                addAffinity(near, this.id, AFFINITY_EVENING);
            }
            this.memory.morale = Math.min(100, (this.memory.morale ?? 70) + 6);
            this.memory.socialRest = SOCIAL_REST;
        }
        return true;
    },

    // ---- children ----------------------------------------------------------------------------

    /** A game of tag with the nearest child free to play. */
    _startTag(ai) {
        let mate = null;
        let bestD = PLAY_REACH;
        ai._forEntitiesInRadius(this.x, this.y, PLAY_REACH, (o) => {
            if (o === this || !o.raceDef.isCivilized || !o.isChild() || !o._isSociable() || (o.memory.socialRest ?? 0) > 0) return;
            if (o.kingdomIdOf(ai) !== this.kingdomIdOf(ai)) return;
            const d = dist(this.x, this.y, o.x, o.y);
            if (d < bestD) {
                bestD = d;
                mate = o;
            }
        });
        if (!mate) return false;
        const scene = { it: this.id, x: (this.x + mate.x) / 2, y: (this.y + mate.y) / 2, pause: 0, over: false };
        const left = PLAY_SECONDS * (0.7 + simRandom() * 0.6);
        for (const [e, o] of [[this, mate], [mate, this]]) {
            e.memory.act = { kind: 'tag', pose: null, left, withId: o.id, scene, hop: 0 };
            e.memory.intent = 'play';
            e.memory.intentReason = `Playing tag with ${o.name}`;
            e.path = [];
            e.pathGoal = null;
            e.stateTimer = Math.max(e.stateTimer, 1);
        }
        this._emote('ball', 1.2);
        return true;
    },

    _tagTick(dt, ai, act) {
        const s = act.scene;
        const o = ai.getEntity(act.withId);
        if (s.over || !o || !o.isAlive() || o.memory.act?.scene !== s) {
            this._endAct();
            this.memory.socialRest = PLAY_REST;
            return false;
        }
        if (act.left <= dt) {
            this.memory.socialRest = PLAY_REST + simRandom() * PLAY_REST;
            addAffinity(this, o.id, AFFINITY_CHAT);
        }
        const d = dist(this.x, this.y, o.x, o.y);
        const chasing = s.it === this.id;
        if (s.pause > 0) {
            // Caught: both catch their breath, laughing.
            if (chasing) s.pause -= dt;
            act.lookX = o.x;
            act.lookY = o.y;
            return true;
        }
        act.pose = null;
        if (chasing) {
            if (d < 1.05) {
                s.it = o.id;
                s.pause = 0.8;
                act.pose = 'cheer';
                o.memory.act.pose = 'listen';
                this._emote('laugh', 0.9);
                this.path = [];
                o.path = [];
                ai._sfxNear?.(this.x, this.y)?.playChildLaugh?.();
                return true;
            }
            const goal = { x: o.x, y: o.y };
            if (isTileWalkable(ai.world, Math.floor(goal.x), Math.floor(goal.y), this.isFireImmune(), false)) this.path = [goal];
            this._followPath(dt, ai);
            return true;
        }
        // Runs from whoever is "it", doubling back at the edge of the playground.
        if (this.path.length === 0 || d < 1.6) {
            act.hop -= dt;
            if (this.path.length === 0 || act.hop <= 0) {
                act.hop = 0.5;
                let best = null;
                let bestScore = -Infinity;
                for (let k = 0; k < 5; k++) {
                    const ang = Math.atan2(this.y - o.y, this.x - o.x) + (simRandom() - 0.5) * 2.6;
                    const gx = this.x + Math.cos(ang) * 2.6;
                    const gy = this.y + Math.sin(ang) * 2.6;
                    const t = ai.world.getTile(Math.floor(gx), Math.floor(gy));
                    if (!t || t.isWater() || t.isBurning || !isTileWalkable(ai.world, t.x, t.y, this.isFireImmune(), false)) continue;
                    const score = dist(gx, gy, o.x, o.y) - Math.max(0, dist(gx, gy, s.x, s.y) - PLAY_RADIUS) * 2;
                    if (score > bestScore) {
                        bestScore = score;
                        best = { x: gx, y: gy };
                    }
                }
                if (best) this.path = [best];
            }
        }
        this._followPath(dt, ai);
        return true;
    },

    // ---- choosing ----------------------------------------------------------------------------

    /**
     * Joins the evening crowd once the day's work is over. Returns true when an act was started.
     */
    _lifeChoose(ai, village) {
        if (!village || !atPeace(village) || !this._isSociable()) return false;
        return isEvening(ai.world) && !village.isAtWar() && simRandom() < 0.7 && this._startEvening(ai, village);
    },

    /** A chat in place of a stroll: company is taken out of people's leisure, not out of their work. */
    _chatChoose(ai, village) {
        const m = this.memory;
        if ((m.socialRest ?? 0) > 0 || !atPeace(village) || !this._isSociable()) return false;
        const p = this.personality;
        const chatty = p === 'charismatic' || p === 'kind' ? 0.7 : p === 'coward' || p === 'mystic' ? 0.35 : 0.5;
        return simRandom() < chatty && this._startChat(ai, village);
    },

    /** End of a stroll or an errand: do something at the place instead of standing there. */
    _lifeArrive(ai, village) {
        const m = this.memory;
        if (m.act || !village || !atPeace(village)) return;
        const visit = m.visit;
        m.visit = null;
        switch (m.intent) {
            case 'cultural_visit':
            case 'trade_stroll': {
                const def = PLACE_ACTS[visit?.type];
                if (def) this._pose('visit', def[0], def[1] * (0.8 + simRandom() * 0.5), pick(def[2]), visit);
                return;
            }
            case 'family_walk':
                if (this.spouseId !== null && this._startChat(ai, village, this.spouseId)) return;
                this._pose('rest', 'sit', 2.4 + simRandom() * 2, 'heart');
                return;
            case 'stroll_nature': {
                const r = simRandom();
                if (r < 0.34) this._pose('rest', 'sit', 2.6 + simRandom() * 2.6, simRandom() < 0.4 ? pick(['sun', 'note', 'star']) : null);
                else if (r < 0.48) this._pose('rest', 'stretch', 1.4);
                else if (r < 0.62) this._startChat(ai, village);
                return;
            }
            case 'frontier_walk':
            case 'patrol':
                if (simRandom() < 0.25) this._pose('watch', 'listen', 1.6, simRandom() < 0.3 ? 'ask' : null);
                return;
            case 'study':
                this._pose('study', 'sit', 2.4 + simRandom() * 1.6, simRandom() < 0.5 ? 'book' : null, visit);
                return;
            case 'sing':
                this._pose('sing', 'dance', 2.8 + simRandom() * 1.4, 'note');
                return;
            case 'herd':
                this._pose('herd', 'wave', 1.6, 'paw');
                return;
            case 'replant':
                this._pose('plant', 'pray', 1.4, 'grain');
                return;
            case 'royal_tour':
                // The ruler greets the people, who cheer.
                this._pose('tour', 'wave', 2.2, 'crown');
                ai.crowdReact?.(this.x, this.y, 4.5, 'cheer', { emote: 'crown', chance: 0.5, exceptId: this.id, kingdomId: village.kingdomId });
                return;
            default:
        }
    },

    /** Kingdom of this citizen's town (null for the homeless). */
    kingdomIdOf(ai) {
        return this.villageId !== null ? ai.getVillage(this.villageId)?.kingdomId ?? null : null;
    },

    /** Timers of the social memory, once per update. */
    _lifeClock(dt) {
        const m = this.memory;
        if (m.emoteLeft > 0) m.emoteLeft -= dt;
        if (m.socialRest > 0) m.socialRest -= dt;
    },
};

/** How a crowd shows what it feels: [pose, seconds, emotes]. */
const REACTIONS = Object.freeze({
    cheer: ['cheer', 1.8, ['laugh', 'star', null]],
    dance: ['dance', 7, ['note', 'laugh', 'ale']],
    mourn: ['mourn', 3.6, ['tear', 'tear', null]],
    alarm: [null, 1, ['alert']],
});

export const SocialAIMethods = {
    /** Audio placed at a tile, or null when headless. */
    _sfxNear(x, y) {
        const a = this.audio;
        return a?.at ? a.at(x * this.world.tileSize, y * this.world.tileSize) : a ?? null;
    },

    /**
     * People around tile (x, y) react to what just happened there: those who are idle or walking
     * stop for a moment to cheer, dance or mourn, looking at it.
     * opts: { emote, chance = 0.85, kingdomId, villageId, exceptId, seconds }
     */
    crowdReact(x, y, radius, kind, opts = {}) {
        const R = REACTIONS[kind];
        if (!R) return 0;
        let n = 0;
        this._forEntitiesInRadius(x, y, radius, (o) => {
            if (!o.raceDef.isCivilized || o.id === opts.exceptId || !o.isAlive()) return;
            if (dist(o.x, o.y, x, y) > radius) return;
            if (opts.villageId != null && o.villageId !== opts.villageId) return;
            if (opts.kingdomId != null && o.kingdomIdOf(this) !== opts.kingdomId) return;
            if (!o._isSociable() || simRandom() > (opts.chance ?? 0.85)) return;
            const seconds = (opts.seconds ?? R[1]) * (0.75 + simRandom() * 0.5);
            o._pose('react', R[0], seconds, opts.emote ?? pick(R[2]), { x, y });
            n++;
        });
        return n;
    },
};
