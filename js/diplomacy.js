/**
 * War intelligence and peace terms (civ-intel Task 3), mixed into AISystem (see the end of
 * simulationAI.js) so every function here runs with `this` = the AISystem:
 * - _kingdomPower: a kingdom's strength as seen by an observer village, its knowledge growing with era
 *   (population guesses early, scout intel from the third era, the target's coalition from the fifth);
 * - _scoreWarTarget: expected gain x win odds over distance, era-gated;
 * - the war ledger (ai.wars): deaths and towns lost each side, war score;
 * - _evaluatePeace: exhaustion against war score; the loser offers terms (white peace, tribute once or
 *   yearly, cession of a border town), the winner takes them when its gain is good enough. Every peace
 *   signs a truce whose length grows with era; a blood feud ends once a truce has held long enough;
 * - _capitulate: a people's last town is not fought to the end: its realm submits (a vassalage from the
 *   winner's fifth era, else tribute) when it loses the war or its hall falls.
 */
import { CONFIG } from './config.js';
import { BuildingType } from './building.js';
import { RACES, raceCulture } from './race.js';
import { dist } from './pathfinding.js';
import { treatyKey, treatyKingdoms } from './village.js';
import { simRandom } from './simContext.js';
import { STAB_WAR_DEATH } from './statecraft.js';
import { BETRAYAL_ODDS, TREATY_ERA } from './treaties.js';
import { TICKS_PER_YEAR } from './world.js?v=34.0';

export { TICKS_PER_YEAR }; // one year of AI ticks (world.js), re-exported for the diplomacy tests

// ---- power (soldier-equivalents: _combatPower() / POWER_SCALE)
export const POWER_SCALE = 1000;
export const POWER_PER_TOWER = 2;
export const POWER_PER_WALL = 0.3;
/** Levy potential of every head (workers can be drafted). */
export const POWER_PER_HEAD = 0.25;
/** What an observer guesses one head of a foreign realm is worth when it has nothing better. */
export const POWER_GUESS_PER_HEAD = 0.6;
/** Half-width of the relative error of a guess by the observer's era (index = era). */
export const POWER_NOISE_BY_ERA = Object.freeze([0.4, 0.4, 0.4, 0.35, 0.3, 0.25, 0.2]);
/** Half-width of the error of fresh scout intel; it widens to the era's guess as intel ages. */
export const INTEL_NOISE_FRESH = 0.1;
export const INTEL_STALE_TICKS = 1200;
/** Scouts refresh intel on a town only when theirs is older than this. */
export const INTEL_REFRESH_TICKS = 600;
/** Share of a coalition partner's strength counted with the target (fifth era on). */
export const COALITION_WEIGHT = 0.6;

// ---- target scoring
export const LOOT_SCALE = 60;
export const LAND_SCALE = 80;
export const ORE_TILES_FULL = 6;
const ORE_RESOURCES = new Set(['iron', 'gold', 'crystal']);
const DOCK_TYPES = new Set([BuildingType.HARBOR, BuildingType.SHIPYARD, BuildingType.MYTHIC_SHIPYARD]);
/** Fifth era on: a target already at war with someone else is worth this much more. */
export const OPPORTUNITY_MULT = 1.5;
/**
 * War appetite by doctrine: the win odds and the expected gain a realm needs before it declares, and
 * the base odds of declaring once they are met.
 */
export const WAR_APPETITE = Object.freeze({
    blood_hegemon: Object.freeze({ minWinP: 0.45, minGain: 0.3, odds: 0.72 }),
    expansionist: Object.freeze({ minWinP: 0.58, minGain: 0.9, odds: 0.45 }),
    diplomatic: Object.freeze({ minWinP: 0.72, minGain: 1.6, odds: 0.15 }),
});

// ---- ledger and peace
/** War score of a town taken (a death is worth 1). */
export const TOWN_SCORE = 6;
/** A war this old weighs as much on a realm as the old forced-peace timer (100 s). */
export const WAR_WEARY_TICKS = 2000;
/** Exhaustion at which the losing side offers terms (proud hegemons need PROUD_EXTRA more). */
export const PEACE_OFFER_EXHAUSTION = 0.4;
export const PROUD_EXTRA = 0.2;
/** Strength balance ((W - L) / (W + L)) at which a winner sees the loser's fall within reach. */
export const CRUSHING_BALANCE = 0.7;
/** Below this kingdom population a realm is collapsing: no pride. */
export const PROUD_MIN_POP = 8;
/** Value to the winner of each kind of terms (compared with its demand, 0..1). */
export const TERM_VALUE = Object.freeze({ white: 0, tribute: 0.25, yearlyBase: 0.25, yearlyPerYear: 0.06, cession: 0.8 });
export const YEARLY_TRIBUTE_MAX_YEARS = 10;
/** What gold is worth (against its demand) to a land-hungry winner (T3+, conquering or with full borders). */
export const LAND_HUNGRY_GOLD_WORTH = 0.6;
/** Each yearly payment is this share of the full tribute price. */
export const YEARLY_TRIBUTE_SHARE = 0.5;
/** A ceded town lies at most this many tiles further from the winner than the loser's closest town. */
export const CESSION_BORDER_SLACK = 15;
/** War margin (_warMargin, -1..1) at which a T3+ winner dominates: it takes a border town before gold. */
export const DOMINANT_WAR_MARGIN = 0.5;
/** Truce length by the more advanced side's era (index = era). */
export const TRUCE_TICKS_BY_ERA = Object.freeze([2000, 1600, 2000, 2400, 2800, 3200, 3600]);
/** A blood feud ends once a truce between the two kingdoms has held this long. */
export const FEUD_HEAL_TICKS = 2400;
/** Shares of the tribute price a capitulating last town tries to pay, in order (the first it can afford). */
export const CAPITULATION_PRICE_MULTS = Object.freeze([1, 0.5, 0.25]);
/** A refused peace is logged at most this often per war. */
const REJECT_LOG_TICKS = 1000;

export const WAR_REASON_EVENTS = Object.freeze({
    land: 'event.warForLand',
    gold: 'event.warForGold',
    ore: 'event.warForOre',
    harbour: 'event.warForHarbour',
    revenge: 'event.warRevenge',
    opportunity: 'event.warOpportunity',
});

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const eraOf = (v) => clamp(Math.round(v?.techLevel ?? 1), 1, 6);
const noisy = (x, w) => x * (1 + (simRandom() * 2 - 1) * w);
const isFighter = (e) => e.role === 'soldier' || e.role === 'leader' || e.isMilitia;

function countDefenses(v) {
    let towers = 0;
    let walls = 0;
    for (const b of v.buildings) {
        if (!b.constructed || b.ruined) continue;
        if (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET) towers++;
        else if (b.type === BuildingType.WALL || b.type === BuildingType.PRISM_WALL) walls++;
    }
    return { towers, walls };
}

const rowPower = (r) => r.soldiers + r.towers * POWER_PER_TOWER + r.walls * POWER_PER_WALL + r.pop * POWER_PER_HEAD;

/** What a scout reports about a town: its towers, walls, people and fighting strength. */
export function scoutIntel(ai, v) {
    let soldiers = 0;
    for (const e of ai.entities) {
        if (e.villageId === v.id && e.isAlive() && isFighter(e)) soldiers += e._combatPower() / POWER_SCALE;
    }
    return { ...countDefenses(v), pop: v.population, soldiers };
}

/** Members (alive citizens) of village `v`. */
function membersOf(ai, v) {
    return ai.entities.filter((e) => e.villageId === v.id && e.isAlive());
}

export const DiplomacyMethods = {
    /**
     * Per-kingdom strength rows { soldiers, towers, walls, pop, food }, built in one pass over the
     * entities and villages and cached for the current tick.
     */
    _kingdomPowerTable() {
        const c = this._powerTable;
        if (c && c.tick === this.aiTick && c.nE === this.entities.length && c.nV === this.villages.length) return c.map;
        const map = new Map();
        const row = (k) => {
            let r = map.get(k);
            if (!r) map.set(k, (r = { soldiers: 0, towers: 0, walls: 0, pop: 0, food: 0 }));
            return r;
        };
        for (const v of this.villages) {
            const r = row(v.kingdomId);
            const d = countDefenses(v);
            r.towers += d.towers;
            r.walls += d.walls;
            r.pop += v.population;
            r.food += v.resources.food || 0;
        }
        for (const e of this.entities) {
            if (e.villageId == null || !e.isAlive() || !isFighter(e)) continue;
            const v = this.villageMap.get(e.villageId);
            if (v) row(v.kingdomId).soldiers += e._combatPower() / POWER_SCALE;
        }
        this._powerTable = { tick: this.aiTick, nE: this.entities.length, nV: this.villages.length, map };
        return map;
    },

    /**
     * Strength of kingdom `kId` (soldiers' combat power, towers and walls, a levy term per head) as
     * `observer` (a village) sees it; exact for its own kingdom or with no observer. Foreign realms:
     * T1-T2 guess from population (+-40%); T3+ use the freshest scout intel any village of the
     * observer's kingdom holds on each town (+-10% fresh, widening to the era's guess as it ages),
     * guessing from population (+-35%..20% by era) where there is none; T5+ add the target's coalition
     * partners at COALITION_WEIGHT.
     */
    _kingdomPower(kId, observer = null) {
        const table = this._kingdomPowerTable();
        const row = table.get(kId);
        if (!row) return 0;
        if (!observer || observer.kingdomId === kId) return rowPower(row);
        const era = eraOf(observer);
        const guessNoise = POWER_NOISE_BY_ERA[era];
        let est = 0;
        if (era <= 2) {
            est = noisy(row.pop * POWER_GUESS_PER_HEAD, guessNoise);
        } else {
            const spies = this.villages.filter((o) => o.kingdomId === observer.kingdomId);
            for (const v of this.villages) {
                if (v.kingdomId !== kId) continue;
                let intel = null;
                for (const s of spies) {
                    const it = s.warIntel?.get(v.id);
                    if (it && (!intel || it.updatedAt > intel.updatedAt)) intel = it;
                }
                if (intel) {
                    const soldiers = intel.soldiers ?? intel.pop * (POWER_GUESS_PER_HEAD - POWER_PER_HEAD);
                    const base = soldiers + intel.towers * POWER_PER_TOWER + intel.walls * POWER_PER_WALL + intel.pop * POWER_PER_HEAD;
                    const age = Math.max(0, this.aiTick - intel.updatedAt);
                    const w = INTEL_NOISE_FRESH + (guessNoise - INTEL_NOISE_FRESH) * Math.min(1, age / INTEL_STALE_TICKS);
                    est += noisy(base, w);
                } else {
                    est += noisy(v.population * POWER_GUESS_PER_HEAD, guessNoise);
                }
            }
        }
        if (era >= 5) {
            const target = this._kingdomLead(kId);
            const seen = new Set([kId, observer.kingdomId]);
            for (const o of this.villages) {
                if (seen.has(o.kingdomId)) continue;
                seen.add(o.kingdomId);
                if (!target || this._kingdomsAtWar(o.kingdomId, kId) || !this._isCoalitionPartner(target, o)) continue;
                est += COALITION_WEIGHT * noisy(rowPower(table.get(o.kingdomId)), guessNoise);
            }
        }
        return Math.max(0, est);
    },

    /** True when any village of kingdom kA is at war with any village of kingdom kB. */
    _kingdomsAtWar(kA, kB) {
        if (kA === kB) return false;
        for (const a of this.villages) {
            if (a.kingdomId !== kA) continue;
            for (const b of this.villages) if (b.kingdomId === kB && a.isAtWarWith(b.id)) return true;
        }
        return false;
    },

    /** Ore-bearing tiles (iron, gold, crystal) inside village `v`'s territory, cached per tick. */
    _oreTiles(v) {
        if (!this._oreCache || this._oreCache.tick !== this.aiTick) this._oreCache = { tick: this.aiTick, map: new Map() };
        const m = this._oreCache.map;
        if (m.has(v.id)) return m.get(v.id);
        let n = 0;
        for (const key of v.tiles) {
            const i = key.indexOf(',');
            const t = this.world.getTile(Number(key.slice(0, i)), Number(key.slice(i + 1)));
            if (t && ORE_RESOURCES.has(t.resource)) n++;
        }
        m.set(v.id, n);
        return n;
    },

    /**
     * How much village `v` wants to march on foreign village `o`: { score, gain, winP, reason }.
     * Gain = loot (gold, iron, food) + land (more when v's borders are full) + strategic value
     * (a harbour v lacks, ore) + revenge (a blood feud or a war-tier grudge). winP = v's own kingdom
     * strength against its estimate of o's (see _kingdomPower). T1-T2 the nearest town dominates;
     * T3+ score = gain x winP^2 / (1 + d/40); T5+ a target already at war elsewhere is worth
     * OPPORTUNITY_MULT more. `ctx` may carry { ownPower, saturated } to share work across targets.
     */
    _scoreWarTarget(v, o, ctx = {}) {
        const era = eraOf(v);
        const r = o.resources;
        const parts = {
            gold: Math.min(3, ((r.gold || 0) + 0.5 * (r.iron || 0) + 0.05 * (r.food || 0)) / LOOT_SCALE),
            land: Math.min(2, o.tiles.size / LAND_SCALE) * ((ctx.saturated ?? v.isBorderSaturated(this.world)) ? 1 : 0.35),
            harbour: o.buildings.some((b) => b.constructed && !b.ruined && DOCK_TYPES.has(b.type)) &&
                !v.buildings.some((b) => b.constructed && !b.ruined && DOCK_TYPES.has(b.type)) ? 0.8 : 0,
            ore: Math.min(1, this._oreTiles(o) / ORE_TILES_FULL) * (this._oreTiles(v) > 0 ? 0.4 : 1),
        };
        const feud = v.bloodFeuds?.has(o.kingdomId) || o.bloodFeuds?.has(v.kingdomId);
        const tier = this._kingdomTier(v.kingdomId, o.kingdomId);
        const revenge = feud ? 1.2 : tier === 'war' ? 0.8 : tier === 'rival' ? 0.4 : 0;
        const gain = parts.gold + parts.land + parts.harbour + parts.ore + revenge;
        const own = ctx.ownPower ?? this._kingdomPower(v.kingdomId);
        const foe = this._kingdomPower(o.kingdomId, v);
        const winP = own + foe > 0 ? own / (own + foe) : 0.5;
        const d = dist(v.centerX, v.centerY, o.centerX, o.centerY);
        let opportunity = false;
        if (era >= 5) {
            for (const x of this.villages) {
                if (x.kingdomId !== o.kingdomId && x.kingdomId !== v.kingdomId && this._kingdomsAtWar(o.kingdomId, x.kingdomId)) {
                    opportunity = true;
                    break;
                }
            }
        }
        const score = era <= 2
            ? (0.5 + 0.25 * gain) * winP / (1 + (d / 12) ** 2)
            : gain * winP * winP / (1 + d / 40) * (opportunity ? OPPORTUNITY_MULT : 1);
        let reason = 'land';
        if (opportunity) reason = 'opportunity';
        else if (revenge > 0 && revenge >= Math.max(parts.gold, parts.land, parts.harbour, parts.ore)) reason = 'revenge';
        else {
            let best = -1;
            for (const k of ['land', 'gold', 'ore', 'harbour']) if (parts[k] > best) { best = parts[k]; reason = k; }
        }
        return { score, gain, winP, reason, d };
    },

    /**
     * The best war target for village `v` among foreign villages with no truce nor any other treaty
     * that bars war (treaties.js), not allied (nor trade partners, unless v is a blood hegemon):
     * { target, score, gain, winP, reason } or null. With `out`, the best target bound to v by a
     * treaty other than a truce (one v could only march on by betraying it) goes to out.bound.
     */
    _pickWarTarget(v, saturated, out = null) {
        const ownPower = this._kingdomPower(v.kingdomId);
        const ctx = { ownPower, saturated };
        let best = null;
        for (const o of this.villages) {
            if (o.kingdomId === v.kingdomId) continue;
            const bond = this._bindingTreaty(v.kingdomId, o.kingdomId);
            if (bond && (bond.type === 'truce' || !out)) continue;
            const tier = this._kingdomTier(v.kingdomId, o.kingdomId);
            if (tier === 'allied' || (tier === 'trade_pact' && v.doctrine !== 'blood_hegemon')) continue;
            const s = this._scoreWarTarget(v, o, ctx);
            if (bond) {
                if (!out.bound || s.score > out.bound.score) out.bound = { target: o, ...s };
            } else if (!best || s.score > best.score) best = { target: o, ...s };
        }
        return best;
    },

    /**
     * Does village `v` declare war on its best target this pass? Its doctrine's appetite
     * (WAR_APPETITE: win odds and gain it needs, base odds) times the race's aggression, a pacifist
     * ruler's warChanceMult and, below the fifth era (when the estimate does not see coalitions yet),
     * alliance deterrence. A vassal declares no war. A treaty partner tempting enough (better than any
     * free target) is the pick when betraying it is worth it (_betrayalScore > 0, then BETRAYAL_ODDS):
     * the pick then carries `betray: true`. Returns the pick when war is declared, else null.
     */
    _considerWar(v, saturated) {
        if (this._overlordOf(v.kingdomId) != null) return null;
        const out = {};
        let pick = this._pickWarTarget(v, saturated, out);
        if (out.bound && (!pick || out.bound.score > pick.score) && this._betrayalScore(v, out.bound, this._treatyBias(v.kingdomId, 'betrayal')) > 0 && simRandom() < BETRAYAL_ODDS) {
            pick = { ...out.bound, betray: true };
        }
        if (!pick) return null;
        const appetite = WAR_APPETITE[v.doctrine] ?? WAR_APPETITE.expansionist;
        // Trade-first realms look for allies before war: they want better odds.
        const minWinP = appetite.minWinP + (raceCulture(v.race)?.tradeFirst ? 0.07 : 0);
        if (pick.winP < minWinP || pick.gain < appetite.minGain) return null;
        // Diplomats only march on a grudge.
        if (v.doctrine === 'diplomatic' && pick.reason !== 'revenge' && this._kingdomTrust(v.kingdomId, pick.target.kingdomId) > -25) return null;
        const deter = eraOf(v) >= 5 ? 1 : this._allianceDeterrence(v, pick.target);
        // Fifth era on, the council's learned value of war: wars that paid off embolden it, costly ones hold it back.
        const odds = appetite.odds * (0.5 + (RACES[v.race]?.aggression ?? 0.35)) * this._warChanceMult(v) * deter * (1 + this._councilWarBias(v.kingdomId));
        return simRandom() < odds ? pick : null;
    },

    /**
     * Which enemy town village `v` (at war) sends its next army against: T1-T2 the nearest; T3+ the
     * best spoils (loot, ore, a harbour, land) for the defence it expects there (scout intel, else a
     * guess from population), over distance. Null when it is at war with nobody.
     */
    _pickCampaignTarget(v) {
        const era = eraOf(v);
        const spies = era >= 3 ? this.villages.filter((o) => o.kingdomId === v.kingdomId) : [];
        let best = null;
        let bestScore = -Infinity;
        for (const o of this.villages) {
            if (o.kingdomId === v.kingdomId || !v.isAtWarWith(o.id)) continue;
            const d = dist(v.centerX, v.centerY, o.centerX, o.centerY);
            let score = -d;
            if (era >= 3) {
                let intel = null;
                for (const s of spies) {
                    const it = s.warIntel?.get(o.id);
                    if (it && (!intel || it.updatedAt > intel.updatedAt)) intel = it;
                }
                const defence = intel
                    ? (intel.soldiers ?? 0) + intel.towers * POWER_PER_TOWER + intel.walls * POWER_PER_WALL + intel.pop * POWER_PER_HEAD
                    : o.population * POWER_GUESS_PER_HEAD;
                const r = o.resources;
                const spoils = 0.5 + Math.min(3, ((r.gold || 0) + 0.5 * (r.iron || 0) + 0.05 * (r.food || 0)) / LOOT_SCALE) +
                    Math.min(1, this._oreTiles(o) / ORE_TILES_FULL) + Math.min(2, o.tiles.size / LAND_SCALE) +
                    (o.buildings.some((b) => b.constructed && !b.ruined && DOCK_TYPES.has(b.type)) ? 0.8 : 0);
                score = spoils / (1 + defence / 10) / (1 + d / 40);
            }
            if (score > bestScore) {
                bestScore = score;
                best = o;
            }
        }
        return best;
    },

    // ================= war ledger =================

    /** The ledger entry of the war between kingdoms kA and kB, created when missing. */
    _warLedger(kA, kB, since = this.aiTick) {
        const key = treatyKey(kA, kB);
        let w = this.wars.get(key);
        if (!w) {
            w = { since, deaths: [0, 0], lost: [0, 0], score: 0, rejectedAt: -Infinity };
            this.wars.set(key, w);
        }
        return w;
    },

    /**
     * Keeps the ledger in step with the realms: an entry for every pair of kingdoms at war (a war the
     * ledger missed counts from its villages' war timers) and none for pairs at peace or gone.
     */
    _syncWars() {
        const leads = new Map();
        for (const v of this.villages) if (!leads.has(v.kingdomId)) leads.set(v.kingdomId, v);
        const atWar = new Set();
        const timer = new Map();
        for (const a of this.villages) {
            for (const [otherId, status] of a.diplomacy) {
                if (status !== 'war') continue;
                const b = this.villageMap.get(otherId);
                if (!b || b.kingdomId === a.kingdomId) continue;
                const key = treatyKey(a.kingdomId, b.kingdomId);
                atWar.add(key);
                timer.set(key, Math.max(timer.get(key) ?? 0, a.warTimer || 0, b.warTimer || 0));
            }
        }
        for (const key of Array.from(this.wars.keys())) if (!atWar.has(key)) this.wars.delete(key);
        for (const key of atWar) {
            if (this.wars.has(key)) continue;
            const [kA, kB] = treatyKingdoms(key);
            this._warLedger(kA, kB, this.aiTick - Math.round((timer.get(key) ?? 0) * CONFIG.TICK_RATE));
        }
    },

    /** Side index (0/1) of kingdom k in the ledger of the pair (k, other). */
    _warSide(k, other) {
        return k < other ? 0 : 1;
    },

    /**
     * A citizen died; when the arms that last hurt it belong to a kingdom at war with its own, the
     * death counts in that war's ledger (and the war score swings to the killer's side). Old age is
     * no war death, whoever last hurt the man: no ledger, stability or vengeance follows it.
     */
    _recordWarDeath(e) {
        if (e.age >= e.maxAge) return;
        if (e.lastHitVillageId == null || e.villageId == null) return;
        const victim = this.villageMap.get(e.villageId);
        const killer = this.villageMap.get(e.lastHitVillageId);
        if (!victim || !killer || victim.kingdomId === killer.kingdomId || !victim.isAtWarWith(killer.id)) return;
        const w = this._warLedger(victim.kingdomId, killer.kingdomId);
        const side = this._warSide(victim.kingdomId, killer.kingdomId);
        w.deaths[side]++;
        w.score += side === 0 ? -1 : 1;
        this._shiftStability(victim, -STAB_WAR_DEATH); // a war death shakes the town (civ-intel T4)
        this._mournWarDeath?.(e, killer); // the family grieves and may swear vengeance (civ-intel T6)
    },

    /** Kingdom `loserK` lost a town to kingdom `winnerK` in their war. */
    _recordWarConquest(loserK, winnerK) {
        if (loserK === winnerK || !this._kingdomsAtWar(loserK, winnerK)) return;
        const w = this._warLedger(loserK, winnerK);
        const side = this._warSide(loserK, winnerK);
        w.lost[side]++;
        w.score += side === 0 ? -TOWN_SCORE : TOWN_SCORE;
    },

    /** Ledger margin in [-1, 1] for kingdom k (positive: k is winning). */
    _warMargin(w, k, other) {
        const total = w.deaths[0] + w.deaths[1] + TOWN_SCORE * (w.lost[0] + w.lost[1]);
        const m = w.score / Math.max(6, total);
        return clamp(this._warSide(k, other) === 0 ? m : -m, -1, 1);
    },

    /**
     * How worn out kingdom k is by its war with `other`: deaths relative to its people, the war's
     * length (WAR_WEARY_TICKS weighs 0.5), famine (food under 2 a head) and towns lost.
     */
    _warExhaustion(w, k, other) {
        const side = this._warSide(k, other);
        const row = this._kingdomPowerTable().get(k) ?? { pop: 0, food: 0 };
        const deaths = w.deaths[side];
        const deathShare = deaths / Math.max(4, row.pop + deaths);
        const duration = Math.min(1.5, Math.max(0, this.aiTick - w.since) / WAR_WEARY_TICKS);
        const famine = clamp(1 - row.food / Math.max(1, row.pop * 2), 0, 1);
        return 1.5 * deathShare + 0.5 * duration + 0.3 * famine + 0.25 * w.lost[side];
    },

    /** Truce length for a peace between kingdoms kA and kB (the more advanced side's era). */
    _truceTicks(kA, kB) {
        const era = Math.max(eraOf(this._kingdomLead(kA)), eraOf(this._kingdomLead(kB)));
        return TRUCE_TICKS_BY_ERA[era];
    },

    // ================= peace =================

    /**
     * Peace evaluation (diplomacy cadence), once per war in the ledger. The side behind on war score
     * and strength is the loser; once its exhaustion reaches PEACE_OFFER_EXHAUSTION (a proud blood
     * hegemon that is not collapsing needs PROUD_EXTRA more) it offers the cheapest terms the winner
     * would take: white peace, a tribute, a yearly tribute for N years, or a border town (first, for a
     * T3+ winner with a dominant war score). The winner's
     * demand grows with its lead and doctrine and a blood feud, and shrinks with its own exhaustion;
     * nobody makes peace while the winner is taking one of the loser's towns, nor when a winner that
     * is not worn out itself is CRUSHING_BALANCE stronger (it takes everything). Proud winners (blood
     * feud or hegemon, both realms PROUD_MIN_POP strong) refuse a white peace 82% of the time and take
     * gold only sometimes (feud 25%, hegemon 35%); a town they always take. A loser holding the last
     * town of its people (_lastOfRace) is spared both bars and, when no terms are taken, capitulates
     * (_capitulate): a stronger realm subdues a people, it does not wipe it out.
     */
    _evaluatePeace() {
        this._syncWars();
        for (const [key, w] of Array.from(this.wars.entries())) {
            if (!this.wars.has(key)) continue;
            const [kA, kB] = treatyKingdoms(key);
            const A = this._kingdomLead(kA);
            const B = this._kingdomLead(kB);
            if (!A || !B) continue;
            const pA = this._kingdomPower(kA);
            const pB = this._kingdomPower(kB);
            const balanceA = pA + pB > 0 ? (pA - pB) / (pA + pB) : 0;
            const standingA = 0.6 * this._warMargin(w, kA, kB) + 0.4 * balanceA;
            const eA = this._warExhaustion(w, kA, kB);
            const eB = this._warExhaustion(w, kB, kA);
            const aLoses = standingA < 0 || (standingA === 0 && eA > eB);
            const [L, W] = aLoses ? [A, B] : [B, A];
            const eL = aLoses ? eA : eB;
            const eW = aLoses ? eB : eA;
            const popL = this._kingdomPopulation(L.kingdomId);
            const popW = this._kingdomPopulation(W.kingdomId);
            const proudLoser = L.doctrine === 'blood_hegemon' && popL >= PROUD_MIN_POP;
            // Fifth era on, each council's learned value of war (council.js): a loser whose wars paid
            // off holds out longer, one whose wars cost it sues sooner; a winner asks more or less.
            const biasL = this._councilWarBias(L.kingdomId);
            const biasW = this._councilWarBias(W.kingdomId);
            if (eL < PEACE_OFFER_EXHAUSTION + (proudLoser ? PROUD_EXTRA : 0) + biasL) continue;
            const lastStand = this._lastOfRace(L);
            if (!lastStand && this.villages.some((v) => v.kingdomId === L.kingdomId && v.capturingKingdomId === W.kingdomId && (v.captureProgress || 0) >= 5)) continue;
            // A fresh winner that crushes the loser (CRUSHING_BALANCE) takes everything instead.
            if (!lastStand && (aLoses ? -balanceA : balanceA) >= CRUSHING_BALANCE && eW < PEACE_OFFER_EXHAUSTION) continue;

            const feud = W.bloodFeuds?.has(L.kingdomId) || L.bloodFeuds?.has(W.kingdomId);
            const docAdj = W.doctrine === 'blood_hegemon' ? 0.1 : W.doctrine === 'diplomatic' ? -0.1 : 0.05;
            const demand = clamp(0.15 + 0.6 * Math.abs(standingA) + docAdj + (feud ? 0.15 : 0) - 0.5 * eW + 0.5 * biasW, 0, 1);
            const marginW = this._warMargin(w, W.kingdomId, L.kingdomId);
            const offer = this._peaceOffer(L, W, demand, marginW);
            const strong = popL >= PROUD_MIN_POP && popW >= PROUD_MIN_POP;
            let refused = !offer;
            if (offer && strong && (feud || W.doctrine === 'blood_hegemon' || L.doctrine === 'blood_hegemon') && offer.kind !== 'cession') {
                // Pride wears down as the winner tires.
                const roll = simRandom();
                refused = offer.kind === 'white' ? roll < 0.82 * clamp(1 - eW / 2, 0.25, 1) : roll >= (feud ? 0.25 : 0.35) + eW / 2;
            }
            if (refused && lastStand) {
                this._capitulate(L, W);
                continue;
            }
            if (refused) {
                if (this.aiTick - w.rejectedAt >= REJECT_LOG_TICKS) {
                    w.rejectedAt = this.aiTick;
                    this.world.logEvent('war', 'event.peaceRejected', `${W.kingdomName} ✕ ${L.kingdomName}`, L.centerX, L.centerY);
                }
                continue;
            }
            this._concludePeace(L, W, offer);
        }
    },

    /** True when town `v` is the last of its people: no other town of its race has anyone left. */
    _lastOfRace(v) {
        for (const o of this.villages) if (o !== v && o.race === v.race && o.population > 0) return false;
        return true;
    },

    /**
     * The realm of `v`, a people's last town, capitulates to the realm of `captor` rather than see the
     * town fall (or fight on for it, beaten): from the captor's fifth era it swears fealty (a vassalage,
     * treaties.js) when neither realm is bound to another lord and `v`'s has no vassal of its own;
     * otherwise it hands over what it can spare of the tribute price (all, a half or a quarter) and,
     * like a realm that bought its peace, pays again at each truce end (_updateTreaties). Either way a
     * truce ends the war. Called by _evaluatePeace and when the town's hall falls (simulationAI.js).
     */
    _capitulate(v, captor) {
        const kL = v.kingdomId;
        const kW = captor.kingdomId;
        if (kL === kW) return false;
        const truce = this._truceTicks(kL, kW);
        const fealty = this._kingdomEra(kW) >= TREATY_ERA.vassal && this._overlordOf(kL) == null &&
            this._overlordOf(kW) == null && !this._hasVassal(kL);
        if (fealty) {
            this._signTruce(kL, kW, truce);
            this._formTreaty('vassal', kW, kL, { overlord: kW, vassal: kL, nextPayment: this.aiTick + TICKS_PER_YEAR, paid: 0 });
        } else {
            let priceMult = 1;
            let bill = null;
            for (const m of CAPITULATION_PRICE_MULTS) {
                priceMult = m;
                bill = this._tributeBill(v, m);
                if (bill) break;
            }
            if (bill) this._payTribute(v, captor, bill);
            this._signTruce(kL, kW, truce, { tributeFrom: kL, tributeTo: kW, priceMult });
        }
        this.audio?.playPeaceTreaty?.();
        for (const o of this.villages) if (o.kingdomId === kL || o.kingdomId === kW) o.warTimer = 0;
        this.world.logEvent('☮', 'event.capitulation', `${v.kingdomName} → ${captor.kingdomName}`, v.centerX, v.centerY);
        return true;
    },

    /**
     * The cheapest terms loser L can give that meet winner W's demand: { kind, value, ... } or null.
     * Kinds in order: white, tribute (once, the full price), yearly (N payments of
     * YEARLY_TRIBUTE_SHARE of the price), cession (a border town, when L has more than one). From
     * T3 a winner whose war margin (`marginW`, see _warMargin) reaches DOMINANT_WAR_MARGIN wants a
     * border town before any gold.
     */
    _peaceOffer(L, W, demand, marginW = 0) {
        if (demand <= TERM_VALUE.white) return { kind: 'white', value: 0 };
        if (eraOf(W) >= 3 && marginW >= DOMINANT_WAR_MARGIN) {
            const town = this._cessionCandidate(L, W);
            if (town) return { kind: 'cession', value: TERM_VALUE.cession, ...town };
        }
        // From the third era a conquering realm (hegemon, expansionist) or one whose borders are full
        // wants land: gold is worth less to it.
        const landHungry = eraOf(W) >= 3 && (W.doctrine !== 'diplomatic' || W.isBorderSaturated(this.world));
        const goldWorth = landHungry ? LAND_HUNGRY_GOLD_WORTH : 1;
        if (demand <= TERM_VALUE.tribute * goldWorth) {
            const bill = this._tributeBill(L, 1);
            if (bill) return { kind: 'tribute', value: TERM_VALUE.tribute * goldWorth, bill };
        }
        const years = Math.max(1, Math.ceil((demand / goldWorth - TERM_VALUE.yearlyBase) / TERM_VALUE.yearlyPerYear));
        if (years <= YEARLY_TRIBUTE_MAX_YEARS) {
            const bill = this._tributeBill(L, YEARLY_TRIBUTE_SHARE);
            if (bill) return { kind: 'yearly', value: (TERM_VALUE.yearlyBase + years * TERM_VALUE.yearlyPerYear) * goldWorth, bill, years };
        }
        if (demand <= TERM_VALUE.cession) {
            const town = this._cessionCandidate(L, W);
            if (town) return { kind: 'cession', value: TERM_VALUE.cession, ...town };
        }
        return null;
    },

    /**
     * The border town kingdom L would cede to kingdom W (never L's lead town): among L's towns
     * within CESSION_BORDER_SLACK tiles of the closest one to W, the most advanced (then the closest),
     * with its nearest W town as the new master. Null when L has a single town.
     */
    _cessionCandidate(L, W) {
        const lead = this._kingdomLead(L.kingdomId);
        const towns = [];
        for (const v of this.villages) {
            if (v.kingdomId !== L.kingdomId || v === lead) continue;
            let near = null;
            for (const o of this.villages) {
                if (o.kingdomId !== W.kingdomId) continue;
                const d = dist(v.centerX, v.centerY, o.centerX, o.centerY);
                if (!near || d < near.d) near = { town: v, captor: o, d };
            }
            if (near) towns.push(near);
        }
        if (towns.length === 0) return null;
        const closest = Math.min(...towns.map((t) => t.d));
        let best = null;
        for (const t of towns) {
            if (t.d > closest + CESSION_BORDER_SLACK) continue;
            if (!best || eraOf(t.town) > eraOf(best.town) || (eraOf(t.town) === eraOf(best.town) && t.d < best.d)) best = t;
        }
        return best;
    },

    /**
     * Ends the war between loser L's and winner W's kingdoms on `offer`'s terms, signs a truce (its
     * length grows with era; a tribute truce carries its terms so yearly instalments can be paid)
     * and logs the peace.
     */
    _concludePeace(L, W, offer) {
        const kL = L.kingdomId;
        const kW = W.kingdomId;
        const truce = this._truceTicks(kL, kW);
        let terms = { kind: offer.kind };
        if (offer.kind === 'white') {
            this._adjustKingdomTrust(kL, kW, 30);
            this._adjustKingdomTrust(kW, kL, 30);
            this.world.logEvent('☮', 'event.peaceWhite', `${L.kingdomName} ↔ ${W.kingdomName}`, L.centerX, L.centerY);
        } else if (offer.kind === 'tribute') {
            this._payTribute(L, W, offer.bill);
            terms = { kind: 'tribute', tributeFrom: kL, tributeTo: kW, priceMult: 1 };
            this.world.logEvent('☮', 'event.peaceTribute', `${L.kingdomName} → ${W.kingdomName} (${offer.bill.price})`, L.centerX, L.centerY);
        } else if (offer.kind === 'yearly') {
            this._payTribute(L, W, offer.bill);
            terms = {
                kind: 'tribute', tributeFrom: kL, tributeTo: kW, priceMult: 1,
                yearlyMult: YEARLY_TRIBUTE_SHARE, paymentsLeft: offer.years - 1, nextPayment: this.aiTick + TICKS_PER_YEAR,
            };
            this.world.logEvent('☮', 'event.peaceTributeYearly', `${L.kingdomName} → ${W.kingdomName} (${offer.bill.price} × ${offer.years})`, L.centerX, L.centerY);
        } else if (offer.kind === 'cession') {
            const name = offer.town.name;
            this._conquerVillage(offer.town, offer.captor, membersOf(this, offer.town), { cession: true });
            this.world.logEvent('☮', 'event.peaceCession', `${L.kingdomName} → ${W.kingdomName}: ${name}`, offer.captor.centerX, offer.captor.centerY);
        }
        this._signTruce(kL, kW, truce, terms);
        this.audio?.playPeaceTreaty?.();
        for (const v of this.villages) if (v.kingdomId === kL || v.kingdomId === kW) v.warTimer = 0;
    },

    /**
     * Yearly tribute: pays every instalment that has come due on a live tribute truce; a payer that
     * cannot pay defaults, and the truce ends.
     */
    _payYearlyTribute(key, t) {
        const terms = t.terms;
        if (!terms || !(terms.paymentsLeft > 0) || terms.nextPayment > this.aiTick) return;
        const payer = this._kingdomLead(terms.tributeFrom);
        const payee = this._kingdomLead(terms.tributeTo);
        if (!payer || !payee) return;
        while (terms.paymentsLeft > 0 && terms.nextPayment <= this.aiTick) {
            const bill = this._tributeBill(payer, (terms.priceMult ?? 1) * (terms.yearlyMult ?? YEARLY_TRIBUTE_SHARE));
            if (!bill) {
                this.world.logEvent('war', 'event.tributeDefault', `${payer.kingdomName} ✕ ${payee.kingdomName}`, payer.centerX, payer.centerY);
                this._endTreaty(key, 'default');
                return;
            }
            this._payTribute(payer, payee, bill);
            terms.paymentsLeft--;
            terms.nextPayment += TICKS_PER_YEAR;
            this.world.logEvent('☮', 'event.tributePaid', `${payer.kingdomName} → ${payee.kingdomName} (${bill.price})`, payer.centerX, payer.centerY);
        }
    },

    /** Ends the blood feud between two kingdoms whose truce has held FEUD_HEAL_TICKS. */
    _healFeud(kA, kB, t) {
        if (this.aiTick - t.since < FEUD_HEAL_TICKS) return;
        let had = false;
        for (const v of this.villages) {
            const other = v.kingdomId === kA ? kB : v.kingdomId === kB ? kA : null;
            if (other !== null && v.bloodFeuds?.delete(other)) had = true;
        }
        if (!had) return;
        const a = this._kingdomLead(kA);
        const b = this._kingdomLead(kB);
        this.world.logEvent('☮', 'event.feudEnded', `${a?.kingdomName ?? kA} ↔ ${b?.kingdomName ?? kB}`, a?.centerX, a?.centerY);
    },
};
