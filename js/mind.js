/**
 * civ-intel T6: citizens with minds of their own.
 *
 * - Loyalty (0–100, one byte) to the ruler and town, updated once per mind window (MIND_WINDOW
 *   seconds, the RL decision cadence) toward a target set by how the decree sits with the citizen's
 *   personality, hunger, the tax rate, the ruler's rating and occupation unrest; kin killed in war
 *   (grief) and festivals (joy) move it at once. Low loyalty sharpens defiance (rlBrain
 *   defianceChance), makes citizens emigrate to a friendlier town of their race, picks rebels, the
 *   uprising's people, colonists and backs coups.
 * - Personal goals (`e.goal = { kind, progress[, target] }`, progress 0..1), formed in adulthood from
 *   personality, skills and era (GOAL_ERA: survival from T1, careers from T3, politics from T5),
 *   advanced by the work itself (_goalAct) and pursued under SELF_PURSUIT through job claims
 *   (GOAL_JOB_KINDS). Completion pays an intrinsic reward; notable ones are announced.
 * - Social memory: a fixed ring of AFFINITY_SLOTS bonds `[entityId, affinity]` fed by shared work,
 *   kinship and fighting side by side; marriages follow it; parents escort their children to shelter.
 * - Opinion (T5+): a wise malcontent protests a decree that ignores the town's needs.
 *
 * MindMethods are mixed into Entity.prototype (entity.js), MindAIMethods into AISystem.prototype.
 */
import { simRandom } from './simContext.js';
import { decreeClash, LOYALTY_DEFAULT } from './rlBrain.js';
import { governmentOf } from './statecraft.js';
import { TileType } from './config.js';

// Entity FSM states (mirrors EntityState in entity.js, which imports this module).
const ST = Object.freeze({ IDLE: 'idle', GATHER: 'gather', BUILD: 'build', REST: 'rest', DEFEND: 'defend' });

// ---- loyalty
/** Seconds between two mind windows of a citizen (within the RL window range of 3–5 s). */
export const MIND_WINDOW = 4;
/** Share of the gap to the target loyalty closed per window. */
export const LOYALTY_RATE = 0.15;
export const LOYALTY_BASE = 60;
/** Personal leanings: the dutiful are steadier subjects, the ambitious and suspicious less so. */
const PERSONALITY_LOYALTY = Object.freeze({
    guardian: 10, diligent: 5, kind: 5, charismatic: 5, pacifist: 0, mystic: 0, scholar: 0, brave: 0,
    coward: 0, berserker: -5, explorer: -5, lazy: -5, greedy: -5, cruel: -5, paranoid: -8, ambitious: -10,
});
export const LOYALTY_DECREE_CLASH = 25;
export const LOYALTY_HUNGER_FROM = 50;
export const LOYALTY_PER_HUNGER = 0.5;
export const LOYALTY_HIGH_TAX = 12;
export const LOYALTY_LOW_TAX = 6;
export const LOYALTY_PER_RATING = 3;
export const LOYALTY_PER_UNREST = 0.4;
export const LOYALTY_OCCUPIER = 10;
/** Loyalty lost at once per kin killed in war; gained per festival. */
export const KIN_WAR_GRIEF = 15;
export const FESTIVAL_JOY = 8;
/** Loyalty of the people of a conquered town toward their new masters. */
export const LOYALTY_CONQUERED = 20;
/** Below LOYALTY_REBEL a citizen joins an uprising and backs a coup; below LOYALTY_EMIGRATE it may leave. */
export const LOYALTY_REBEL = 45;
export const LOYALTY_EMIGRATE = 20;
export const EMIGRATE_CHANCE = 0.08;
export const EMIGRATE_RANGE = 64;
/** A destination must be this much more stable than home. */
export const EMIGRATE_STABILITY_GAP = 10;
/** Loyalty of a newcomer to its new town. */
export const LOYALTY_NEWCOMER = LOYALTY_DEFAULT - 5;
// ---- opinion
export const LOYALTY_PROTEST = 40;
export const PROTEST_WISDOM = 7;
export const PROTEST_CHANCE = 0.25;
export const PROTEST_STABILITY = 3;
/** One protest per town per this many AI ticks (20 per second). */
export const PROTEST_COOLDOWN_TICKS = 20 * 60;
/** A would-be founder of a crowded town calls an expedition at most once per colonizing period (12 s). */
export const COLONY_CALL_TICKS = 20 * 12;
// ---- goals
export const GOAL_KINDS = Object.freeze(['provide', 'family', 'avenge', 'explore', 'master', 'relic', 'found_colony', 'rise', 'throne']);
/** First era each goal can be formed in: survival from T1, careers from T3, politics from T5. */
export const GOAL_ERA = Object.freeze({ provide: 1, family: 1, avenge: 1, explore: 2, master: 3, relic: 3, found_colony: 3, rise: 5, throne: 5 });
const GATHER_KINDS = Object.freeze(['forage_food', 'farm', 'fish', 'hunt_game', 'chop_wood', 'quarry', 'mine_ore']);
/**
 * Task-board kinds a goal is pursued through under SELF_PURSUIT. Mastery is pursued through the
 * citizen's own trade (PROFESSION_JOB_KINDS), else any work; a goal missing here (explore, family) or
 * with no such job on the board is pursued on the citizen's own (see _pursueGoalAlone).
 */
export const GOAL_JOB_KINDS = Object.freeze({
    provide: GATHER_KINDS,
    relic: Object.freeze(['smith', 'mine_ore']),
    found_colony: GATHER_KINDS,
    avenge: Object.freeze(['patrol']),
    rise: Object.freeze(['build', 'rebuild_ruin', 'study', 'heal']),
    throne: Object.freeze(['patrol', 'build', 'study']),
});
/** The task-board kinds of each trade (the same preferences the task board dispatch uses). */
export const PROFESSION_JOB_KINDS = Object.freeze({
    builder: ['build', 'rebuild_ruin', 'firefight'],
    farmer: ['farm', 'forage_food'],
    lumberjack: ['replant_tree', 'chop_wood', 'hunt_game', 'build'],
    miner: ['mine_ore', 'quarry', 'smith', 'chop_wood'],
    fisher: ['fish', 'forage_food'],
    herder: ['tend_corral', 'hunt_game', 'farm', 'forage_food'],
    scholar: ['study'],
    scout: ['patrol'],
    soldier: ['patrol'],
    healer: ['heal'],
});
/** Goals any work on the board serves when none of their own kinds is open (skill and service grow with work). */
const ANY_WORK_GOALS = new Set(['master', 'rise', 'throne']);
/** Goals served by gathering on one's own when the board has nothing for them. */
const SELF_GATHER_GOALS = new Set(['provide', 'found_colony']);
/** Notable completions announced to the player. */
export const GOAL_EVENTS = Object.freeze({
    master: 'event.goalMaster', relic: 'event.goalRelic', found_colony: 'event.goalColony', rise: 'event.goalNoble',
    throne: 'event.goalThrone', avenge: 'event.goalAvenged', explore: 'event.goalExplorer',
});
/** Goals completed elsewhere (by founding a colony, by being crowned), not on reaching progress 1. */
const GOAL_DONE_ELSEWHERE = new Set(['found_colony', 'throne']);
export const GOAL_FORM_CHANCE = 0.35;
/** Windows without a goal after one is fulfilled or given up. */
export const GOAL_REST = 2;
/** Windows a goal is kept while still under half done. */
export const GOAL_PATIENCE = 90;
export const GOAL_DONE_LOYALTY = 5;
/** Intrinsic reward (rlBrain reward scale) of fulfilling a goal, and of a self_pursuit window that advanced it. */
export const GOAL_DONE_REWARD = 1;
export const GOAL_STEP_REWARD = 0.2;
const FAR_SPOT_STEP = 4;
/** An explorer's far spot lies beyond the urban radius by this much. */
const FAR_SPOT_MARGIN = 2;
const NON_FOOD = new Set(['wood', 'stone', 'iron', 'gold', 'crystal', 'herb']);
// ---- social memory
export const AFFINITY_SLOTS = 4;
export const AFFINITY_MAX = 100;
export const AFFINITY_WORK = 3;
export const AFFINITY_COMBAT = 6;
export const AFFINITY_MARRIAGE = 30;
export const AFFINITY_KIN = 40;
const COMPANY_RADIUS = 2.5;
// ---- escort
export const ESCORT_CALL_RADIUS = 12;
export const ESCORT_SECONDS = 8;
const ESCORT_REACH = 1.6;

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

/** The citizen's loyalty, or the default for one that has none yet. */
export const loyaltyOf = (e) => (Number.isFinite(e?.loyalty) ? e.loyalty : LOYALTY_DEFAULT);

/** Loyalty citizen `e` drifts toward in town `v` (0–100); a ruler is loyal to itself. */
export function loyaltyTarget(e, v) {
    if (!v || e.role === 'leader') return 100;
    let t = LOYALTY_BASE + (PERSONALITY_LOYALTY[e.personality] ?? 0);
    t -= LOYALTY_DECREE_CLASH * decreeClash(e.personality, v.activeDecree);
    t -= Math.max(0, (e.hunger ?? 0) - LOYALTY_HUNGER_FROM) * LOYALTY_PER_HUNGER;
    if (v.taxRate === 'high') t -= LOYALTY_HIGH_TAX / (governmentOf(v.government).taxTolerance || 1);
    else if (v.taxRate === 'low') t += LOYALTY_LOW_TAX;
    t += ((v.leaderRating ?? 5.5) - 5.5) * LOYALTY_PER_RATING;
    // The captor's own men do not share the grievance of the people they hold down.
    if (e.occupierKingdomId != null && e.occupierKingdomId === v.kingdomId) t += LOYALTY_OCCUPIER;
    else t -= (v.unrest ?? 0) * LOYALTY_PER_UNREST;
    return clamp(t, 0, 100);
}

/** Weight of each goal kind for citizen `e` of town `v` at `era` (0: not open to it). */
export function goalWeights(e, v, era) {
    const p = e.personality;
    const out = {};
    const open = (k) => era >= GOAL_ERA[k];
    const late = era >= 3;
    out.provide = (1 + (p === 'diligent' ? 1 : 0) + (p === 'greedy' ? 0.5 : 0)) * (late ? 0.3 : 1);
    out.family = e.spouseId == null && !e.isElder?.() ? (1 + (p === 'kind' ? 1 : 0)) * (late ? 0.5 : 1) : 0;
    out.avenge = 0; // sworn when kin fall in war, never chosen
    out.explore = open('explore') ? 0.3 + (p === 'explorer' ? 3 : 0) + (p === 'brave' ? 0.5 : 0) + (e.role === 'scout' ? 2 : 0) : 0;
    out.master = open('master') && (e.skillLevel ?? 1) < 5 ? 1.5 + (p === 'diligent' ? 1 : 0) + ((e.skillLevel ?? 1) >= 3 ? 1 : 0) : 0;
    out.relic = open('relic') && !e.relic && (e.skillLevel ?? 1) >= 2
        ? 0.4 + (p === 'greedy' ? 0.6 : 0) + (e.profession === 'miner' ? 0.6 : 0) + ((e.skillLevel ?? 1) >= 3 ? 0.6 : 0) : 0;
    out.found_colony = open('found_colony') && e.role !== 'leader'
        ? 0.3 + (p === 'explorer' ? 1.5 : 0) + (p === 'ambitious' ? 0.5 : 0) + (isCrowded(v) ? 1.5 : 0) : 0;
    const highborn = e.caste === 'noble' || e.caste === 'leader' || e.role === 'leader';
    out.rise = open('rise') && !highborn
        ? 0.5 + (p === 'ambitious' ? 2 : 0) + (p === 'charismatic' ? 1.5 : 0) + ((e.leaderStats?.wisdom ?? 0) >= 7 ? 0.5 : 0) : 0;
    out.throne = open('throne') && e.caste === 'noble' && e.role !== 'leader'
        ? 0.3 + (p === 'ambitious' ? 3 : 0) + ((e.leaderStats?.warfare ?? 0) >= 7 ? 0.5 : 0) : 0;
    return out;
}

/** A town at (or within two of) its housing cap. */
export function isCrowded(v) {
    return (v?.population ?? 0) >= (v?.maxPop ?? Infinity) - 2;
}

/** Close kin, never to be wed: parent and child, or siblings (a shared parent). */
export function isKin(a, b) {
    const pa = a.parentIds ?? [];
    const pb = b.parentIds ?? [];
    if (pa.includes(b.id) || pb.includes(a.id)) return true;
    for (const id of pa) if (id != null && pb.includes(id)) return true;
    return false;
}

/** Bond of `e` to entity `id` (0 when not in its ring). */
export function affinityOf(e, id) {
    const ring = e?.affinity;
    if (!ring) return 0;
    for (let i = 0; i < ring.length; i++) if (ring[i][0] === id) return ring[i][1];
    return 0;
}

/**
 * Strengthens `e`'s bond to entity `id` by `delta` (capped at AFFINITY_MAX). A newcomer to a full
 * ring takes the place of the weakest bond if it is stronger.
 */
export function addAffinity(e, id, delta) {
    if (!e || id == null || id === e.id || !(delta > 0)) return;
    const ring = (e.affinity ||= []);
    for (let i = 0; i < ring.length; i++) {
        if (ring[i][0] === id) {
            ring[i][1] = Math.min(AFFINITY_MAX, Math.round(ring[i][1] + delta));
            return;
        }
    }
    const a = Math.min(AFFINITY_MAX, Math.round(delta));
    if (ring.length < AFFINITY_SLOTS) {
        ring.push([id, a]);
        return;
    }
    let weakest = 0;
    for (let i = 1; i < ring.length; i++) if (ring[i][1] < ring[weakest][1]) weakest = i;
    if (a > ring[weakest][1]) ring[weakest] = [id, a];
}

/** How readily a citizen turns rebel: disloyalty first, then ambition. */
export function rebelScore(e) {
    const p = e.personality;
    return (100 - loyaltyOf(e)) + (p === 'ambitious' ? 15 : p === 'cruel' || p === 'paranoid' ? 5 : 0) + (e.goal?.kind === 'throne' ? 10 : 0);
}

/** How readily a citizen sails off to found a colony: the would-be founder first, then the restless. */
export function colonistScore(e) {
    const p = e.personality;
    return (e.goal?.kind === 'found_colony' ? 200 + 50 * e.goal.progress : 0) + (100 - loyaltyOf(e)) +
        (p === 'explorer' ? 20 : p === 'ambitious' ? 15 : 0);
}

/** The `n` best of `list` by `score` (ties keep list order), without reordering the input. */
export function topBy(list, score, n = Infinity) {
    const ranked = list.map((e, i) => [score(e), i, e]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((x) => x[2]);
    return ranked.length > n ? ranked.slice(0, n) : ranked;
}

/** Stability below which a town is in no state to bear a war decree. */
export const WAR_WEARY_STABILITY = 30;

/**
 * True when town `v`'s decree ignores its needs: a famine left to a decree that is not about food, or
 * a war decree for a town on the brink (stability below WAR_WEARY_STABILITY).
 */
export function decreeClashesNeeds(v) {
    const d = v.activeDecree;
    const famine = (v.resources?.food ?? 0) < (v.population ?? 0);
    if (famine && d !== 'survive_famine' && d !== 'crisis_defense') return true;
    return (v.stability ?? 75) < WAR_WEARY_STABILITY && (d === 'total_war' || d === 'prepare_war');
}

/** Fresh transient mind state (the first window 2–6 s in, at a per-citizen phase; no dice). */
export function createMind(id) {
    return { timer: 2 + (Math.abs(id | 0) % 40) / 10, windows: 0, grief: 0, joy: 0, goalRest: 0, goalWindows: 0, farX: null, farY: null };
}

export const MindMethods = {
    /** Advances the mind clock; once per MIND_WINDOW: loyalty, company, goal, emigration, protest. */
    _mindTick(dt, ai, village) {
        const m = this.mind;
        if (!m || !village || !this.rl) return;
        m.timer -= dt;
        if (m.timer > 0) return;
        m.timer = MIND_WINDOW;
        m.windows++;
        const era = village.techLevel ?? 1;
        this._updateLoyalty(village);
        if (this.affinity.length > 0 && ai.entityMap) this.affinity = this.affinity.filter(([id]) => ai.entityMap.has(id)); // the departed fade
        this._feelCompany(ai, village);
        if (this.goal) this._tendGoal(ai, village);
        else if (m.goalRest > 0) m.goalRest--;
        else this._formGoal(village, era);
        if (this.villageId !== village.id) return; // sailed off to found a colony
        if (this.loyalty < LOYALTY_EMIGRATE && this._tryEmigrate(ai, village)) return;
        if (era >= 5 && this.loyalty < LOYALTY_PROTEST) this._tryProtest(ai, village);
    },

    /** Loyalty drifts toward its target; grief and festival joy land at once. */
    _updateLoyalty(village) {
        const m = this.mind;
        const L = loyaltyOf(this);
        let next = L + (loyaltyTarget(this, village) - L) * LOYALTY_RATE - m.grief * KIN_WAR_GRIEF + m.joy * FESTIVAL_JOY;
        m.grief = 0;
        m.joy = 0;
        this.loyalty = clamp(Math.round(next), 0, 100);
    },

    /** Bonds with those within reach: working side by side, fighting side by side. */
    _feelCompany(ai, village) {
        if (!ai?._forEntitiesInRadius) return;
        const working = this.state === ST.GATHER || this.state === ST.BUILD;
        const fighting = this.state === ST.DEFEND;
        if (!working && !fighting) return;
        ai._forEntitiesInRadius(this.x, this.y, COMPANY_RADIUS, (o) => {
            if (o === this || o.villageId !== this.villageId || !o.rl || !o.isAlive() || o.isChild()) return;
            if (dist(this.x, this.y, o.x, o.y) > COMPANY_RADIUS) return;
            if (fighting && o.state === ST.DEFEND) addAffinity(this, o.id, AFFINITY_COMBAT);
            else if (working && (o.state === ST.GATHER || o.state === ST.BUILD)) addAffinity(this, o.id, AFFINITY_WORK);
        });
    },

    /** An adult without a goal may take one up: a weighted draw over the kinds its era opens. */
    _formGoal(village, era) {
        if (this.isChild()) return;
        const weights = goalWeights(this, village, era);
        let total = 0;
        for (const k of GOAL_KINDS) total += weights[k] || 0;
        if (total <= 0 || simRandom() >= GOAL_FORM_CHANCE) return;
        let r = simRandom() * total;
        let kind = null;
        for (const k of GOAL_KINDS) {
            const wgt = weights[k] || 0;
            if (wgt <= 0) continue;
            kind = k;
            if ((r -= wgt) < 0) break;
        }
        this.goal = { kind, progress: 0 };
        this.mind.goalWindows = 0;
        if (kind === 'master') this.goal.progress = this._skillProgress();
    },

    /** Per-window upkeep of the goal: far spots reached, crowns won, completion or giving up. */
    _tendGoal(ai, village) {
        const g = this.goal;
        const m = this.mind;
        m.goalWindows++;
        if (g.kind === 'explore') {
            this._exploreStep(village);
        } else if (g.kind === 'throne') {
            if (this.role === 'leader') return this._completeGoal(ai, village);
            if (this.caste !== 'noble') return this._dropGoal();
        } else if (g.kind === 'avenge') {
            // The killers' kingdom is gone (no town left): the oath can never be kept.
            if (g.target != null && ai._kingdomLead && !ai._kingdomLead(g.target)) return this._dropGoal();
        } else if (g.kind === 'found_colony') {
            // Ready (supplies gathered) in a crowded town: it calls the expedition itself and goes first.
            if (g.progress >= 1 && this.role !== 'leader' && isCrowded(village)) ai._callColony?.(village);
            if (this.villageId !== village.id || !this.goal) return;
        }
        if (g.progress >= 1 && !GOAL_DONE_ELSEWHERE.has(g.kind)) return this._completeGoal(ai, village);
        if (m.goalWindows > GOAL_PATIENCE && g.progress < 0.5) this._dropGoal();
    },

    /** An explorer standing somewhere far it has not just been counts a new far spot. */
    _exploreStep(village) {
        const m = this.mind;
        const urbanR = village.getUrbanRadius?.() ?? 14;
        const away = dist(this.x, this.y, village.centerX, village.centerY) > urbanR + FAR_SPOT_MARGIN;
        if (!away || (m.farX != null && dist(this.x, this.y, m.farX, m.farY) < FAR_SPOT_STEP)) return false;
        m.farX = this.x;
        m.farY = this.y;
        this._goalAct('far');
        return true;
    },

    _dropGoal() {
        this.goal = null;
        this.mind.goalRest = GOAL_REST;
    },

    /** Skill level 1..5 as progress 0..1 toward mastery. */
    _skillProgress() {
        const lvl = this.skillLevel ?? 1;
        if (lvl >= 5) return 1;
        return Math.min(1, (lvl - 1 + Math.min(1, (this.skillXp ?? 0) / (lvl * 30))) / 4);
    },

    /**
     * Something the citizen just did (`act`: gather, skill, smith, kill, civic, study, job, far, marry,
     * child; `amount`; `detail`: resource or job kind) advances its goal when it serves it.
     */
    _goalAct(act, amount = 1, detail = null) {
        const g = this.goal;
        if (!g) return;
        let d = 0;
        switch (g.kind) {
            case 'provide':
                // Food counts most; any goods brought in help keep the household.
                if (act === 'gather') d = (NON_FOOD.has(detail) ? 0.015 : 0.035) * amount;
                break;
            case 'found_colony':
                if (act === 'gather') d = (detail === 'wood' || !NON_FOOD.has(detail) ? 0.02 : 0.01) * amount;
                break;
            case 'master':
                if (act === 'skill') d = this._skillProgress() - g.progress;
                break;
            case 'relic':
                if (act === 'smith') d = 0.25 * amount;
                else if (act === 'gather' && (detail === 'iron' || detail === 'gold')) d = 0.03 * amount;
                break;
            case 'avenge':
                // Only a kill among the killers' kingdom (detail: the victim's kingdom) counts.
                if (act === 'kill' && detail != null && (g.target == null || detail === g.target)) d = 0.34;
                break;
            case 'rise':
                // Service to the town: civic contributions, study, taking on the town's public works.
                if (act === 'civic') d = 0.04 * amount;
                else if (act === 'study') d = 0.05;
                else if (act === 'job' && GOAL_JOB_KINDS.rise.includes(detail)) d = 0.02;
                break;
            case 'throne':
                if (act === 'civic') d = 0.02 * amount;
                else if (act === 'kill') d = 0.1;
                else if (act === 'study') d = 0.03;
                else if (act === 'job' && GOAL_JOB_KINDS.throne.includes(detail)) d = 0.015;
                break;
            case 'family':
                if (act === 'marry' || act === 'child') d = 0.5;
                break;
            case 'explore':
                if (act === 'far') d = 0.2;
                break;
            default:
                break;
        }
        if (d > 0) this._advanceGoal(d);
    },

    /** Raises the goal's progress by `delta` (to at most 1). */
    _advanceGoal(delta) {
        const g = this.goal;
        if (!g || !(delta > 0) || g.progress >= 1) return;
        g.progress = Math.min(1, Math.round((g.progress + delta) * 1e4) / 1e4);
        if (this.rl) this.rl.goalAdvanced = true;
    },

    /** The goal is fulfilled: its fruit, an intrinsic reward, a little contentment and, if notable, an event. */
    _completeGoal(ai, village) {
        const g = this.goal;
        if (!g) return;
        let payload = `${this.name}${village ? ` (${village.name})` : ''}`;
        if (g.kind === 'relic' && !this.relic) {
            const rel = this.forgeRelic(village, Math.floor((ai?.world?.tickCount ?? 0) / 120) + 1);
            if (rel) payload = `${rel.name}${village ? ` (${village.name})` : ''}`;
        } else if (g.kind === 'rise' && this.caste !== 'leader') {
            this.caste = 'noble';
            this.guild = 'council';
        }
        this.goal = null;
        this.mind.goalRest = GOAL_REST;
        this.loyalty = Math.min(100, loyaltyOf(this) + GOAL_DONE_LOYALTY);
        if (this.rl) {
            this.rl.goalDone = true;
            this.rl.goalAdvanced = true;
        }
        const key = GOAL_EVENTS[g.kind];
        if (key) ai?.world?.logEvent?.(g.kind === 'relic' ? '⚔' : 'crown', key, payload, this.x, this.y);
    },

    /**
     * Task-board kinds the goal can be served by right now (an open job of those kinds on the board),
     * else null. Mastery: the citizen's trade, else any work; rising and the throne: any work when
     * their own kinds are not on the board ([]: no kind preferred).
     */
    _goalJobKinds(village) {
        const g = this.goal;
        if (!g) return null;
        const kinds = g.kind === 'master' ? PROFESSION_JOB_KINDS[this.profession] ?? null : GOAL_JOB_KINDS[g.kind];
        const board = village.taskBoard || [];
        let open = false;
        for (let i = 0; i < board.length; i++) {
            const j = board[i];
            if (j.assigneeId !== null && j.assigneeId !== this.id) continue;
            if (kinds?.includes(j.kind)) return kinds;
            if (j.kind !== 'patrol') open = true;
        }
        return open && ANY_WORK_GOALS.has(g.kind) ? [] : null;
    },

    /**
     * SELF_PURSUIT with no job on the board for the goal: an explorer walks to the far edge of the land
     * (a new far spot on arrival), a provider or would-be founder gathers on its own. True when acted.
     */
    _pursueGoalAlone(ai, village) {
        const kind = this.goal?.kind;
        if (SELF_GATHER_GOALS.has(kind)) {
            this.state = ST.GATHER;
            this.target = null;
            this.memory.intent = 'goal_gather';
            this.memory.intentReason = kind === 'provide' ? 'Providing for the family' : 'Gathering supplies for a colony';
            return true;
        }
        if (kind !== 'explore') return false;
        this._exploreStep(village);
        // Still on the way to the last far spot: keep walking.
        if (this.path?.length > 0 && this.memory.intent === 'explore') {
            this.stateTimer = 1;
            return true;
        }
        const w = ai.world;
        const urbanR = village.getUrbanRadius?.() ?? 14;
        for (let attempt = 0; attempt < 6; attempt++) {
            const ang = simRandom() * Math.PI * 2;
            const r = urbanR + FAR_SPOT_MARGIN + 2 + simRandom() * 6;
            const tx = Math.floor(village.centerX + Math.cos(ang) * r);
            const ty = Math.floor(village.centerY + Math.sin(ang) * r);
            const t = w.getTile(tx, ty);
            if (!t || !t.isLand() || t.type === TileType.LAVA || t.isBurning) continue;
            if (this._walkTo(ai, tx + 0.5, ty + 0.5)) {
                this.memory.intent = 'explore';
                this.memory.intentReason = 'Exploring far lands';
                this.stateTimer = 1.5;
                return true;
            }
        }
        return false;
    },

    /**
     * Deeply disloyal (below LOYALTY_EMIGRATE), the citizen may leave for a friendlier town of its own
     * race (the citizen's, which a conquered town need not share): at peace with home, clearly more stable, with room, not an occupied province, within reach by
     * land. True when it left.
     */
    _tryEmigrate(ai, village) {
        if (this.role === 'leader' || this.campaignId != null || this.onVesselId != null || this.isChild()) return false;
        if (this.id === village.governorId || this.occupierKingdomId != null) return false;
        if ((this.role === 'soldier' || this.isMilitia) && village.isAtWar()) return false;
        if (simRandom() >= EMIGRATE_CHANCE) return false;
        const options = [];
        for (const o of ai.villages) {
            if (o === village || o.race !== this.race || village.isAtWarWith(o.id) || o.formerKingdomId != null) continue;
            if ((o.stability ?? 75) < (village.stability ?? 75) + EMIGRATE_STABILITY_GAP) continue;
            if ((o.population ?? 0) >= (o.maxPop ?? Infinity)) continue;
            const d = dist(o.centerX, o.centerY, village.centerX, village.centerY);
            if (d > EMIGRATE_RANGE) continue;
            options.push([(o.stability ?? 75) - d * 0.3, o]);
        }
        options.sort((a, b) => b[0] - a[0] || a[1].id - b[1].id);
        const dest = options.map((x) => x[1]).find((o) => !ai._crossesDeepWater?.(village.centerX, village.centerY, o.centerX, o.centerY));
        if (!dest) return false;
        const from = village.name;
        this.villageId = dest.id;
        this.homeBuildingId = null;
        this.workBuildingId = null;
        this.corralId = null;
        this.target = null;
        this.state = ST.IDLE;
        this.path = [];
        this.x = dest.centerX + 0.5 + ((this.id % 5) - 2) * 0.4;
        this.y = dest.centerY + 1.5;
        if (this.role === 'scout') this.role = 'worker';
        this.loyalty = LOYALTY_NEWCOMER;
        this.memory.intent = 'emigrate';
        this.memory.intentReason = `Left ${from}`;
        ai.world.logEvent('🚶', 'event.emigration', `${this.name}: ${from} → ${dest.name}`, dest.centerX, dest.centerY);
        return true;
    },

    /** T5+: a wise malcontent speaks out against a decree that ignores the town's needs. */
    _tryProtest(ai, village) {
        if ((this.leaderStats?.wisdom ?? 0) < PROTEST_WISDOM || this.role === 'leader') return false;
        if (!decreeClashesNeeds(village)) return false;
        const now = ai.aiTick ?? 0;
        if (village._protestTick != null && now - village._protestTick < PROTEST_COOLDOWN_TICKS) return false;
        if (simRandom() >= PROTEST_CHANCE) return false;
        village._protestTick = now;
        village.stability = clamp((village.stability ?? 75) - PROTEST_STABILITY, 0, 100);
        ai.world.logEvent('📜', 'event.protest', `${village.name}: ${this.name} (${village.activeDecree})`, this.x, this.y);
        return true;
    },

    /** A child running from a monster calls its parents nearby to escort it to shelter. */
    _callParents(ai) {
        for (const pid of this.parentIds || []) {
            const p = ai.getEntity?.(pid);
            if (!p || !p.isAlive() || p.isChild() || p.villageId !== this.villageId || p.campaignId != null || p.onVesselId != null) continue;
            if (p.role === 'soldier' || p.isMilitia) continue; // they fight the beast instead
            if (dist(p.x, p.y, this.x, this.y) > ESCORT_CALL_RADIUS) continue;
            p.memory.escortChildId = this.id;
            p.memory.escortTimer = ESCORT_SECONDS;
        }
    },

    /**
     * A parent called by its child runs to it and, once there, shelters with it. True while running
     * (this tick is spent), false once sheltering or when the call lapses.
     */
    _escortTick(dt, ai, village) {
        const mem = this.memory;
        if (mem.escortChildId == null) return false;
        mem.escortTimer = (mem.escortTimer ?? 0) - dt;
        const child = ai.getEntity?.(mem.escortChildId);
        const sheltering = this.state === ST.REST && mem.restReason === 'shelter';
        if (!village || !child || !child.isAlive() || mem.escortTimer <= 0 || sheltering || this.campaignId != null ||
            child.villageId !== this.villageId || !(child.state === ST.REST && child.memory.restReason === 'shelter')) {
            mem.escortChildId = null;
            return false;
        }
        mem.intent = 'escort';
        if (dist(this.x, this.y, child.x, child.y) <= ESCORT_REACH) {
            this.target = null;
            this._enterRest('shelter');
            mem.shelterFromId = child.memory.shelterFromId ?? null;
            mem.intentReason = 'Escorting a child to shelter';
            mem.escortChildId = null;
            return false;
        }
        this.state = ST.IDLE;
        this.target = null;
        mem.intentReason = 'Running to fetch a child';
        this._moveToward(dt, ai, child.x, child.y);
        return true;
    },
};

export const MindAIMethods = {
    /**
     * Citizen `e` was killed in war by town `killer`: its spouse, parents and children grieve (loyalty
     * falls at their next window) and the grown ones not set on a higher goal swear vengeance.
     */
    _mournWarDeath(e, killer) {
        const kin = new Set();
        if (e.spouseId != null) kin.add(e.spouseId);
        for (const pid of e.parentIds || []) kin.add(pid);
        for (const o of this.entities) if (o.parentIds?.includes(e.id)) kin.add(o.id);
        for (const id of kin) {
            const k = this.entityMap.get(id);
            if (!k || !k.isAlive() || !k.mind) continue;
            k.mind.grief++;
            if (k.isChild()) continue;
            if (!k.goal || GOAL_ERA[k.goal.kind] === 1 || k.goal.kind === 'explore') {
                k.goal = { kind: 'avenge', progress: 0, target: killer?.kingdomId ?? null };
                k.mind.goalWindows = 0;
            }
        }
    },

    /**
     * A would-be founder of town `v` calls an expedition: the colonizing rules all hold (caps, supplies,
     * a site, one expedition at sea), at most once per colonizing period per town. True when one set out.
     */
    _callColony(v) {
        const now = this.world.tickCount ?? 0;
        if (v._colonyCallTick != null && now - v._colonyCallTick < COLONY_CALL_TICKS) return false;
        v._colonyCallTick = now;
        return !!this._tryOverseasColonization(v);
    },

    /** True when the straight line between two points crosses deep water (no walking there). */
    _crossesDeepWater(ax, ay, bx, by) {
        const steps = Math.max(4, Math.ceil(dist(ax, ay, bx, by)));
        for (let s = 1; s < steps; s++) {
            const t = this.world.getTile(Math.floor(ax + ((bx - ax) * s) / steps), Math.floor(ay + ((by - ay) * s) / steps));
            if (t?.type === TileType.DEEP_WATER) return true;
        }
        return false;
    },
};

