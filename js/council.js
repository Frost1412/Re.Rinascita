/**
 * The kingdom council (civ-intel Task 7): adaptive state policy at high eras.
 * - Fourth era on, a town's decree is a scored option set instead of the fixed chain: each of the 7
 *   decrees gets a need in [0, 1] from the town's state (food, threat, treasury, unrest, the war
 *   ledger) times its government's decree weight (decreeWeights in statecraft.js); the best score wins.
 * - Fifth era on, each kingdom keeps a small contextual bandit. Its context is a coarse state of the
 *   realm (at war? famine? treasury low? unrest high?: 16 contexts). Every COUNCIL_HORIZON diplomacy
 *   cycles the council picks one decree (an arm) for the realm: the lead town's scored set plus what
 *   the bandit learned in this context, or, with councilEpsilon odds (shrinking as it learns), a random
 *   applicable decree. The
 *   decree is pulled up in every town of the kingdom (COUNCIL_PULL); when the horizon ends, the realm's
 *   reward (population growth + treasury + territory - deaths - unrest) updates the arm's value.
 * - Fifth era on, war, peace and treaty decisions read the bandit's learned value of being at war
 *   against being at peace (councilWarBias): a realm whose wars paid off holds out, marches and rises
 *   more readily; one whose wars cost it seeks peace and pacts sooner.
 * Every die is simRandom(); learning is incremental means, deterministic. The council is persisted
 * sparsely (saveManager: `councils`), like the culture tables.
 */
import { DECREE_IDS, decreeOrder, decreeWeights, TREASURY_RESERVE, ERA_PRODUCTIVITY } from './statecraft.js';
import { simRandom } from './simContext.js';

/** Kingdom era from which decrees are a scored option set, and from which the bandit runs. */
export const COUNCIL_ERA = 4;
export const BANDIT_ERA = 5;

/** Context bits of the coarse realm state. */
export const CTX_WAR = 1;
export const CTX_FAMINE = 2;
export const CTX_POOR = 4;
export const CTX_RESTLESS = 8;
export const N_CONTEXTS = 16;
export const N_ARMS = DECREE_IDS.length;
/** Arms the council never picks for the realm: a beast at the gates is each town's own emergency. */
export const LOCAL_ONLY = Object.freeze(['crisis_defense']);

/** Diplomacy cycles (10 s each) a council decree runs before its reward is counted. */
export const COUNCIL_HORIZON = 2;
/**
 * Odds the council tries a random applicable decree instead of its best: COUNCIL_EPSILON at first,
 * shrinking with its lessons (x EPSILON_HALF_LIFE / (EPSILON_HALF_LIFE + updates)) to COUNCIL_EPSILON_MIN.
 */
export const COUNCIL_EPSILON = 0.15;
export const COUNCIL_EPSILON_MIN = 0.05;
export const EPSILON_HALF_LIFE = 10;
/** Step size floor of the incremental mean (recent horizons keep weighing as the realm changes). */
export const COUNCIL_ALPHA_MIN = 0.2;
/** Score added to the council's decree in each town of the realm (when the town needs it at all). */
export const COUNCIL_PULL = 0.3;
/** Weight of the learned value against the scored set in the council's pick. */
export const COUNCIL_Q_WEIGHT = 2;
/** Reward weights: growth, treasury, territory, deaths, unrest (see councilReward); the brief's plain sum. */
export const REWARD_WEIGHTS = Object.freeze({ growth: 1, treasury: 1, territory: 1, deaths: 1, unrest: 1 });
/** A realm is restless when its mean unrest exceeds this or its stability falls below RESTLESS_STABILITY. */
export const RESTLESS_UNREST = 20;
export const RESTLESS_STABILITY = 40;
/** Horizons at war and at peace the council needs before its war value counts. */
export const WAR_VALUE_MIN_VISITS = 3;
/** Scale and cap of the war bias (learned value at war minus at peace). */
export const WAR_BIAS_SCALE = 1.5;
export const WAR_BIAS_MAX = 0.3;

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const ARM_INDEX = Object.freeze(Object.fromEntries(DECREE_IDS.map((d, i) => [d, i])));

/**
 * Needs of the 7 decrees, each in [0, 1], from a town's state `s`:
 * { predator, foodRatio (food / famine line), atWar, warMargin (-1..1, the realm's worst war),
 *   minTrust, missing (buildings for the next tier), crowd (population / room), coastNoHarbour,
 *   stability, unrest, treasuryLow }.
 * A famine outweighs a war; a war being lost weighs less than one being won; a realm at war but losing
 * may arm (prepare_war) instead; a restless realm wants a golden age (low tax) unless its treasury is low.
 */
export function decreeNeeds(s) {
    const r = s.foodRatio;
    const famine = r < 1 ? 0.9 + 0.1 * clamp(1 - r, 0, 1) : r < 1.5 ? 0.35 * (1.5 - r) / 0.5 : 0;
    const hostile = s.minTrust <= -25 ? 0.55 + 0.35 * clamp((-s.minTrust - 25) / 50, 0, 1) : 0;
    const crowdNeed = s.crowd >= 1 ? 1 : s.crowd > 0.75 ? 0.9 * (s.crowd - 0.75) / 0.25 : 0;
    const discontent = Math.max(clamp((60 - s.stability) / 40, 0, 1), clamp(s.unrest / 60, 0, 1));
    return {
        crisis_defense: s.predator ? 1 : 0,
        survive_famine: famine,
        total_war: s.atWar ? clamp(0.75 + 0.2 * s.warMargin, 0.55, 0.9) : 0,
        prepare_war: s.atWar ? 0.5 : hostile,
        expand_realm: Math.max(s.missing ? 0.75 : 0, crowdNeed),
        maritime_venture: s.coastNoHarbour ? 0.8 : 0,
        golden_renaissance: Math.max(0.1, 0.6 + 0.4 * discontent - (s.treasuryLow ? 0.4 : 0)),
    };
}

/**
 * Scored option set: weight x need for every decree with a need, plus `pull` on decree `arm` (the
 * council's); null when nothing is needed.
 */
export function scoreDecrees(needs, weights, arm = null, pull = COUNCIL_PULL) {
    const out = {};
    for (const d of DECREE_IDS) {
        if (!(needs[d] > 0)) continue;
        out[d] = (weights[d] ?? 0) * needs[d] + (d === arm ? pull : 0);
    }
    return out;
}

/** The best-scored decree (ties in DECREE_IDS order); golden_renaissance when the set is empty. */
export function pickScored(scores) {
    let best = null;
    for (const d of DECREE_IDS) {
        if (!(d in scores)) continue;
        if (best === null || scores[d] > scores[best]) best = d;
    }
    return best ?? 'golden_renaissance';
}

/** The old fixed chain: the first applicable decree in the government's order (`applies`: id -> bool or () => bool). */
export function fixedChainPick(applies, government) {
    for (const id of decreeOrder(government)) {
        const a = applies[id];
        if (typeof a === 'function' ? a() : a) return id;
    }
    return 'golden_renaissance';
}

/** Context index of a realm state { atWar, famine, poor, restless }. */
export function councilContext(s) {
    return (s.atWar ? CTX_WAR : 0) | (s.famine ? CTX_FAMINE : 0) | (s.poor ? CTX_POOR : 0) | (s.restless ? CTX_RESTLESS : 0);
}

/**
 * Reward of a horizon from realm snapshot `a` to `b` with `deaths` citizens lost meanwhile
 * (snapshots: { pop, treasury, tiles, discontent (0..1), reserve }): growth and territory relative
 * to the realm, treasury against its reserve (capped), deaths per head, rise in discontent. Clamped
 * to [-2, 2].
 */
export function councilReward(a, b, deaths) {
    const W = REWARD_WEIGHTS;
    const growth = (b.pop - a.pop) / Math.max(10, a.pop);
    const treasury = clamp((b.treasury - a.treasury) / Math.max(1, a.reserve), -1, 1);
    const territory = (b.tiles - a.tiles) / Math.max(50, a.tiles);
    const dead = deaths / Math.max(10, a.pop);
    const unrest = b.discontent - a.discontent;
    return clamp(W.growth * growth + W.treasury * treasury + W.territory * territory - W.deaths * dead - W.unrest * unrest, -2, 2);
}

/** A fresh council: learned values q and visits n per (context, decree), the decree in force, telemetry. */
export function createCouncil() {
    return { q: new Float32Array(N_CONTEXTS * N_ARMS), n: new Uint16Array(N_CONTEXTS * N_ARMS), arm: null, ctx: 0, pending: null, updates: 0, rewardSum: 0 };
}

/** Incremental mean update of the value of `arm` in context `ctx` (step max(1/n, COUNCIL_ALPHA_MIN)). */
export function councilLearn(c, ctx, arm, reward) {
    const a = ARM_INDEX[arm];
    if (a === undefined || !(ctx >= 0 && ctx < N_CONTEXTS) || !Number.isFinite(reward)) return null;
    const i = ctx * N_ARMS + a;
    c.n[i] = Math.min(65535, c.n[i] + 1);
    const alpha = Math.max(1 / c.n[i], COUNCIL_ALPHA_MIN);
    c.q[i] += alpha * (reward - c.q[i]);
    c.updates++;
    c.rewardSum += reward;
    return c.q[i];
}

/** The learned value of `arm` in `ctx` (0 when never tried). */
export function councilValue(c, ctx, arm) {
    const a = ARM_INDEX[arm];
    return a === undefined ? 0 : c.q[ctx * N_ARMS + a];
}

/** Exploration odds of a council with `updates` lessons (see COUNCIL_EPSILON). */
export function councilEpsilon(updates) {
    return Math.max(COUNCIL_EPSILON_MIN, COUNCIL_EPSILON * EPSILON_HALF_LIFE / (EPSILON_HALF_LIFE + Math.max(0, updates)));
}

/**
 * The council's decree for the realm in context `ctx` among the decrees of `scores` (the lead town's
 * scored set; LOCAL_ONLY decrees excluded): with councilEpsilon odds (one `rand()` draw, a second to
 * pick) a random one, else the best of score + COUNCIL_Q_WEIGHT x learned value. Null when none.
 */
export function councilChoose(c, ctx, scores, rand = simRandom) {
    const arms = DECREE_IDS.filter((d) => d in scores && !LOCAL_ONLY.includes(d));
    if (arms.length === 0) return null;
    if (arms.length > 1 && rand() < councilEpsilon(c.updates)) return arms[Math.min(arms.length - 1, Math.floor(rand() * arms.length))];
    let best = null;
    let bestScore = -Infinity;
    for (const d of arms) {
        const s = scores[d] + COUNCIL_Q_WEIGHT * councilValue(c, ctx, d);
        if (s > bestScore) {
            bestScore = s;
            best = d;
        }
    }
    return best;
}

/** Visit-weighted mean learned value over the contexts with (war = true) or without the war bit, and the visits. */
export function contextValue(c, war) {
    let sum = 0;
    let visits = 0;
    for (let ctx = 0; ctx < N_CONTEXTS; ctx++) {
        if (Boolean(ctx & CTX_WAR) !== war) continue;
        for (let a = 0; a < N_ARMS; a++) {
            const n = c.n[ctx * N_ARMS + a];
            if (!n) continue;
            sum += n * c.q[ctx * N_ARMS + a];
            visits += n;
        }
    }
    return { value: visits ? sum / visits : 0, visits };
}

/**
 * What the council learned of war: WAR_BIAS_SCALE x (value at war - value at peace), capped at
 * ±WAR_BIAS_MAX; 0 until it has WAR_VALUE_MIN_VISITS horizons of each. Positive: its wars paid off.
 */
export function councilWarBias(c) {
    if (!c) return 0;
    const war = contextValue(c, true);
    const peace = contextValue(c, false);
    if (war.visits < WAR_VALUE_MIN_VISITS || peace.visits < WAR_VALUE_MIN_VISITS) return 0;
    return clamp(WAR_BIAS_SCALE * (war.value - peace.value), -WAR_BIAS_MAX, WAR_BIAS_MAX);
}

/** The decree the council values most in `ctx` among those it tried (null when none). */
export function councilFavours(c, ctx) {
    let best = null;
    let bestQ = -Infinity;
    for (let a = 0; a < N_ARMS; a++) {
        const i = ctx * N_ARMS + a;
        if (!c.n[i]) continue;
        if (c.q[i] > bestQ) {
            bestQ = c.q[i];
            best = DECREE_IDS[a];
        }
    }
    return best;
}

/** Council methods mixed into AISystem (see the end of simulationAI.js); `this` = the AISystem. */
export const CouncilMethods = {
    /** The realm's coarse state and reward snapshot: population, food, treasury, territory, discontent, war. */
    _kingdomState(k) {
        let pop = 0;
        let food = 0;
        let treasury = 0;
        let tiles = 0;
        let unrest = 0;
        let stability = 0;
        let towns = 0;
        let atWar = false;
        let unpaid = false;
        let era = 1;
        let weight = 0;
        for (const v of this.villages) {
            if (v.kingdomId !== k) continue;
            const w = Math.max(1, v.population);
            towns++;
            weight += w;
            pop += v.population;
            food += v.resources.food || 0;
            treasury += v.treasury || 0;
            tiles += v.tiles.size;
            unrest += w * (v.unrest || 0);
            stability += w * (v.stability ?? 75);
            if (v.isAtWar()) atWar = true;
            if (v.unpaidArmy) unpaid = true;
            era = Math.max(era, Math.round(v.techLevel ?? 1));
        }
        const meanUnrest = weight ? unrest / weight : 0;
        const meanStab = weight ? stability / weight : 75;
        const reserve = TREASURY_RESERVE * (ERA_PRODUCTIVITY[clamp(era, 1, 6)] ?? 1) * Math.max(1, towns);
        return {
            pop, food, treasury, tiles, towns, atWar, reserve,
            famine: food < Math.max(12, pop * 2.5),
            poor: unpaid || treasury < 0.5 * reserve,
            restless: meanUnrest > RESTLESS_UNREST || meanStab < RESTLESS_STABILITY,
            discontent: clamp((meanUnrest + Math.max(0, 70 - meanStab)) / 100, 0, 1),
        };
    },

    /** The realm's worst war margin (-1..1, see _warMargin); 0 at peace. */
    _kingdomWarMargin(k) {
        let worst = null;
        for (const [key, w] of this.wars) {
            const sep = key.indexOf(':');
            const kA = Number(key.slice(0, sep));
            const kB = Number(key.slice(sep + 1));
            const other = kA === k ? kB : kB === k ? kA : null;
            if (other === null) continue;
            const m = this._warMargin(w, k, other);
            if (worst === null || m < worst) worst = m;
        }
        return worst ?? 0;
    },

    /** The council of kingdom k at the fifth era on (null below, or with none yet). */
    _councilOf(k) {
        const c = this.councils.get(k);
        return c && this._kingdomEra(k) >= BANDIT_ERA ? c : null;
    },

    /** The council's decree in force for kingdom k (null below the fifth era). */
    _councilArm(k) {
        return this._councilOf(k)?.arm ?? null;
    },

    /** What kingdom k's council learned of war (councilWarBias; 0 below the fifth era). */
    _councilWarBias(k) {
        return councilWarBias(this._councilOf(k));
    },

    /** Counts a citizen of kingdom k lost before old age (the council's deaths term). */
    _councilDeath(k) {
        if (k == null) return;
        this._councilDeaths.set(k, (this._councilDeaths.get(k) || 0) + 1);
    },

    /** One horizon's reward for kingdom k's decree `arm` in context `ctx` (hooked by tools/civSoak). */
    _councilLearn(k, ctx, arm, reward) {
        const c = this.councils.get(k);
        return c ? councilLearn(c, ctx, arm, reward) : null;
    },

    /**
     * Council cycle (diplomacy cadence): every fifth-era kingdom closes the horizon of its decree once
     * COUNCIL_HORIZON cycles have passed (reward -> learned value) and then picks the next decree for
     * the realm from its lead town's scored set and what it learned in the realm's context. Councils
     * of kingdoms that are gone are dropped.
     */
    _updateCouncils() {
        const live = new Set();
        for (const v of this.villages) {
            const k = v.kingdomId;
            if (live.has(k)) continue;
            live.add(k);
            const lead = this._kingdomLead(k);
            if (!lead || this._kingdomEra(k) < BANDIT_ERA) continue;
            let c = this.councils.get(k);
            if (!c) {
                c = createCouncil();
                this.councils.set(k, c);
            }
            const snap = this._kingdomState(k);
            const dead = this._councilDeaths.get(k) || 0;
            if (c.pending && ++c.pending.cycles >= COUNCIL_HORIZON) {
                const p = c.pending;
                c.pending = null;
                this._councilLearn(k, p.ctx, p.arm, councilReward(p.snap, snap, dead - p.deaths));
            }
            if (c.pending) continue;
            const ctx = councilContext(snap);
            const scores = scoreDecrees(lead.decreeNeeds(this.world, this), decreeWeights(lead.government), null);
            const arm = councilChoose(c, ctx, scores);
            c.arm = arm;
            c.ctx = ctx;
            if (arm) c.pending = { ctx, arm, snap, deaths: dead, cycles: 0 };
        }
        for (const k of Array.from(this.councils.keys())) if (!live.has(k)) this.councils.delete(k);
        for (const k of Array.from(this._councilDeaths.keys())) if (!live.has(k)) this._councilDeaths.delete(k);
    },
};
