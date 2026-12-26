/**
 * revo_v29 — the citizen's learning mind: a hierarchical intent selector that sits above the
 * citizen FSM (entity.js). Each decision window (3–5 s) it reads a coarse state (216 cells), picks
 * one of 9 macro-actions by ε-greedy over
 *   (1 − β_self)·share·Q_culture + β_self·Q_personal + clamp(w_mlp·MLP_prior, ±0.15) + instinct
 * and learns from the window's reward by one TD step on the Q part alone (instinct and the MLP prior
 * steer the choice, they are not what is learned). How sharp the mind is depends on the
 * village's era (ERA_COGNITIVE_PROFILE). Pure module: no DOM, every random draw via simRandom().
 */
import { simRandom } from './simContext.js';

export const N_ACTIONS = 9;
export const N_STATES = 216;
export const CULTURE_CLAMP = 12;

export const MacroAction = Object.freeze({
    FOLLOW_DECREE: 0,
    FORAGE_SAFE: 1,
    HUNT_HIGH_REWARD: 2,
    BUILD_INFRA: 3,
    REST_RECOVER: 4,
    FLEE_TO_SHELTER: 5,
    ENGAGE_COMBAT: 6,
    TACTICAL_SKIRMISH: 7,
    SELF_PURSUIT: 8,
});

export const MACRO_ACTION_IDS = Object.freeze([
    'follow_decree', 'forage_safe', 'hunt_high_reward', 'build_infra', 'rest_recover',
    'flee_to_shelter', 'engage_combat', 'tactical_skirmish', 'self_pursuit',
]);

const profile = (epsilon, vision, gamma, alpha, inherit, betaSelf, wMlp, fleeHp) =>
    Object.freeze({ epsilon, vision, gamma, alpha, inherit, betaSelf, wMlp, fleeHp });

/** Era 1..6: mistake rate, vision (tiles), foresight, learning rate, inheritance, self weight, MLP weight, civilian flee hp ratio. */
export const ERA_COGNITIVE_PROFILE = Object.freeze({
    1: profile(0.58, 3.5, 0.15, 0.08, 0.00, 0.00, 0.00, 0.22),
    2: profile(0.38, 5.0, 0.35, 0.14, 0.30, 0.08, 0.00, 0.32),
    3: profile(0.24, 6.5, 0.55, 0.20, 0.60, 0.18, 0.15, 0.45),
    4: profile(0.15, 8.0, 0.72, 0.24, 0.80, 0.30, 0.35, 0.45),
    5: profile(0.08, 9.5, 0.85, 0.28, 0.92, 0.48, 0.55, 0.45),
    6: profile(0.04, 11.0, 0.92, 0.30, 0.95, 0.65, 0.65, 0.45),
});

export function profileFor(era) {
    const e = Math.max(1, Math.min(6, Math.floor(Number(era) || 1)));
    return ERA_COGNITIVE_PROFILE[e];
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => clamp(Number.isFinite(v) ? v : 0, 0, 1);

export function bucketHp(ratio) {
    if (ratio > 0.65) return 0;
    if (ratio >= 0.3) return 1;
    return 2;
}

export function bucketHunger(h) {
    if (h < 35) return 0;
    if (h <= 75) return 1;
    return 2;
}

/** hp 0..2, hunger 0..2, threat 0..3, urgency 0..2, decreeFit 0..1 → 0..215. */
export function encodeState({ hp, hunger, threat, urgency, decreeFit }) {
    return (((hp * 3 + hunger) * 4 + threat) * 3 + urgency) * 2 + decreeFit;
}

/** Inverse of encodeState: 0..215 → { hp, hunger, threat, urgency, decreeFit }. */
export function decodeState(s) {
    let r = Math.max(0, Math.min(N_STATES - 1, s | 0));
    const decreeFit = r % 2;
    r = (r - decreeFit) / 2;
    const urgency = r % 3;
    r = (r - urgency) / 3;
    const threat = r % 4;
    r = (r - threat) / 4;
    const hunger = r % 3;
    return { hp: (r - hunger) / 3, hunger, threat, urgency, decreeFit };
}

/**
 * A state in which nothing visible was wrong when the citizen chose: no threat in sight, not badly
 * hurt, not starving. A death after such a choice is not the choice's fault (an arrow from beyond
 * sight, a plague, a raid on a quiet field), so it teaches no blood lesson.
 */
export function isQuietState(s) {
    const d = decodeState(s);
    return d.threat === 0 && d.hp < 2 && d.hunger < 2;
}

/** Era from which a citizen may refuse a decree that clashes with its personality (spec §4, T5–T6). */
export const RL_FREE_WILL_ERA = 5;
/**
 * Decrees each personality clashes with, and how strongly (the chance, per decision window, that
 * the citizen finds the decree unbearable today). A pacifist never bears total war; a lazy citizen
 * grumbles at the everyday peacetime decrees but mostly does the work.
 */
const DECREE_CLASH = Object.freeze({
    pacifist: Object.freeze({ total_war: 1, prepare_war: 0.6 }),
    lazy: Object.freeze({ expand_realm: 0.2, golden_renaissance: 0.2 }),
    coward: Object.freeze({ total_war: 0.8, crisis_defense: 0.8 }),
    explorer: Object.freeze({ survive_famine: 0.4 }),
    greedy: Object.freeze({ survive_famine: 0.5 }),
});

/** 1 when the decree sits fine with the personality, 0 when they clash at all — always 1 before T5. */
export function decreeFitFor(personality, decree, era) {
    if (era < RL_FREE_WILL_ERA) return 1;
    return (DECREE_CLASH[personality]?.[decree] ?? 0) > 0 ? 0 : 1;
}

/** How strongly `personality` clashes with `decree`, in [0, 1] (0: no clash), whatever the era. */
export function decreeClash(personality, decree) {
    return DECREE_CLASH[personality]?.[decree] ?? 0;
}

/** Loyalty (0–100) of a citizen to its ruler and town at birth (civ-intel T6, see mind.js). */
export const LOYALTY_DEFAULT = 65;
/** Below this loyalty a citizen may defy any decree, clash or not. */
export const LOYALTY_DEFY = 35;
/** Chance that a citizen with no loyalty at all finds a clash-free decree unbearable. */
export const DISLOYAL_DEFIANCE = 0.6;

/**
 * Chance in [0, 1] that citizen `e` finds `decree` unbearable this decision window (decreeFit 0,
 * eligible to defy). The personality's clash strength c is sharpened by low loyalty L and dulled by
 * high loyalty: 1 − (1 − c)^k with k = max(0.5, (100 − L) / (100 − LOYALTY_DEFAULT)), so at the
 * default loyalty it is c, an unbearable decree (c = 1) stays unbearable. Below LOYALTY_DEFY any
 * decree may be defied, up to DISLOYAL_DEFIANCE at loyalty 0.
 */
export function defianceChance(e, decree) {
    const c = decreeClash(e?.personality, decree);
    const L = Number.isFinite(e?.loyalty) ? e.loyalty : LOYALTY_DEFAULT;
    const k = Math.max(0.5, (100 - L) / (100 - LOYALTY_DEFAULT));
    const clash = c > 0 ? 1 - (1 - c) ** k : 0;
    const disloyal = L < LOYALTY_DEFY ? (DISLOYAL_DEFIANCE * (LOYALTY_DEFY - L)) / LOYALTY_DEFY : 0;
    return 1 - (1 - clash) * (1 - disloyal);
}

const PERSONALITY_DRIVE = Object.freeze({
    berserker: 1, brave: 0.8, cruel: 0.7, explorer: 0.6, ambitious: 0.5, greedy: 0.4, paranoid: 0.2, diligent: 0.1,
    scholar: 0, mystic: 0, charismatic: -0.1, guardian: -0.2, lazy: -0.3, coward: -0.6, kind: -0.6, pacifist: -0.9,
});

/** Bold / warlike personalities positive, cautious / peaceful ones negative, in [-1, 1]. */
export function personalityDrive(id) {
    return PERSONALITY_DRIVE[id] ?? 0;
}

/** The 12 normalised inputs of the MLP prior (spec §3.2), written into `out`. */
export function buildFeatureVec12(o, out) {
    out[0] = clamp01(o.hpRatio);
    out[1] = clamp01(o.hunger / 100);
    out[2] = clamp01(o.threat / 3);
    out[3] = o.threat > 0 && Number.isFinite(o.nearestThreatDist) ? clamp01(o.nearestThreatDist / Math.max(o.vision, 1)) : 1;
    out[4] = clamp01(o.food / Math.max(o.foodTarget, 1));
    out[5] = clamp01(o.materials / Math.max(o.materialTarget, 1));
    out[6] = clamp01(o.danger);
    out[7] = clamp01((o.era - 1) / 5);
    out[8] = personalityDrive(o.personality);
    out[9] = clamp01(o.decreeFit);
    out[10] = clamp01(o.betaSelf);
    out[11] = clamp01(o.mastery);
    return out;
}

/**
 * Which macro-actions make sense right now (spec §4). `c` fields: era, hpRatio, hunger, threat,
 * urgency, crisis, taskBoardEmpty, hasConstruction, atShelter, canSkirmish, personality.
 */
export function getActionMask(c, out) {
    const threat = c.threat | 0;
    out[MacroAction.FOLLOW_DECREE] = c.taskBoardEmpty && !c.crisis ? 0 : 1;
    out[MacroAction.FORAGE_SAFE] = c.urgency === 2 && threat === 3 ? 0 : 1;
    out[MacroAction.HUNT_HIGH_REWARD] = c.hpRatio < 0.35 || c.hunger > 75 ? 0 : 1;
    out[MacroAction.BUILD_INFRA] = c.hasConstruction ? 1 : 0;
    out[MacroAction.REST_RECOVER] = 1;
    out[MacroAction.FLEE_TO_SHELTER] = c.atShelter && threat === 0 ? 0 : 1;
    const tooHurt = c.hpRatio < 0.25 && !(c.era <= 1 && c.personality === 'berserker');
    out[MacroAction.ENGAGE_COMBAT] = threat > 0 && !tooHurt ? 1 : 0;
    out[MacroAction.TACTICAL_SKIRMISH] = c.era >= 3 && threat > 0 && c.canSkirmish ? 1 : 0;
    out[MacroAction.SELF_PURSUIT] = c.era >= 4 && !c.crisis ? 1 : 0;
    return out;
}

/**
 * Hunger from which a meal is worth the trip: one portion takes 55 hunger off, so eating earlier
 * throws part of it away (and the walk to the table with it).
 */
export const MEAL_HUNGER = 50;

/**
 * Instinct: the priors a body has before any learning (hunger → eat, overwhelming foe → run). With
 * nothing to eat at hand or in the pantry (`c.noFood`), hunger drives foraging instead of a meal.
 */
export function computeBiologicalBias(c, a) {
    const threat = c.threat | 0;
    let b = 0;
    switch (a) {
        case MacroAction.FOLLOW_DECREE:
            b = 0.2 + (c.urgency === 1 ? 0.2 : 0);
            break;
        case MacroAction.FORAGE_SAFE:
            b = (c.urgency === 1 ? 0.2 : 0.1) + (c.noFood && c.hunger > 35 ? (c.hunger > 75 ? 1.1 : 0.5) : 0);
            break;
        case MacroAction.BUILD_INFRA:
            b = 0.1;
            break;
        case MacroAction.REST_RECOVER:
            b = (c.noFood ? 0 : c.hunger > 75 ? 1.0 : c.hunger >= MEAL_HUNGER ? 0.3 : 0) + (c.hpRatio < 0.3 ? 0.8 : 0);
            break;
        case MacroAction.FLEE_TO_SHELTER:
            b = threat === 3 ? 1.0 : threat === 2 && c.hpRatio < 0.5 ? 0.6 : 0;
            break;
        case MacroAction.ENGAGE_COMBAT:
            b = threat === 1 ? 0.4 : 0;
            break;
        case MacroAction.SELF_PURSUIT:
            // An unbearable decree tempts a free-willed citizen to go its own way.
            b = c.era >= RL_FREE_WILL_ERA && c.decreeFit === 0 ? 0.3 : 0;
            break;
        default:
            b = 0;
    }
    // A tiny T1 tribe huddles round its fire rather than be wiped out before it learns anything.
    if (c.era <= 1 && c.villagePop <= 4 && (a === MacroAction.REST_RECOVER || a === MacroAction.FLEE_TO_SHELTER)) b += 0.25;
    return b;
}

/** Largest push (either way) the MLP prior may give one action: a nudge, never an override. */
export const MLP_CONTRIB_CLAMP = 0.15;

/**
 * Score terms of action `a`. `c.mlp` holds the normalised prior (predictMlpPrior: z-scored over
 * the 9 actions); its contribution w_mlp·z is clamped to ±MLP_CONTRIB_CLAMP.
 */
function parts(c, p, a) {
    const k = c.state * N_ACTIONS + a;
    const share = c.cultureShare >= 0 ? c.cultureShare : p.inherit;
    return {
        cult: (1 - p.betaSelf) * share * (c.qCult ? c.qCult[k] : 0),
        pers: p.betaSelf * (c.personalQ?.get(k) ?? 0),
        mlp: p.wMlp > 0 && c.mlp ? clamp(p.wMlp * c.mlp[a], -MLP_CONTRIB_CLAMP, MLP_CONTRIB_CLAMP) : 0,
    };
}

/** The learned part of score(s, a): (1 − β)·share·Q_culture + β·Q_personal (what TD updates). */
function qPart(c, p, a) {
    const q = parts(c, p, a);
    return q.cult + q.pers;
}

/** score(s, a) for every action into `out` (spec §5.1). */
export function scoreActions(c, out) {
    const p = profileFor(c.era);
    for (let a = 0; a < N_ACTIONS; a++) {
        const q = parts(c, p, a);
        out[a] = q.cult + q.pers + q.mlp + computeBiologicalBias(c, a);
    }
    return out;
}

const _mask = new Uint8Array(N_ACTIONS);
const _scores = new Float32Array(N_ACTIONS);

/**
 * ε-greedy choice over the allowed actions. Returns { action, source, score, best, q }: `score` is
 * the chosen action's full score, `best` the best allowed full score, `q` the chosen action's
 * Q-only score (the TD step's prediction for this window).
 */
export function selectAction(c) {
    const p = profileFor(c.era);
    getActionMask(c, _mask);
    scoreActions(c, _scores);
    let best = -Infinity;
    let bestA = MacroAction.REST_RECOVER;
    let allowed = 0;
    for (let a = 0; a < N_ACTIONS; a++) {
        if (!_mask[a]) continue;
        allowed++;
        if (_scores[a] > best) {
            best = _scores[a];
            bestA = a;
        }
    }
    if (simRandom() < p.epsilon) {
        let pick = Math.min(allowed - 1, Math.floor(simRandom() * allowed));
        for (let a = 0; a < N_ACTIONS; a++) {
            if (!_mask[a]) continue;
            if (pick-- === 0) return { action: a, source: 'instinct', score: _scores[a], best, q: qPart(c, p, a) };
        }
    }
    return { action: bestA, source: sourceOf(c, p, bestA), score: best, best, q: qPart(c, p, bestA) };
}

/** A personal term must lead and reach this much to call a choice the citizen's own will. */
export const SELF_WILL_MIN = 0.15;

function sourceOf(c, p, a) {
    if (c.era <= 1) return 'instinct';
    const q = parts(c, p, a);
    const cult = Math.abs(q.cult);
    const pers = Math.abs(q.pers);
    const mlp = Math.abs(q.mlp);
    const m = Math.max(cult, pers, mlp);
    if (m < 1e-6) return 'instinct';
    if (pers === m) return pers > SELF_WILL_MIN ? 'self_will' : 'instinct';
    if (mlp === m) return 'mlp_guided';
    return 'culture';
}

/** Best allowed Q-only score for context `c` (the TD bootstrap max_a' Q(s', a')) without choosing. */
export function bestAllowedScore(c) {
    const p = profileFor(c.era);
    getActionMask(c, _mask);
    let best = -Infinity;
    for (let a = 0; a < N_ACTIONS; a++) {
        if (!_mask[a]) continue;
        const q = qPart(c, p, a);
        if (q > best) best = q;
    }
    return best === -Infinity ? 0 : best;
}

/**
 * One TD step (spec §5.3) on Q-only values (`maxNext`, `prevScore` from bestAllowedScore /
 * selectAction().q): personal Q by α·err — only while the era weighs the self (β_self > 0) — and
 * the village culture by α·transfer·err (clamped).
 */
export function tdUpdate(personalQ, culture, s, a, r, maxNext, prevScore, p, transfer) {
    const k = s * N_ACTIONS + a;
    const err = r + p.gamma * maxNext - prevScore;
    if (p.betaSelf > 0) personalQ.set(k, (personalQ.get(k) ?? 0) + p.alpha * err);
    if (culture) {
        const before = culture.qTable[k];
        const after = clamp(before + p.alpha * transfer * err, -CULTURE_CLAMP, CULTURE_CLAMP);
        culture.qTable[k] = after;
        if (before === 0 && after !== 0) culture.visited = (culture.visited ?? 0) + 1;
        culture.avgMastery = culture.visited / N_CELLS;
    }
    return err;
}

const N_CELLS = N_STATES * N_ACTIONS;

/** Culture transfer per TD step before schools (spec gives only the school multipliers). */
export const RL_BASE_TRANSFER = 0.25;
/** Best constructed learning building → transfer multiplier (spec §6). */
export const RL_SCHOOL_MULT = Object.freeze({ campfire: 1.25, library: 1.5, academy: 2.0 });
/** Culture penalty written where a citizen died (spec §6 "blood lesson"). */
export const RL_BLOOD_LESSON = -4.5;
export const RL_LESSON_RADIUS = 8;
/** A death this long after its decision window closed still blames that decision. */
export const RL_LESSON_GRACE_SECONDS = 2;
export const RL_INSIGHT_SECONDS = 2.5;

/**
 * Birth: the child takes the era's inheritance share of the village culture. That share already
 * weighs Q_culture at scoring, so the child's personal Q starts empty (copying the culture into it
 * as well would count the culture twice).
 */
export function inheritCulture(rl, culture, era) {
    if (!rl) return;
    rl.cultureShare = profileFor(era).inherit;
    rl.personalQ.clear();
}

/**
 * A new village (colony, rebels, refuge, homeland) or a conquered province takes its mother's /
 * captor's culture scaled by the inheritance share of `era` (the mother's / captor's era). Cells
 * the source has never learned keep the target's own value.
 */
export function inheritVillageCulture(target, source, era) {
    if (!target || !source || target === source) return;
    const share = profileFor(era).inherit;
    if (share <= 0) return;
    const dst = target.qTable;
    const src = source.qTable;
    for (let i = 0; i < dst.length; i++) {
        if (src[i] !== 0) dst[i] = clamp(share * src[i], -CULTURE_CLAMP, CULTURE_CLAMP);
    }
    let visited = 0;
    for (let i = 0; i < dst.length; i++) if (dst[i] !== 0) visited++;
    target.visited = visited;
    target.avgMastery = visited / N_CELLS;
}

/**
 * Death at era >= 2 after a decision taken in a telling state (a threat in sight, badly hurt or
 * starving; see isQuietState): the village learns to fear that (state, action). A death after a
 * choice made in a quiet state teaches nothing: before this filter such deaths wrote −4.5 into the
 * busiest cells (follow the decree / forage with nothing in sight), and villages learned to shun
 * their everyday work.
 */
export function applyBloodLesson(culture, s, a, era) {
    if (!culture || era < 2 || !(s >= 0 && s < N_STATES) || !(a >= 0 && a < N_ACTIONS)) return false;
    if (isQuietState(s)) return false;
    const k = s * N_ACTIONS + a;
    const before = culture.qTable[k];
    const after = clamp(before + RL_BLOOD_LESSON, -CULTURE_CLAMP, CULTURE_CLAMP);
    culture.qTable[k] = after;
    if (before === 0 && after !== 0) culture.visited = (culture.visited ?? 0) + 1;
    culture.avgMastery = culture.visited / N_CELLS;
    culture.lessonsLearned++;
    return true;
}

/** R_total = R_survival + civic + β_self(era)·intrinsic − 0.05 (spec §5.2); dHunger is hunger/100. */
export function rewardTotal({ dHp, dHunger, critical, civic, intrinsic }, era) {
    const p = profileFor(era);
    return 1.2 * dHp - 0.8 * dHunger + (critical ? -2.0 : 0) + civic + p.betaSelf * intrinsic - 0.05;
}

export function createCulturalBrain(raceId) {
    return { raceId, qTable: new Float32Array(N_STATES * N_ACTIONS), lessonsLearned: 0, defianceCount: 0, avgMastery: 0, visited: 0 };
}

const quantise = (v) => clamp(Math.round(v * 256), -32767, 32767);

/** Non-zero cells as a flat [idx, q·256, ...] array (Int16 range), from a typed array or a Map. */
export function packSparseInt16(src) {
    const out = [];
    if (src instanceof Map) {
        const keys = [...src.keys()].sort((x, y) => x - y);
        for (const k of keys) {
            const q = quantise(src.get(k));
            if (q !== 0) out.push(k, q);
        }
    } else if (src) {
        for (let i = 0; i < src.length; i++) {
            if (src[i] === 0) continue;
            const q = quantise(src[i]);
            if (q !== 0) out.push(i, q);
        }
    }
    return out;
}

/** Inverse of packSparseInt16 into `target` (Map or typed array); bad input leaves it untouched. */
export function unpackSparseInt16(arr, target) {
    if (!Array.isArray(arr)) return target;
    const isMap = target instanceof Map;
    for (let i = 0; i + 1 < arr.length; i += 2) {
        const k = arr[i] | 0;
        const v = Number(arr[i + 1]) / 256;
        if (!Number.isFinite(v)) continue;
        if (isMap) {
            if (k >= 0 && k < N_STATES * N_ACTIONS) target.set(k, v);
        }
        else if (k >= 0 && k < target.length) target[k] = v;
    }
    return target;
}

/** Per-citizen learning state (entity.rl). cultureShare −1 = not yet set (taken from the era on first use). */
export function createEntityBrain() {
    return {
        personalQ: new Map(), lastState: -1, lastAction: -1, lastScore: 0, evalTimer: 0, action: -1, decidedAtTick: -Infinity, windowSec: 0,
        lastSource: 'instinct', insightFlash: 0, insightType: null, cultureShare: -1,
        hpAtEval: 1, hungerAtEval: 0, prevHpRatio: 1, civic: 0, intrinsic: 0, kills: 0, studied: false, provoked: false, decisions: 0, defying: false,
    };
}

/** Task-board job kinds each work intent steers toward (null: the citizen's own habits). */
export const INTENT_JOB_KINDS = Object.freeze({
    [MacroAction.FORAGE_SAFE]: Object.freeze(['forage_food', 'farm', 'fish', 'chop_wood', 'quarry']),
    [MacroAction.HUNT_HIGH_REWARD]: Object.freeze(['hunt_game', 'mine_ore']),
    [MacroAction.BUILD_INFRA]: Object.freeze(['build', 'rebuild_ruin', 'firefight']),
});

/** Claim bonus for a job matching the current intent: outweighs profession (+35) and race habit (up to +18) across a short walk. */
export const RL_INTENT_JOB_BONUS = 90;

/** Where a decision came from (Telemetry). */
export const RL_SOURCES = Object.freeze(['instinct', 'culture', 'self_will', 'mlp_guided']);

/** Canvas badge over a citizen: 'lesson' (💡, just saw a death teach the village), 'self' (✦, chasing its own dream) or null. */
export function rlBadgeFor(e) {
    const rl = e?.rl;
    if (!rl) return null;
    if (rl.insightFlash > 0 && rl.insightType === 'lesson') return 'lesson';
    if (rl.action === MacroAction.SELF_PURSUIT && rl.lastSource === 'self_will') return 'self';
    return null;
}

/** Inspector data for one citizen (null for creatures): era mind, current choice, village culture. */
export function rlTelemetry(e, village) {
    const rl = e?.rl;
    if (!rl) return null;
    const era = Math.max(1, Math.min(6, Math.floor(village?.techLevel ?? 1)));
    const p = profileFor(era);
    const c = village?.rlCulture;
    return {
        era,
        epsilon: p.epsilon,
        vision: p.vision,
        actionId: rl.action >= 0 && rl.action < N_ACTIONS ? MACRO_ACTION_IDS[rl.action] : null,
        source: rl.lastSource,
        share: rl.cultureShare >= 0 ? rl.cultureShare : p.inherit,
        decisions: rl.decisions,
        lessons: c?.lessonsLearned ?? 0,
        defiance: c?.defianceCount ?? 0,
        mastery: c?.avgMastery ?? 0,
    };
}
