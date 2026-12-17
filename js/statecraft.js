/**
 * The state apparatus (civ-intel Task 4), mixed into AISystem (see the end of simulationAI.js) so every
 * method here runs with `this` = the AISystem:
 * - government: a chiefdom in the first era, a race-flavoured form from the second (human monarchy, elf
 *   elder council, dwarf guild-thane, orc warlord), reformed from the fourth by stability and the ruler's
 *   traits. It is kingdom-wide (the kingdom's lead village decides) and sets the succession law, the
 *   weights of the 7 decrees, coup and rebellion odds, tax tolerance and legitimacy;
 * - treasury: each state day (STATE_DAY_SECONDS) workers pay tax by the decree's rate and the era's
 *   productivity; soldiers are paid, waves cost gold, tribute is paid from it first, and a surplus above
 *   the reserve pays builders. An unpaid army loses morale and the levy shrinks;
 * - stability: pulled toward the government's legitimacy, and moved by war deaths, lost towns, famine,
 *   tax, unrest, unpaid soldiers, festivals and a golden ruler; clamped to [0, 100];
 * - occupation: a conquered or ceded province gets unrest, its former kingdom and a governor from the
 *   captor (the old ruler is removed); unrest lowers productivity, decays with time, garrison and low
 *   tax, and can end in an uprising that takes the province back to its former kingdom (or free).
 */
import { RACES, pickDoctrine } from './race.js';
import { simRandom } from './simContext.js';
import { LOYALTY_DEFAULT } from './rlBrain.js';
import { rebelScore, topBy, loyaltyOf, LOYALTY_REBEL, LOYALTY_CONQUERED } from './mind.js';

/** One state day (taxes, upkeep, stability, unrest) is one sim-second: 20 ticks, 6 per year. */
export const STATE_DAY_SECONDS = 1;

/** The 7 royal decrees, in the order the old fixed priority tried them (ties keep this order). */
export const DECREE_IDS = Object.freeze([
    'crisis_defense', 'survive_famine', 'total_war', 'prepare_war', 'expand_realm', 'maritime_venture', 'golden_renaissance',
]);
/** Tax rate each decree sets. */
export const DECREE_TAX = Object.freeze({
    crisis_defense: 'high', survive_famine: 'low', total_war: 'high', prepare_war: 'normal',
    expand_realm: 'normal', maritime_venture: 'normal', golden_renaissance: 'low',
});
/** The chiefdom's weights reproduce the old fixed priority (emergencies first, then war, growth, sea, leisure). */
const BASE_DECREE_WEIGHTS = Object.freeze({
    crisis_defense: 1, survive_famine: 1, total_war: 1, prepare_war: 0.8, expand_realm: 0.7, maritime_venture: 0.6, golden_renaissance: 0.5,
});

const gov = (o) => Object.freeze({ ...o, decrees: Object.freeze({ ...BASE_DECREE_WEIGHTS, ...(o.decrees || {}) }) });

/**
 * Government forms. era: 1 chiefdom, 2 race-flavoured (T2-T3), 4 reformed (T4+). succession: the law
 * that ranks heirs ('custom' = the race's own); blood: the heir's bonus for the last ruler's blood;
 * legitimacy: the stability the realm drifts toward; taxTolerance divides the stability cost of a high
 * tax; coupMult / coupRating: coup odds and the ruler rating below which a coup can happen;
 * rebellionMult: rebellion and uprising odds; decrees: decree weights (see decreeWeights).
 */
export const GOVERNMENTS = Object.freeze({
    tribal_chiefdom: gov({ era: 1, race: null, succession: 'custom', blood: 2.5, legitimacy: 60, taxTolerance: 1, coupMult: 1, coupRating: 4.5, rebellionMult: 1 }),
    monarchy: gov({ era: 2, race: 'human', succession: 'hereditary', blood: 2.5, legitimacy: 64, taxTolerance: 1, coupMult: 1, coupRating: 4.5, rebellionMult: 1 }),
    elder_council: gov({
        era: 2, race: 'elf', succession: 'seniority', blood: 2.5, legitimacy: 68, taxTolerance: 0.8, coupMult: 0.6, coupRating: 4.2, rebellionMult: 0.8,
        decrees: { prepare_war: 0.65, golden_renaissance: 0.55 },
    }),
    guild_thane: gov({
        era: 2, race: 'dwarf', succession: 'guild', blood: 2.5, legitimacy: 66, taxTolerance: 1.2, coupMult: 0.8, coupRating: 4.5, rebellionMult: 0.9,
        decrees: { prepare_war: 0.75, expand_realm: 0.8 },
    }),
    warlord: gov({
        era: 2, race: 'orc', succession: 'might', blood: 2.5, legitimacy: 55, taxTolerance: 1.1, coupMult: 1.5, coupRating: 5.5, rebellionMult: 1.2,
        decrees: { prepare_war: 0.95 },
    }),
    merchant_republic: gov({
        era: 4, race: 'human', succession: 'elected', blood: 0, legitimacy: 66, taxTolerance: 1.3, coupMult: 0.7, coupRating: 4.2, rebellionMult: 0.9,
        decrees: { prepare_war: 0.65, expand_realm: 0.8, maritime_venture: 0.75, golden_renaissance: 0.6 },
    }),
    absolute_monarchy: gov({
        era: 4, race: 'human', succession: 'hereditary', blood: 5, legitimacy: 58, taxTolerance: 1.4, coupMult: 1.2, coupRating: 5, rebellionMult: 1.3,
        decrees: { prepare_war: 0.9 },
    }),
    theocratic_conclave: gov({
        era: 4, race: 'elf', succession: 'conclave', blood: 0, legitimacy: 72, taxTolerance: 0.9, coupMult: 0.5, coupRating: 4.2, rebellionMult: 0.9,
        decrees: { prepare_war: 0.6, golden_renaissance: 0.65 },
    }),
    guild_republic: gov({
        era: 4, race: 'dwarf', succession: 'guild', blood: 0, legitimacy: 68, taxTolerance: 1.3, coupMult: 0.7, coupRating: 4.2, rebellionMult: 0.8,
        decrees: { prepare_war: 0.6, expand_realm: 0.85, maritime_venture: 0.7 },
    }),
    horde_empire: gov({
        era: 4, race: 'orc', succession: 'might', blood: 2.5, legitimacy: 56, taxTolerance: 1.3, coupMult: 1.3, coupRating: 5.5, rebellionMult: 1.3,
        decrees: { prepare_war: 1 },
    }),
});
const DEFAULT_GOVERNMENT = 'tribal_chiefdom';
/** The second-era government of each race. */
export const RACE_GOVERNMENT = Object.freeze({ human: 'monarchy', elf: 'elder_council', dwarf: 'guild_thane', orc: 'warlord' });
/** The succession law a chiefdom follows: its race's custom. */
const RACE_SUCCESSION = Object.freeze({ human: 'hereditary', elf: 'seniority', dwarf: 'guild', orc: 'might' });

/** The government's record (the chiefdom when the id is unknown). */
export function governmentOf(id) {
    return GOVERNMENTS[id] ?? GOVERNMENTS[DEFAULT_GOVERNMENT];
}

/** The government a realm of `race` has in `era` before any reform. */
export function governmentFor(race, era = 1) {
    return era >= 2 ? (RACE_GOVERNMENT[race] ?? 'monarchy') : DEFAULT_GOVERNMENT;
}

/**
 * Decree weights of a government: { decreeId: weight } over the 7 DECREE_IDS. Below the fourth era the
 * village issues the applicable decree with the highest weight (ties in DECREE_IDS order); from the
 * fourth the council (council.js) scores each decree as weight x need.
 */
export function decreeWeights(government) {
    return governmentOf(government).decrees;
}

const decreeOrderCache = new Map();
/** DECREE_IDS sorted by the government's weight (stable), for a lazy first-applicable scan. */
export function decreeOrder(government) {
    const key = GOVERNMENTS[government] ? government : DEFAULT_GOVERNMENT;
    let order = decreeOrderCache.get(key);
    if (!order) {
        const w = decreeWeights(key);
        order = Object.freeze([...DECREE_IDS].sort((a, b) => w[b] - w[a] || DECREE_IDS.indexOf(a) - DECREE_IDS.indexOf(b)));
        decreeOrderCache.set(key, order);
    }
    return order;
}

/**
 * How strongly candidate `m` claims the throne of a `race` village under `government` (higher wins);
 * `lastLeaderId` is the previous ruler, whose children get the government's blood bonus.
 */
export function successionScore(government, race, m, lastLeaderId) {
    const g = governmentOf(government);
    const st = m.leaderStats;
    const blood = g.blood > 0 && lastLeaderId != null && Array.isArray(m.parentIds) && m.parentIds.includes(lastLeaderId) ? g.blood : 0;
    const law = g.succession === 'custom' ? (RACE_SUCCESSION[race] ?? 'hereditary') : g.succession;
    const ageShare = m.age / Math.max(1, m.maxAge);
    switch (law) {
        case 'seniority': return st.wisdom * 2 + ageShare * 12 + blood;
        case 'guild': return st.stewardship * 2 + m.level * 1.8 + blood;
        case 'might': return st.warfare * 2.2 + m.kills * 2.5 + blood;
        case 'elected': return st.stewardship + st.wisdom + st.diplomacy + m.level * 0.5 + blood;
        case 'conclave': return st.wisdom * 2.5 + ageShare * 10 + blood;
        default: return st.wisdom + st.stewardship + m.level * 0.8 + blood;
    }
}

/** Daily odds that a fourth-era realm whose conditions are met reforms its government. */
export const REFORM_DAILY = 0.01;
/** Stability change a reform brings (a broader order steadies the realm, an absolutist one strains it). */
export const REFORM_STABILITY = Object.freeze({
    merchant_republic: 6, absolute_monarchy: -4, theocratic_conclave: 6, guild_republic: 6, horde_empire: -2,
});

/**
 * The government a race-flavoured `government` reforms into from the fourth era, given the realm's
 * stability and its ruler (null: no reform now). Humans: a steady realm under a steward / diplomat
 * becomes a merchant republic, a troubled one under a warrior / ambitious ruler an absolute monarchy.
 */
export function reformFor(government, stability, ruler) {
    if (governmentOf(government).era !== 2 || !GOVERNMENTS[government]) return null;
    const st = ruler?.leaderStats ?? { stewardship: 5, wisdom: 5, warfare: 5, diplomacy: 5 };
    const harsh = ruler?.personality === 'ambitious' || ruler?.personality === 'cruel' ? 0.3 : 0;
    switch (government) {
        case 'monarchy': {
            const republic = stability / 100 + (st.stewardship + st.diplomacy) / 20;
            const absolute = (100 - stability) / 100 + st.warfare / 10 + harsh;
            return republic >= absolute ? 'merchant_republic' : 'absolute_monarchy';
        }
        case 'elder_council': return stability >= 40 || st.wisdom >= 7 ? 'theocratic_conclave' : null;
        case 'guild_thane': return stability >= 45 || st.stewardship >= 7 ? 'guild_republic' : null;
        case 'warlord': return st.warfare >= 6 || (ruler?.kills ?? 0) >= 3 || stability < 40 ? 'horde_empire' : null;
        default: return null;
    }
}

// ---- treasury (gold)
/** Tax a worker pays per state day, by the decree's rate. */
export const TAX_PER_WORKER = Object.freeze({ low: 0.04, normal: 0.08, high: 0.14 });
/** Productivity (and wages) by era (index = era). */
export const ERA_PRODUCTIVITY = Object.freeze([1, 1, 1.25, 1.55, 1.9, 2.3, 2.8]);
/** A soldier's pay per state day (times era productivity). */
export const SOLDIER_UPKEEP = 0.07;
/** Cost of sending one soldier on a wave (times era productivity). */
export const WAVE_COST_PER_SOLDIER = 1;
/** Morale an unpaid soldier loses each unpaid day, and each soldier of a wave the treasury cannot pay. */
export const UNPAID_MORALE = 3;
export const UNPAID_WAVE_MORALE = 15;
/** The levy (standing army share) while the army is unpaid. */
export const UNPAID_LEVY = 0.7;
/** Gold kept back (times era productivity); above it the treasury pays builders. */
export const TREASURY_RESERVE = 30;
export const PUBLIC_WORKS_GOLD = 3;
export const PUBLIC_WORKS_WORK = 4;

// ---- stability (per state day unless noted)
export const STAB_LEGITIMACY_PULL = 0.008;
export const STAB_FAMINE = 0.8;
export const STAB_HIGH_TAX = 0.35;
export const STAB_LOW_TAX = 0.12;
export const STAB_PER_UNREST = 0.006;
export const STAB_UNPAID = 0.4;
export const STAB_GOLDEN = 0.1;
/** Per citizen killed in a war. */
export const STAB_WAR_DEATH = 0.6;
/** Every village of a kingdom, per town it loses (conquest, cession, uprising). */
export const STAB_TOWN_LOST = 8;
export const STAB_TOWN_CEDED = 5;
export const STAB_FESTIVAL = 3;

// ---- occupation
export const OCCUPATION_UNREST = 80;
export const CESSION_UNREST = 60;
/** Unrest on a captor that annexes a town, times the share of its people that came with it. */
export const ANNEX_UNREST = 40;
/** A town reconquered by its former kingdom keeps this much unrest. */
export const LIBERATION_UNREST = 20;
export const UNREST_DECAY = 0.35;
export const UNREST_PER_SOLDIER = 0.1;
export const UNREST_GARRISON_CAP = 6;
export const UNREST_LOW_TAX = 0.25;
export const UNREST_HIGH_TAX = 0.2;
export const UNREST_FAMINE = 0.4;
/** Above this unrest a province may rise; the daily odds grow to UPRISING_DAILY at 100. */
export const UPRISING_UNREST = 50;
export const UPRISING_DAILY = 0.03;
export const UPRISING_PER_SOLDIER = 0.25;
/** Stability of a town that has just thrown off its masters. */
export const UPRISING_STABILITY = 55;
/** formerKingdomId of a province whose former kingdom died before a save (it rises to independence). */
export const DEAD_REALM = -1;

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const eraIndex = (v) => clamp(v.techLevel ?? 1, 1, ERA_PRODUCTIVITY.length - 1);
export const eraProductivity = (v) => ERA_PRODUCTIVITY[eraIndex(v)];

export const StatecraftMethods = {
    /** Advances `v`'s state day timer; runs a state day when one has passed. */
    _stateTick(v, members, dt) {
        v._stateTimer = (v._stateTimer ?? 0) + dt;
        if (v._stateTimer < STATE_DAY_SECONDS) return;
        v._stateTimer -= STATE_DAY_SECONDS;
        this._stateDay(v, members);
    },

    /** One state day of village `v` (members: its living citizens). */
    _stateDay(v, members) {
        let workers = 0;
        let soldiers = 0;
        for (const m of members) {
            if (m.role === 'soldier') soldiers++;
            else if (m.role !== 'leader' && !m.isChild?.()) workers++;
        }
        const famine = (v.resources.food ?? 0) < v.population;
        this._updateGovernment(v);
        this._collectTaxes(v, members, workers, soldiers);
        this._updateStability(v, famine);
        this._updateUnrest(v, soldiers, famine);
        this._tryUprising(v, members, soldiers);
    },

    /** Moves `v`'s stability by `delta`, clamped to [0, 100]. */
    _shiftStability(v, delta) {
        v.stability = clamp((v.stability ?? 75) + delta, 0, 100);
    },

    /** Every village of kingdom `k` (but `except`) loses `amount` stability: a town of theirs fell. */
    _townLost(k, amount, except = null) {
        for (const o of this.villages) if (o.kingdomId === k && o !== except) this._shiftStability(o, -amount);
    },

    /**
     * Government upkeep: villages follow their kingdom's lead village; the lead turns its chiefdom into
     * the race's government in the second era and may reform it from the fourth.
     */
    _updateGovernment(v) {
        if (!GOVERNMENTS[v.government]) v.government = governmentFor(v.race, v.techLevel);
        const lead = this._kingdomLead(v.kingdomId);
        if (lead && lead !== v) {
            if (GOVERNMENTS[lead.government] && v.government !== lead.government) v.government = lead.government;
            return;
        }
        const g = GOVERNMENTS[v.government];
        if (g.era === 1 && (v.techLevel ?? 1) >= 2) {
            v.government = governmentFor(v.race, v.techLevel);
            this._spreadGovernment(v);
            this.world.logEvent('crown', 'event.government', `${v.kingdomName}: ${v.government}`, v.centerX, v.centerY);
            return;
        }
        if (g.era === 2 && (v.techLevel ?? 1) >= 4 && simRandom() < REFORM_DAILY) {
            const next = reformFor(v.government, v.stability, this.entityMap.get(v.leaderId) ?? null);
            if (next) this._reformGovernment(v, next);
        }
    },

    /** The kingdom of lead village `v` reforms into government `next` (an event). */
    _reformGovernment(v, next) {
        v.government = next;
        this._spreadGovernment(v);
        this._shiftStability(v, REFORM_STABILITY[next] ?? 0);
        this.world.logEvent('crown', 'event.reform', `${v.kingdomName}: ${next}`, v.centerX, v.centerY);
    },

    _spreadGovernment(lead) {
        for (const o of this.villages) if (o.kingdomId === lead.kingdomId) o.government = lead.government;
    },

    /** Taxes in, soldiers paid; an army the treasury cannot pay goes unpaid; a surplus pays builders. */
    _collectTaxes(v, members, workers, soldiers) {
        const prod = eraProductivity(v);
        v.treasury = Math.max(0, v.treasury ?? 0);
        v.treasury += workers * (TAX_PER_WORKER[v.taxRate] ?? TAX_PER_WORKER.normal) * prod * (1 - (v.unrest ?? 0) / 200);
        const upkeep = soldiers * SOLDIER_UPKEEP * prod;
        if (v.treasury >= upkeep) {
            v.treasury -= upkeep;
            v.unpaidArmy = false;
        } else {
            v.treasury = 0;
            v.unpaidArmy = true;
            for (const m of members) {
                if (m.role === 'soldier' && m.memory) m.memory.morale = Math.max(0, (m.memory.morale ?? 70) - UNPAID_MORALE);
            }
        }
        if (v.treasury >= TREASURY_RESERVE * prod + PUBLIC_WORKS_GOLD) {
            const bp = v.getPendingBlueprint?.();
            if (bp) {
                v.treasury -= PUBLIC_WORKS_GOLD;
                if (bp.addWork(PUBLIC_WORKS_WORK)) {
                    v.recalcMaxPop();
                    v.addTech(12, this.world);
                }
            }
        }
    },

    /** Stability drifts toward the government's legitimacy and answers famine, tax, unrest and pay. */
    _updateStability(v, famine) {
        const g = governmentOf(v.government);
        let d = (g.legitimacy - (v.stability ?? 75)) * STAB_LEGITIMACY_PULL;
        if (famine) d -= STAB_FAMINE;
        if (v.taxRate === 'high') d -= STAB_HIGH_TAX / g.taxTolerance;
        else if (v.taxRate === 'low') d += STAB_LOW_TAX;
        d -= (v.unrest ?? 0) * STAB_PER_UNREST;
        if (v.unpaidArmy) d -= STAB_UNPAID;
        if (v.rulerStatus === 'golden') d += STAB_GOLDEN;
        this._shiftStability(v, d);
    },

    /** Occupation unrest decays with time, garrison and low tax (high tax and famine stir it). */
    _updateUnrest(v, soldiers, famine) {
        if (!(v.unrest > 0)) {
            v.unrest = 0;
            return;
        }
        let decay = UNREST_DECAY + Math.min(UNREST_GARRISON_CAP, soldiers) * UNREST_PER_SOLDIER;
        if (v.taxRate === 'low') decay += UNREST_LOW_TAX;
        else if (v.taxRate === 'high') decay -= UNREST_HIGH_TAX;
        if (famine) decay -= UNREST_FAMINE;
        v.unrest = clamp(v.unrest - decay, 0, 100);
        if (v.unrest <= 0 && v.formerKingdomId != null) {
            v.formerKingdomId = null; // assimilated: the governor is simply its ruler now
            v.governorId = null;
            this._clearOccupiers(v, v.kingdomId);
        }
    },

    /** A restless province (unrest above UPRISING_UNREST) may rise; a garrison holds it down. */
    _tryUprising(v, members, soldiers) {
        if (v.formerKingdomId == null || !(v.unrest > UPRISING_UNREST)) return false;
        const g = governmentOf(v.government);
        const p = UPRISING_DAILY * ((v.unrest - UPRISING_UNREST) / (100 - UPRISING_UNREST)) * g.rebellionMult / (1 + soldiers * UPRISING_PER_SOLDIER);
        if (simRandom() >= p) return false;
        return this._uprising(v, members);
    },

    /**
     * Citizens who join a rebellion or an uprising, by loyalty (civ-intel T6): never the governor or
     * anyone at sea. A rebellion (no `occupierK`) takes the `max` grown citizens most ready to rebel
     * (least loyal, then most ambitious: rebelScore), never the ruler. An uprising against kingdom
     * `occupierK` is joined by the locals (not the men it sent: occupierKingdomId) whose loyalty is
     * below LOYALTY_REBEL, with the children; the loyal locals stay out. Children follow grown rebels:
     * with no disloyal adult there are no rebels at all.
     */
    _rebelParticipants(v, members, max = Infinity, occupierK = null) {
        const out = [];
        let grown = 0;
        for (const m of members) {
            if (m.onVesselId != null || m.id === v.governorId) continue;
            const child = !!m.isChild?.();
            if (occupierK != null) {
                if (m.occupierKingdomId === occupierK) continue;
                if (!child && loyaltyOf(m) >= LOYALTY_REBEL) continue;
            } else if (m.role === 'leader' || child) continue;
            if (!child) grown++;
            out.push(m);
        }
        if (grown === 0) return [];
        return topBy(out, rebelScore, max);
    },

    /** The occupiers of `v` (marked occupierKingdomId === k) are occupiers no more. */
    _clearOccupiers(v, k) {
        for (const e of this.entities) if (e.villageId === v.id && e.occupierKingdomId === k) e.occupierKingdomId = null;
    },

    /**
     * Province `v` throws off its masters: it rejoins its former kingdom when that still lives (or the
     * kingdom it founded), else it becomes independent and at war with its old masters. The governor and
     * the masters' soldiers go home; the rebels crown a ruler of their own.
     */
    _uprising(v, members) {
        const captorK = v.kingdomId;
        const captorName = v.kingdomName;
        const rebels = this._rebelParticipants(v, members, Infinity, captorK);
        if (rebels.length === 0) return false;
        const alive = (k) => k != null && this.villages.some((o) => o !== v && o.kingdomId === k);
        const restoreK = alive(v.formerKingdomId) ? v.formerKingdomId : (v.id !== captorK && alive(v.id) ? v.id : null);

        // The governor and the masters' men go home (to the captor's nearest town, if it has one).
        let home = null;
        let best = Infinity;
        for (const o of this.villages) {
            if (o === v || o.kingdomId !== captorK) continue;
            const d = Math.hypot(o.centerX - v.centerX, o.centerY - v.centerY);
            if (d < best) {
                best = d;
                home = o;
            }
        }
        const rising = new Set(rebels);
        for (const m of members) {
            if (rising.has(m) || m.onVesselId != null) continue;
            // Locals loyal to the masters do not rise, but they stay in their town.
            if (m.occupierKingdomId !== captorK && m.id !== v.governorId) continue;
            if (m.role === 'leader') m.role = 'soldier';
            m.occupierKingdomId = null; // home again
            if (!home) continue;
            const camp = this.getCampaign?.(m.campaignId);
            if (camp) camp.memberIds = camp.memberIds.filter((id) => id !== m.id);
            m.villageId = home.id;
            m.campaignId = null;
            m.homeBuildingId = null;
            m.workBuildingId = null;
            m.x = home.centerX + 0.5;
            m.y = home.centerY + 1.5;
            m.path = [];
        }
        for (const m of rebels) if (m.role === 'leader') m.role = 'worker';
        for (const [cid, camp] of Array.from(this.campaigns.entries())) {
            if (camp.villageId === v.id) this._disbandCampaign(cid);
        }

        // The people's race again (the town took its masters' race when it fell).
        const byRace = new Map();
        for (const m of rebels) if (RACES[m.race]?.isCivilized && Array.isArray(RACES[m.race].namePrefixes)) byRace.set(m.race, (byRace.get(m.race) ?? 0) + 1);
        let race = v.race;
        let most = 0;
        for (const [r, n] of byRace) if (n > most) [race, most] = [r, n];
        v.race = race;

        v.governorId = null;
        v.leaderId = null;
        v.leaderName = '';
        v.formerKingdomId = null;
        v.unrest = 0;
        v.stability = UPRISING_STABILITY;
        v.warTargetVillageId = null;
        v.captureProgress = 0;
        v.capturingKingdomId = null;
        v.activeTactic = null;
        if (restoreK != null) {
            const lord = this._kingdomLead(restoreK);
            v.kingdomId = restoreK;
            v.kingdomName = lord.kingdomName;
            v.color = lord.color;
            v.isCapital = restoreK === v.id;
            v.government = lord.government;
            this._adoptKingdomStance(v, lord);
            if (alive(captorK)) {
                this._adjustKingdomTrust(restoreK, captorK, -30);
                this._adjustKingdomTrust(captorK, restoreK, -30);
            }
        } else {
            v.kingdomId = v.id;
            v.kingdomName = v.name;
            v.isCapital = true;
            v.color = RACES[v.race]?.villageColor || v.color;
            v.government = governmentFor(v.race, v.techLevel);
            v.doctrine = pickDoctrine(v.race);
            v.trust = new Map();
            v.bloodFeuds = new Set();
            for (const o of this.villages) {
                if (o === v) continue;
                v.setRelation(o.id, 'peace');
                o.setRelation(v.id, 'peace');
            }
            if (alive(captorK)) {
                this._setKingdomRelation(v.kingdomId, captorK, 'war');
                this._adjustKingdomTrust(v.kingdomId, captorK, -50);
                this._adjustKingdomTrust(captorK, v.kingdomId, -50);
            }
        }
        this._townLost(captorK, STAB_TOWN_LOST, v);
        this._pruneDeadKingdoms();
        v.electNewLeader(rebels.filter((m) => m.villageId === v.id), this.world, false);
        this.world.logEvent('war', 'event.uprising', `${v.name}: ${captorName} → ${v.kingdomName}`, v.centerX, v.centerY);
        return true;
    },

    /**
     * Occupation of province `v` just taken by `captor` from kingdom `formerK` (`cession`: by treaty):
     * unrest by how many of its people are locals (not men the captor sent: occupierKingdomId), the
     * former kingdom remembered, the old ruler removed and a governor sent from the captor. A town its
     * former kingdom takes back is liberated instead (light unrest, no occupation): the previous
     * occupier's governor is removed and its men stay as ordinary subjects.
     */
    _occupy(v, captor, formerK, cession) {
        v.government = captor.government;
        const people = this.entities.filter((e) => e.villageId === v.id && e.isAlive());
        const removeRuler = () => {
            for (const e of people) {
                if (e.role === 'leader') {
                    e.role = 'worker';
                    e.caste = 'worker';
                }
            }
            v.leaderId = null;
            v.leaderName = '';
            v.governorId = null;
        };
        if (v.formerKingdomId != null && v.formerKingdomId === captor.kingdomId) {
            v.unrest = Math.min(v.unrest ?? 0, LIBERATION_UNREST);
            v.formerKingdomId = null;
            removeRuler();
            this._clearOccupiers(v, formerK);
            for (const e of people) e.loyalty = Math.max(loyaltyOf(e), LOYALTY_DEFAULT); // home again
            return;
        }
        // The conquered owe their new masters nothing (civ-intel T6).
        for (const e of people) if (e.occupierKingdomId !== captor.kingdomId) e.loyalty = Math.min(loyaltyOf(e), LOYALTY_CONQUERED);
        let locals = 0;
        for (const e of people) if (e.occupierKingdomId !== captor.kingdomId) locals++;
        const share = people.length ? locals / people.length : 1;
        v.unrest = clamp(Math.max(v.unrest ?? 0, (cession ? CESSION_UNREST : OCCUPATION_UNREST) * (0.3 + 0.7 * share)), 0, 100);
        v.formerKingdomId = formerK;
        // The previous occupier's men (a town changing masters again) are just its people now.
        if (formerK !== captor.kingdomId) this._clearOccupiers(v, formerK);
        removeRuler();
        const gov = this._pickGovernor(captor, people);
        if (!gov) return;
        const camp = this.getCampaign?.(gov.campaignId);
        if (camp) camp.memberIds = camp.memberIds.filter((id) => id !== gov.id);
        gov.villageId = v.id;
        gov.campaignId = null;
        gov.homeBuildingId = null;
        gov.workBuildingId = null;
        gov.isBannerBearer = false;
        gov.unitClass = null;
        gov.x = v.centerX + 0.5;
        gov.y = v.centerY + 1.5;
        gov.path = [];
        gov.role = 'leader';
        gov.caste = 'leader';
        gov.occupierKingdomId = captor.kingdomId;
        v.leaderId = gov.id;
        v.leaderName = gov.name;
        v.governorId = gov.id;
        v.refreshRulerStatus(gov.getLeaderScore());
        this.world.logEvent('crown', 'event.governor', `${v.name}: ${gov.name} (${captor.kingdomName})`, v.centerX, v.centerY);
    },

    /**
     * The captor's ablest steward (an adult who is not its ruler, not marching, not at sea) governs the
     * province; a captor with few people names one of the men it sent into the province (its garrison,
     * occupierKingdomId), never a local.
     */
    _pickGovernor(captor, provincePeople) {
        const fit = (e) => e.isAlive() && !e.isChild?.() && e.role !== 'leader' && e.campaignId == null && e.onVesselId == null;
        const score = (e) => e.leaderStats.stewardship * 2 + e.leaderStats.wisdom + e.leaderStats.diplomacy;
        let best = null;
        let adults = 0;
        for (const e of this.entities) {
            if (e.villageId !== captor.id || !e.isAlive() || e.isChild?.()) continue;
            adults++;
            if (fit(e) && (!best || score(e) > score(best))) best = e;
        }
        if (best && adults >= 3) return best;
        best = null;
        for (const e of provincePeople) {
            if (e.occupierKingdomId === captor.kingdomId && fit(e) && (!best || score(e) > score(best))) best = e;
        }
        return best;
    },

    /** Unrest on `captor` for the `newcomers` it annexed (lighter: scaled by their share of its people). */
    _annexUnrest(captor, newcomers, cession) {
        if (newcomers <= 0) return;
        const share = newcomers / Math.max(1, (captor.population ?? 0) + newcomers);
        captor.unrest = clamp((captor.unrest ?? 0) + ANNEX_UNREST * share * (cession ? 0.75 : 1), 0, 100);
    },

    /** Share of the population a village keeps under arms: era of war, feud, race temper; less when unpaid. */
    _levyRatio(v) {
        const inBloodFeud = v.bloodFeuds && v.bloodFeuds.size > 0 && v.isAtWar();
        const agg = RACES[v.race]?.aggression ?? 0.35;
        const ratio = inBloodFeud ? 0.50 : (v.isAtWar() ? 0.42 : 0.15 + agg * 0.2);
        return v.unpaidArmy ? ratio * UNPAID_LEVY : ratio;
    },

    /** Pays a wave's marching cost from `v`'s treasury; when it cannot, the wave marches angry (false). */
    _payWave(v, soldiers) {
        const cost = soldiers.length * WAVE_COST_PER_SOLDIER * eraProductivity(v);
        if ((v.treasury ?? 0) >= cost) {
            v.treasury -= cost;
            return true;
        }
        v.treasury = 0;
        for (const s of soldiers) if (s.memory) s.memory.morale = Math.max(0, (s.memory.morale ?? 70) - UNPAID_WAVE_MORALE);
        return false;
    },
};
