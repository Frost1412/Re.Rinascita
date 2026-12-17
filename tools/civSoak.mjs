#!/usr/bin/env node
/**
 * Civilisation soak: headless worlds run for N years on several seeds (in parallel child processes),
 * reporting how the realms live — villages / population / kingdoms over time, era progress, deaths per
 * 100 citizen-years by era and cause, campaigns and conquests, diplomacy counts, war<->peace relation
 * flips, kingdom-level wars declared (by the declaring kingdom's race) and peaces made, campaigns by
 * attacker race and by side (the war's aggressor or its defender), the citizens' decision sources and decisions per era (share of each macro-action at decision
 * time), the village culture tables' non-zero cells at year 100 (or the last year when shorter), internal
 * strife (rebellions, coups, uprisings), government reforms, the fewest villages per seed, the population
 * plateau (mean over the second half), treaties (formed / renewed / broken / expired by type, calls to
 * arms, betrayals, seeds with each type), the citizens' minds (share of adults with an active goal by era,
 * self_pursuit windows that advanced a goal, goal completions by kind, emigrations, protests), state
 * policy (decrees issued by kingdom era band and what the old fixed chain would have issued in the same
 * state, the council's reward per T5+ kingdom and its trend over the kingdom's T5+ life, the share of
 * town decisions that issued the council's decree) and speed (sim-years per second).
 *
 *   node tools/civSoak.mjs --seeds 11-22 --years 200 [--preset continents] [--jobs N] [--out file.json]
 *
 * --seeds takes a range (11-22), a list (11,14,20) or a single seed. --jobs defaults to
 * min(seeds, cpu count). Every world.logEvent key is counted automatically (summary.events), so new
 * events show up without editing this tool.
 *
 * Library use (tests): runSeed({ seed, years, preset }) returns one seed's raw counts (synchronous,
 * instrumentation restored afterwards); mergeRuns(runs) builds the summary; formatSummary prints it.
 */
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { Village } from '../js/village.js';
import { MACRO_ACTION_IDS, MacroAction } from '../js/rlBrain.js';

export const TICKS_PER_YEAR = 120;
const TICK_DT = 1 / 20;
const ERAS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
/** Year at which the culture tables' non-zero cells are counted (the run's last year when shorter). */
export const CULTURE_CELLS_YEAR = 100;
/** A T5+ kingdom's council reward series needs this many updates for a trend. */
export const COUNCIL_TREND_MIN = 4;
/** Diplomacy / internal-politics events the summary lists explicitly (all events are counted anyway). */
export const KEY_EVENTS = Object.freeze([
    'event.war', 'event.mobilize', 'event.peace', 'event.peaceRejected', 'event.tribute', 'event.royalMarriage',
    'event.confederation', 'event.crisisPact', 'event.rebellion', 'event.coup', 'event.uprising', 'event.reform',
    'event.conquest', 'event.annexed',
]);

const inc = (o, k, n = 1) => {
    o[k] = (o[k] || 0) + n;
};
const inc2 = (o, a, b, n = 1) => {
    inc((o[a] ||= {}), b, n);
};
const eraOf = (v) => (v ? v.techLevel ?? 1 : 0);
const eraKey = (v) => (v ? `T${Math.max(1, eraOf(v))}` : null);

/** Death cause of a citizen being removed: war (killed by a civilised foe), beast, hunger or other. */
function causeOf(e) {
    const src = e._soakHitBy;
    if (src?.raceDef?.isCivilized) return 'war';
    if (src) return 'beast';
    if (e.hunger >= 95) return 'hunger';
    return 'other';
}

/**
 * Counts `ai`'s conquests into R.conquests (annex when the captor borders the city, else a province)
 * and towns ceded by a peace treaty (opts.cession) apart, into R.cessions, by the town's era. Every
 * argument reaches the real _conquerVillage.
 */
export function hookConquests(ai, R) {
    const conquer = ai._conquerVillage.bind(ai);
    ai._conquerVillage = (v, captor, members, opts) => {
        if (opts?.cession) inc(R.cessions, eraKey(v));
        else {
            const annex = ai._bordersTouchOrNear(captor, v, 28) && captor.id !== v.id;
            inc(R.conquests[annex ? 'annex' : 'province'], eraKey(v));
        }
        return conquer(v, captor, members, opts);
    };
}

/** Treaty types a seed's presence is reported for (truces are everywhere). */
export const TREATY_TYPES_TRACKED = Object.freeze(['nap', 'alliance', 'marriage', 'vassal']);
/** Ways a treaty can end that count as broken (anything else — expiry, a realm gone — is not). */
const BROKEN_REASONS = new Set(['betrayal', 'independence', 'lapsed', 'default']);

/**
 * Counts `ai`'s treaties into R.treaties: { formed: {type: n}, renewed: {type: n}, ended: {type:
 * {reason: n}} }. A treaty is formed when its key first enters ai.treaties (a later set on the same
 * key is an extension); it ends through ai._endTreaty(key, reason) (missing before civ-intel T5: then
 * only formations are counted); ai._renewTreaty(key) counts a renewal.
 */
export function hookTreaties(ai, R) {
    const T = (R.treaties = { formed: {}, renewed: {}, ended: {} });
    const store = ai.treaties;
    const set = store.set.bind(store);
    store.set = (key, t) => {
        if (!store.has(key)) inc(T.formed, t?.type ?? '?');
        return set(key, t);
    };
    if (typeof ai._endTreaty === 'function') {
        const end = ai._endTreaty.bind(ai);
        ai._endTreaty = (key, reason, ...rest) => {
            const t = store.get(key);
            if (t) inc2(T.ended, t.type, reason ?? 'other');
            return end(key, reason, ...rest);
        };
    }
    if (typeof ai._renewTreaty === 'function') {
        const renew = ai._renewTreaty.bind(ai);
        ai._renewTreaty = (key, ...rest) => {
            const t = store.get(key);
            if (t) inc(T.renewed, t.type);
            return renew(key, ...rest);
        };
    }
}

/**
 * Counts citizens' goals into R.goals (civ-intel T6): `proto._advanceGoal` raising a goal's progress or
 * `proto._completeGoal` marks the citizen as having advanced its goal (completions are also counted
 * by era (`eraOf(entity)`) and kind); `decision(e, prevAction, era)`, called whenever citizen `e`
 * takes a decision, closes its last window — counted in spWindows (and spAdvanced when the goal
 * advanced during it) when that window's action was SELF_PURSUIT. Prototypes without the goal
 * methods (before T6) are left untouched. `restore()` removes the hooks.
 */
export function hookGoals(proto, R, eraOf) {
    const G = (R.goals ||= { adults: {}, active: {}, spWindows: {}, spAdvanced: {}, completed: {} });
    const advanced = new WeakSet();
    const own = (k) => Object.prototype.hasOwnProperty.call(proto, k);
    const saved = { adv: [own('_advanceGoal'), proto._advanceGoal], done: [own('_completeGoal'), proto._completeGoal] };
    if (typeof saved.adv[1] === 'function') {
        const orig = saved.adv[1];
        proto._advanceGoal = function soakAdvanceGoal(...args) {
            const goal = this.goal;
            const before = goal?.progress ?? 0;
            const out = orig.apply(this, args);
            if (this.goal !== goal || (this.goal?.progress ?? 0) > before) advanced.add(this);
            return out;
        };
    }
    if (typeof saved.done[1] === 'function') {
        const orig = saved.done[1];
        proto._completeGoal = function soakCompleteGoal(...args) {
            if (this.goal) {
                inc2(G.completed, eraOf(this) ?? '?', this.goal.kind);
                advanced.add(this);
            }
            return orig.apply(this, args);
        };
    }
    return {
        decision(e, prevAction, era) {
            if (prevAction === MacroAction.SELF_PURSUIT && era) {
                inc(G.spWindows, era);
                if (advanced.has(e)) inc(G.spAdvanced, era);
            }
            advanced.delete(e);
        },
        restore() {
            for (const [k, [had, fn]] of [['_advanceGoal', saved.adv], ['_completeGoal', saved.done]]) {
                if (had) proto[k] = fn;
                else delete proto[k];
            }
        },
    };
}

/** Era band of a kingdom era for the decree counts: T1, T2-T3, T4, T5+. */
export function decreeBand(era) {
    return era >= 5 ? 'T5+' : era === 4 ? 'T4' : era >= 2 ? 'T2-T3' : 'T1';
}

/**
 * Counts every decree a village issues (`proto.evaluateDecree(world, ai)`) into R.decrees.issued by
 * its kingdom's era band (ai._kingdomEra, else the village's era), and into R.decrees.fixed the decree
 * the old fixed chain would have issued in the same state (`this.fixedChainDecree(world, ai)` from
 * civ-intel T7; before it, the decree issued is the fixed chain's). When the town's kingdom council
 * has a decree in force (`ai._councilArm(kingdomId)`, civ-intel T7), the town's decision is also
 * counted into R.decrees.follow: towns[arm] for every such decision, followed[arm] when the town
 * issued the council's decree. Returns restore().
 */
export function hookDecrees(proto, R) {
    const D = (R.decrees ||= { issued: {}, fixed: {} });
    const F = (D.follow ||= { towns: {}, followed: {} });
    const had = Object.prototype.hasOwnProperty.call(proto, 'evaluateDecree');
    const orig = proto.evaluateDecree;
    proto.evaluateDecree = function soakEvaluateDecree(world, ai = null, ...rest) {
        const out = orig.call(this, world, ai, ...rest);
        const era = ai?._kingdomEra ? ai._kingdomEra(this.kingdomId) : eraOf(this);
        const band = decreeBand(era);
        const issued = this.activeDecree ?? out;
        inc2(D.issued, band, issued);
        inc2(D.fixed, band, typeof this.fixedChainDecree === 'function' ? this.fixedChainDecree(world, ai) : issued);
        const arm = typeof ai?._councilArm === 'function' ? ai._councilArm(this.kingdomId) : null;
        if (arm) {
            inc(F.towns, arm);
            if (issued === arm) inc(F.followed, arm);
        }
        return out;
    };
    return () => {
        if (had) proto.evaluateDecree = orig;
        else delete proto.evaluateDecree;
    };
}

/**
 * Records the kingdom council's learning (civ-intel T7): every `ai._councilLearn(k, ctx, arm, reward)`
 * appends [year, reward] to R.council.rewards[k] and counts the arm by context (bit 1 of ctx: at war).
 * An AI without a council is left alone.
 */
export function hookCouncil(ai, R) {
    const C = (R.council ||= { rewards: {}, arms: {} });
    if (typeof ai._councilLearn !== 'function') return;
    const learn = ai._councilLearn.bind(ai);
    ai._councilLearn = (k, ctx, arm, reward, ...rest) => {
        (C.rewards[k] ||= []).push([Math.round((ai.aiTick / TICKS_PER_YEAR) * 10) / 10, reward]);
        inc2(C.arms, ctx & 1 ? 'war' : 'peace', arm);
        return learn(k, ctx, arm, reward, ...rest);
    };
}

/**
 * Runs one seed for `years` sim-years and returns its raw counts. Prototype hooks (damage source,
 * relation changes) are removed again before returning, so the caller's process is left untouched.
 */
export function runSeed({ seed, years, preset = 'continents' }) {
    const w = new World(120, 120, 16);
    w.generate(preset, seed);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    let year = 1;

    const R = {
        seed, years, preset,
        events: {}, eventFirstYear: {},
        deaths: {}, deathsOldAge: {}, citizenYears: {},
        campaigns: { byAttackerRace: {}, byKind: {}, byRacePair: {}, outcomes: {}, byAggressorRace: {} },
        wars: { declaredByRace: {}, peaces: 0, peacesByRacePair: {} },
        conquests: { annex: {}, province: {} }, cessions: {},
        flips: {}, pairYears: 0,
        actions: {}, sources: {}, decisions: {}, culture: null,
        perYear: [], villages: {}, raceExtinct: [],
        decrees: { issued: {}, fixed: {}, follow: { towns: {}, followed: {} } }, council: { rewards: {}, arms: {} },
    };

    // ---- events (every key, automatically)
    const logEvent = w.logEvent.bind(w);
    w.logEvent = (icon, key, payload = '', x, y) => {
        inc(R.events, key);
        if (!(key in R.eventFirstYear)) R.eventFirstYear[key] = year;
        return logEvent(icon, key, payload, x, y);
    };
    // ---- deaths (last hitter tells war from beast)
    const takeDamage = Entity.prototype.takeDamage;
    Entity.prototype.takeDamage = function soakTakeDamage(amount, opts) {
        if (this.rl) this._soakHitBy = opts?.source ?? null;
        return takeDamage.call(this, amount, opts);
    };
    const removeEntity = ai._removeEntity.bind(ai);
    ai._removeEntity = (e, i) => {
        if (e.rl && !e.isAlive()) {
            const era = eraKey(ai.villageMap.get(e.villageId));
            if (!era) return removeEntity(e, i);
            if (e.age < e.maxAge) inc2(R.deaths, era, causeOf(e));
            else inc(R.deathsOldAge, era);
        }
        return removeEntity(e, i);
    };
    // ---- kingdom wars and peaces (every kingdom-level relation change goes through _setKingdomRelation;
    // the first kingdom of a declaration is the one declaring)
    const pairKey = (kA, kB) => (kA < kB ? `${kA}:${kB}` : `${kB}:${kA}`);
    const aggressorOf = new Map();
    const kingdomsAtWar = (kA, kB) => ai.villages.some((va) => va.kingdomId === kA &&
        ai.villages.some((vb) => vb.kingdomId === kB && va.isAtWarWith(vb.id)));
    const raceOfKingdom = (k) => (ai.villageMap.get(k)?.kingdomId === k ? ai.villageMap.get(k) : ai.villages.find((v) => v.kingdomId === k))?.race ?? '?';
    const setKingdomRelation = ai._setKingdomRelation.bind(ai);
    ai._setKingdomRelation = (kA, kB, status) => {
        if (kA !== kB) {
            const was = kingdomsAtWar(kA, kB);
            if (status === 'war' && !was) {
                inc(R.wars.declaredByRace, raceOfKingdom(kA));
                aggressorOf.set(pairKey(kA, kB), kA);
            } else if (status === 'peace' && was) {
                R.wars.peaces++;
                inc(R.wars.peacesByRacePair, [raceOfKingdom(kA), raceOfKingdom(kB)].sort().join('/'));
            }
        }
        return setKingdomRelation(kA, kB, status);
    };
    // ---- campaigns
    const setCampaign = ai.campaigns.set.bind(ai.campaigns);
    ai.campaigns.set = (id, camp) => {
        if (!ai.campaigns.has(id)) {
            const a = ai.villageMap.get(camp.villageId);
            const t = ai.villageMap.get(camp.targetVillageId);
            const kind = camp.isRaid ? 'raid' : camp.isNaval ? 'naval' : 'campaign';
            inc(R.campaigns.byKind, kind);
            inc(R.campaigns.byAttackerRace, a?.race ?? '?');
            inc(R.campaigns.byRacePair, `${a?.race ?? '?'}->${t?.race ?? '?'}`);
            // Launched by the kingdom that declared this war (aggressor) or by the side defending.
            const agg = a && t ? aggressorOf.get(pairKey(a.kingdomId, t.kingdomId)) : undefined;
            if (agg === a?.kingdomId) inc(R.campaigns.byAggressorRace, a.race);
        }
        return setCampaign(id, camp);
    };
    const disband = ai._disbandCampaign.bind(ai);
    ai._disbandCampaign = (id, outcome = null) => {
        const c = ai.campaigns.get(id);
        if (c) inc(R.campaigns.outcomes, `${c.isRaid ? 'raid' : 'campaign'}:${outcome ?? 'none'}`);
        return disband(id, outcome);
    };
    // ---- war<->peace flips, each village pair counted once
    const setRelation = Village.prototype.setRelation;
    Village.prototype.setRelation = function soakSetRelation(otherId, status) {
        const prev = this.diplomacy.get(otherId);
        if (prev && prev !== status && otherId !== this.id && this.id < otherId) {
            const o = ai.villageMap.get(otherId);
            inc2(R.flips, [this.race, o?.race ?? '?'].sort().join('/'), status === 'war' ? 'toWar' : 'toPeace');
        }
        return setRelation.call(this, otherId, status);
    };
    hookConquests(ai, R);
    hookTreaties(ai, R);
    hookCouncil(ai, R);
    const restoreDecrees = hookDecrees(Village.prototype, R);
    const goals = hookGoals(Entity.prototype, R, (e) => eraKey(ai.villageMap.get(e.villageId)));
    // ---- decisions: the macro-action each citizen picks, counted when it is picked
    const rlTick = Entity.prototype._rlTick;
    Entity.prototype._rlTick = function soakRlTick(dt, aiSys, village, ...rest) {
        const before = this.rl?.decisions ?? 0;
        const prevAction = this.rl?.action ?? -1;
        const out = rlTick.call(this, dt, aiSys, village, ...rest);
        if (this.rl && this.rl.decisions > before) {
            inc2(R.decisions, eraKey(village), MACRO_ACTION_IDS[this.rl.action] ?? 'none');
            goals.decision(this, prevAction, eraKey(village));
        }
        return out;
    };
    const cultureYear = Math.min(CULTURE_CELLS_YEAR, years);
    const countCulture = () => {
        let cells = 0;
        for (const v of ai.villages) {
            const q = v.rlCulture?.qTable;
            if (q) for (let i = 0; i < q.length; i++) if (q[i] !== 0) cells++;
        }
        R.culture = { year: cultureYear, villages: ai.villages.length, cells };
    };
    const removeVillage = ai._removeVillage.bind(ai);
    ai._removeVillage = (v) => {
        if (!ai.villages.some((o) => o !== v && o.race === v.race)) R.raceExtinct.push({ year, race: v.race });
        return removeVillage(v);
    };

    const sampleDecisions = () => {
        for (const e of ai.entities) {
            const era = e.rl && e.isAlive() ? eraKey(ai.villageMap.get(e.villageId)) : null;
            if (!era) continue;
            inc2(R.actions, era, MACRO_ACTION_IDS[e.rl.action] ?? 'none');
            inc2(R.sources, era, e.rl.lastSource || '?');
            if (!e.isChild()) {
                inc(R.goals.adults, era);
                if (e.goal) inc(R.goals.active, era);
            }
        }
    };

    const t0 = performance.now();
    try {
        const ticks = Math.round(years * TICKS_PER_YEAR);
        for (let t = 1; t <= ticks; t++) {
            w.step();
            ai.step(TICK_DT);
            year = Math.floor(w.tickCount / TICKS_PER_YEAR) + 1;
            if (t % 30 === 0) sampleDecisions();
            if (t % 20 === 0) {
                for (const v of ai.villages) {
                    const L = (R.villages[v.id] ||= { race: v.race, born: year, maxEra: eraOf(v), t6Year: null });
                    L.maxEra = Math.max(L.maxEra, eraOf(v));
                    if (eraOf(v) >= 6 && L.t6Year == null) L.t6Year = year;
                }
            }
            if (t % TICKS_PER_YEAR === 0) {
                const eraCnt = [0, 0, 0, 0, 0, 0];
                let pop = 0;
                let maxEra = 0;
                let atWar = 0;
                for (const v of ai.villages) {
                    eraCnt[Math.max(1, eraOf(v)) - 1]++;
                    pop += v.population;
                    maxEra = Math.max(maxEra, eraOf(v));
                    if (v.isAtWar()) atWar++;
                }
                let citizens = 0;
                for (const e of ai.entities) {
                    if (!e.rl || !e.isAlive()) continue;
                    citizens++;
                    const era = eraKey(ai.villageMap.get(e.villageId));
                    if (era) inc(R.citizenYears, era);
                }
                const n = ai.villages.length;
                R.pairYears += (n * (n - 1)) / 2;
                R.perYear.push({
                    y: t / TICKS_PER_YEAR, villages: n, kingdoms: new Set(ai.villages.map((v) => v.kingdomId)).size,
                    pop, citizens, maxEra, eraCnt, atWar, campaigns: ai.campaigns.size,
                });
                if (t === cultureYear * TICKS_PER_YEAR) countCulture();
            }
        }
    } finally {
        Entity.prototype.takeDamage = takeDamage;
        Village.prototype.setRelation = setRelation;
        Entity.prototype._rlTick = rlTick;
        goals.restore();
        restoreDecrees();
    }
    R.simSec = (performance.now() - t0) / 1000;
    R.simYearsPerSec = years / Math.max(1e-9, R.simSec);
    R.finalVillages = ai.villages.length;
    return R;
}

const sumObj = (runs, pick) => {
    const o = {};
    for (const r of runs) for (const [k, v] of Object.entries(pick(r) || {})) inc(o, k, v);
    return o;
};
const sumObj2 = (runs, pick) => {
    const o = {};
    for (const r of runs) for (const [a, m] of Object.entries(pick(r) || {})) for (const [b, v] of Object.entries(m)) inc2(o, a, b, v);
    return o;
};
const round = (n, d = 2) => Number(n.toFixed(d));
const median = (xs) => {
    const s = xs.filter((x) => x != null).sort((a, b) => a - b);
    return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

/** Merges per-seed raw runs into the summary (counts summed over seeds, rates derived). */
export function mergeRuns(runs) {
    const years = Math.max(...runs.map((r) => r.years));
    const S = {
        nSeeds: runs.length,
        seeds: runs.map((r) => r.seed),
        years,
        preset: runs[0]?.preset,
        simYearsPerSec: round(runs.reduce((n, r) => n + r.simYearsPerSec, 0) / Math.max(1, runs.length)),
        simYearsPerSecBySeed: runs.map((r) => round(r.simYearsPerSec)),
    };
    S.events = Object.fromEntries(Object.entries(sumObj(runs, (r) => r.events)).sort((a, b) => b[1] - a[1]));
    S.eventFirstYearMin = Object.fromEntries(Object.keys(S.events).map((k) => [k, Math.min(...runs.map((r) => r.eventFirstYear[k] ?? Infinity))]));
    S.keyEvents = Object.fromEntries(KEY_EVENTS.map((k) => [k.replace('event.', ''), S.events[k] || 0]));

    // Timeline: 10 buckets over the run, averages over seeds and years.
    const span = Math.max(1, Math.ceil(years / 10));
    S.timeline = [];
    for (let y0 = 0; y0 < years; y0 += span) {
        const rows = runs.flatMap((r) => r.perYear.filter((p) => p.y > y0 && p.y <= y0 + span));
        if (!rows.length) continue;
        const m = (f) => round(rows.reduce((n, p) => n + f(p), 0) / rows.length, 1);
        S.timeline.push({
            years: `${y0 + 1}-${Math.min(years, y0 + span)}`, villages: m((p) => p.villages), kingdoms: m((p) => p.kingdoms),
            pop: m((p) => p.pop), maxEra: m((p) => p.maxEra), atWar: m((p) => p.atWar), campaigns: m((p) => p.campaigns),
        });
    }

    // Era progress: first year any village reached T2..T6 (per seed), villages that reached T6.
    S.firstEraYear = Object.fromEntries([2, 3, 4, 5, 6].map((e) => [`T${e}`, runs.map((r) => r.perYear.find((p) => p.maxEra >= e)?.y ?? null)]));
    S.firstEraYearMedian = Object.fromEntries(Object.entries(S.firstEraYear).map(([k, xs]) => [k, median(xs)]));
    S.villagesReachingT6 = runs.map((r) => Object.values(r.villages).filter((L) => L.t6Year != null).length);
    S.villagesEver = runs.map((r) => Object.keys(r.villages).length);
    // Internal politics and the realms' resilience: rebellions + coups + uprisings, government reforms,
    // the fewest villages each seed had in any year, and the population plateau (mean world population
    // over the second half of the run, averaged over seeds).
    S.internalStrife = S.keyEvents.rebellion + S.keyEvents.coup + S.keyEvents.uprising;
    S.reforms = S.keyEvents.reform;
    S.minVillages = runs.map((r) => Math.min(...r.perYear.map((p) => p.villages)));
    const plateau = runs.map((r) => {
        const rows = r.perYear.filter((p) => p.y > r.years / 2);
        return rows.reduce((n, p) => n + p.pop, 0) / Math.max(1, rows.length);
    });
    S.popPlateau = round(plateau.reduce((n, x) => n + x, 0) / Math.max(1, plateau.length), 1);
    S.finalVillages = runs.map((r) => r.finalVillages);
    S.raceExtinct = runs.map((r) => r.raceExtinct.map((x) => `${x.race}@${x.year}`));

    // Deaths per 100 citizen-years by era and cause (old age excluded).
    const deaths = sumObj2(runs, (r) => r.deaths);
    const cy = sumObj(runs, (r) => r.citizenYears);
    S.citizenYears = cy;
    S.deathsPer100 = {};
    for (const era of ERAS) {
        if (!cy[era]) continue;
        const d = deaths[era] || {};
        const rate = (n) => round((100 * (n || 0)) / cy[era]);
        S.deathsPer100[era] = { all: rate(Object.values(d).reduce((n, x) => n + x, 0)), war: rate(d.war), beast: rate(d.beast), hunger: rate(d.hunger), other: rate(d.other) };
    }
    S.deathsOldAge = sumObj(runs, (r) => r.deathsOldAge);

    S.campaigns = {
        byAttackerRace: sumObj(runs, (r) => r.campaigns.byAttackerRace),
        byKind: sumObj(runs, (r) => r.campaigns.byKind),
        byRacePair: sumObj(runs, (r) => r.campaigns.byRacePair),
        outcomes: sumObj(runs, (r) => r.campaigns.outcomes),
    };
    S.campaigns.byAggressorRace = sumObj(runs, (r) => r.campaigns.byAggressorRace);
    // Share of campaigns (raids included, and without them) launched by non-orc villages, and of all
    // campaigns those launched by a non-orc kingdom that declared the war.
    const all = Object.values(S.campaigns.byAttackerRace).reduce((n, x) => n + x, 0);
    const orc = S.campaigns.byAttackerRace.orc || 0;
    const raids = S.campaigns.byKind.raid || 0;
    const aggNonOrc = Object.entries(S.campaigns.byAggressorRace).reduce((n, [r, x]) => n + (r === 'orc' ? 0 : x), 0);
    S.campaigns.nonOrcShare = round((all - orc) / Math.max(1, all), 3);
    S.campaigns.nonOrcShareNoRaids = round((all - orc) / Math.max(1, all - raids), 3); // raids are orc-only
    S.campaigns.nonOrcAggressorShare = round(aggNonOrc / Math.max(1, all), 3);
    S.wars = {
        declaredByRace: sumObj(runs, (r) => r.wars?.declaredByRace),
        peaces: runs.reduce((n, r) => n + (r.wars?.peaces ?? 0), 0),
        peacesByRacePair: sumObj(runs, (r) => r.wars?.peacesByRacePair),
    };
    S.conquests = { annex: sumObj(runs, (r) => r.conquests.annex), province: sumObj(runs, (r) => r.conquests.province) };
    S.conquests.victimsT3plus = ['T3', 'T4', 'T5', 'T6'].reduce((n, e) => n + (S.conquests.annex[e] || 0) + (S.conquests.province[e] || 0), 0);
    S.cessions = sumObj(runs, (r) => r.cessions);
    S.cessionsT3plus = ['T3', 'T4', 'T5', 'T6'].reduce((n, e) => n + (S.cessions[e] || 0), 0);

    // Treaties: formed / renewed / ended (by type and reason; broken = betrayal, independence, a lapsed
    // alliance or an unpaid tribute; expired = ran out), calls to arms, betrayals per non-truce treaty
    // formed, and the seeds where each type was formed at least once (and all of NAP, alliance, vassalage).
    const ended = sumObj2(runs, (r) => r.treaties?.ended);
    const broken = {};
    const expired = {};
    let betrayals = 0;
    for (const [type, reasons] of Object.entries(ended)) {
        for (const [reason, n] of Object.entries(reasons)) {
            if (reason === 'betrayal') betrayals += n;
            if (BROKEN_REASONS.has(reason)) inc(broken, type, n);
            else if (reason === 'expired') inc(expired, type, n);
        }
    }
    const formed = sumObj(runs, (r) => r.treaties?.formed);
    const formedNonTruce = Object.entries(formed).reduce((n, [type, x]) => n + (type === 'truce' ? 0 : x), 0);
    const has = (r, type) => (r.treaties?.formed?.[type] ?? 0) > 0;
    S.treaties = {
        formed, renewed: sumObj(runs, (r) => r.treaties?.renewed), ended, broken, expired,
        callToArms: S.events['event.callToArms'] || 0,
        betrayals,
        betrayalRate: round(betrayals / Math.max(1, formedNonTruce), 3),
        seedsWith: Object.fromEntries(TREATY_TYPES_TRACKED.map((type) => [type, runs.filter((r) => has(r, type)).length])),
        seedsWithAll: runs.filter((r) => ['nap', 'alliance', 'vassal'].every((type) => has(r, type))).length,
    };

    // war<->peace flips: per race pair (summed over seeds, scaled to 100 years — the scratch baseline's
    // unit) and per village pair per 100 years (flips / village-pair-years).
    const flips = sumObj2(runs, (r) => r.flips);
    const pairYears = runs.reduce((n, r) => n + r.pairYears, 0);
    let totalFlips = 0;
    S.flips = { byRacePair: {}, per100yByRacePair: {} };
    for (const [pair, f] of Object.entries(flips)) {
        S.flips.byRacePair[pair] = { toWar: f.toWar || 0, toPeace: f.toPeace || 0 };
        S.flips.per100yByRacePair[pair] = round(((f.toWar || 0) * 100) / years, 1);
        totalFlips += (f.toWar || 0) + (f.toPeace || 0);
    }
    S.flips.total = totalFlips;
    S.flips.perVillagePairPer100y = round((100 * totalFlips) / Math.max(1, pairYears), 3);

    // Decision sources: self_will share by era.
    S.sources = sumObj2(runs, (r) => r.sources);
    S.selfWillShare = {};
    for (const era of ERAS) {
        const s = S.sources[era];
        if (!s) continue;
        const total = Object.values(s).reduce((n, x) => n + x, 0);
        S.selfWillShare[era] = round((s.self_will || 0) / Math.max(1, total), 3);
    }
    S.actions = sumObj2(runs, (r) => r.actions);

    // Decisions: share of each macro-action among the decisions taken in each era.
    S.decisions = sumObj2(runs, (r) => r.decisions);
    S.decisionShare = {};
    for (const era of ERAS) {
        const d = S.decisions[era];
        if (!d) continue;
        const total = Object.values(d).reduce((n, x) => n + x, 0);
        S.decisionShare[era] = Object.fromEntries(Object.entries(d).map(([a, n]) => [a, round(n / Math.max(1, total), 3)]));
    }
    S.forageSafeShareT6 = S.decisionShare.T6?.forage_safe ?? 0;
    S.followDecreeShareT5 = S.decisionShare.T5?.follow_decree ?? 0;

    // Citizens' minds: share of sampled adults with an active goal by era (and over T5–T6 together),
    // self_pursuit windows that advanced the citizen's goal, completions by kind, emigrations, protests.
    const adults = sumObj(runs, (r) => r.goals?.adults);
    const active = sumObj(runs, (r) => r.goals?.active);
    const spWindows = sumObj(runs, (r) => r.goals?.spWindows);
    const spAdvanced = sumObj(runs, (r) => r.goals?.spAdvanced);
    const total = (o) => Object.values(o).reduce((n, x) => n + x, 0);
    const completedByEra = sumObj2(runs, (r) => r.goals?.completed);
    const completed = {};
    for (const kinds of Object.values(completedByEra)) for (const [k, n] of Object.entries(kinds)) inc(completed, k, n);
    S.goals = {
        activeShare: Object.fromEntries(ERAS.filter((e) => adults[e]).map((e) => [e, round((active[e] || 0) / adults[e], 3)])),
        activeShareT5T6: round(((active.T5 || 0) + (active.T6 || 0)) / Math.max(1, (adults.T5 || 0) + (adults.T6 || 0)), 3),
        selfPursuitWindows: total(spWindows),
        selfPursuitAdvanced: total(spAdvanced),
        selfPursuitAdvanceShare: round(total(spAdvanced) / Math.max(1, total(spWindows)), 3),
        selfPursuitByEra: Object.fromEntries(Object.entries(spWindows).map(([e, n]) => [e, { windows: n, advanced: spAdvanced[e] || 0 }])),
        completed,
        completedByEra,
        completedTotal: total(completed),
    };
    S.emigrations = S.events['event.emigration'] || 0;
    S.protests = S.events['event.protest'] || 0;

    // State policy: decrees issued by kingdom era band and the fixed chain's in the same states, as
    // counts and shares, and the total variation distance of T5+ from T2-T3 and from the fixed chain.
    const issued = sumObj2(runs, (r) => r.decrees?.issued);
    const fixed = sumObj2(runs, (r) => r.decrees?.fixed);
    const shares = (o) => Object.fromEntries(Object.entries(o).map(([band, d]) => {
        const n = Object.values(d).reduce((a, x) => a + x, 0);
        return [band, Object.fromEntries(Object.entries(d).map(([k, x]) => [k, round(x / Math.max(1, n), 3)]))];
    }));
    const share = shares(issued);
    const fixedShare = shares(fixed);
    const tvd = (p = {}, q = {}) => {
        let s = 0;
        for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) s += Math.abs((p[k] || 0) - (q[k] || 0));
        return round(s / 2, 3);
    };
    S.decrees = {
        issued, fixed, share, fixedShare,
        tvd: { t5VsT2T3: tvd(share['T5+'], share['T2-T3']), t5VsFixed: tvd(share['T5+'], fixedShare['T5+']), t4VsFixed: tvd(share.T4, fixedShare.T4) },
    };
    // Council follow rate: of the town decisions taken while the kingdom council had a decree in
    // force, the share that issued it (overall and by the council's decree).
    const fTowns = sumObj(runs, (r) => r.decrees?.follow?.towns);
    const fFollowed = sumObj(runs, (r) => r.decrees?.follow?.followed);
    const fN = Object.values(fTowns).reduce((a, x) => a + x, 0);
    const fK = Object.values(fFollowed).reduce((a, x) => a + x, 0);
    S.decrees.councilFollow = {
        towns: fN,
        followed: fK,
        rate: round(fK / Math.max(1, fN), 3),
        byArm: Object.fromEntries(Object.entries(fTowns).map(([arm, n]) => [arm, { towns: n, rate: round((fFollowed[arm] || 0) / Math.max(1, n), 3) }])),
    };
    // Council reward per T5+ kingdom (at least COUNCIL_TREND_MIN updates): the mean reward, the OLS slope
    // of reward over its updates, the share of kingdoms whose slope is non-negative, and the mean of
    // (second-half mean - first-half mean); arms the council played at war and at peace.
    const trends = [];
    let updates = 0;
    let rewardSum = 0;
    for (const r of runs) {
        for (const series of Object.values(r.council?.rewards ?? {})) {
            const ys = series.map((p) => p[1]);
            updates += ys.length;
            rewardSum += ys.reduce((a, x) => a + x, 0);
            if (ys.length < COUNCIL_TREND_MIN) continue;
            const n = ys.length;
            const mx = (n - 1) / 2;
            const my = ys.reduce((a, x) => a + x, 0) / n;
            let sxy = 0;
            let sxx = 0;
            ys.forEach((y, i) => {
                sxy += (i - mx) * (y - my);
                sxx += (i - mx) ** 2;
            });
            const mean = (xs) => xs.reduce((a, x) => a + x, 0) / Math.max(1, xs.length);
            trends.push({ slope: sxy / Math.max(1e-9, sxx), half: mean(ys.slice(Math.ceil(n / 2))) - mean(ys.slice(0, Math.floor(n / 2))), mean: my });
        }
    }
    const avg = (f) => round(trends.reduce((a, t) => a + f(t), 0) / Math.max(1, trends.length), 4);
    S.council = {
        kingdoms: trends.length,
        updates,
        meanReward: round(rewardSum / Math.max(1, updates), 4),
        meanSlope: avg((t) => t.slope),
        nonNegativeSlopeShare: round(trends.filter((t) => t.slope >= 0).length / Math.max(1, trends.length), 3),
        meanHalfChange: avg((t) => t.half),
        meanKingdomReward: avg((t) => t.mean),
        arms: sumObj2(runs, (r) => r.council?.arms),
    };

    // Culture tables: non-zero (state, action) cells summed over the living villages at CULTURE_CELLS_YEAR.
    const cult = runs.map((r) => r.culture).filter(Boolean);
    const cells = cult.reduce((n, c) => n + c.cells, 0);
    const vills = cult.reduce((n, c) => n + c.villages, 0);
    S.cultureCells = {
        year: cult[0]?.year ?? null,
        bySeed: runs.map((r) => r.culture?.cells ?? null),
        meanPerSeed: round(cells / Math.max(1, cult.length), 1),
        meanPerVillage: round(cells / Math.max(1, vills), 1),
    };
    return S;
}

/** Compact human-readable report of a summary. */
export function formatSummary(S) {
    const L = [];
    const pad = (s, n) => String(s).padStart(n);
    L.push(`civSoak: ${S.nSeeds} seeds (${S.seeds.join(',')}) x ${S.years} y, preset ${S.preset}, ${S.simYearsPerSec} sim-years/s per process`);
    L.push('');
    L.push('years      villages kingdoms    pop maxEra atWar campaigns');
    for (const t of S.timeline) L.push(`${t.years.padEnd(10)} ${pad(t.villages, 8)} ${pad(t.kingdoms, 8)} ${pad(t.pop, 6)} ${pad(t.maxEra, 6)} ${pad(t.atWar, 5)} ${pad(t.campaigns, 9)}`);
    L.push('');
    L.push('era  citizenYrs deaths/100cy (war beast hunger other)  selfWill');
    for (const era of ERAS) {
        const d = S.deathsPer100[era];
        if (!d) continue;
        L.push(`${era}   ${pad(S.citizenYears[era], 9)} ${pad(d.all, 6)} (${d.war} ${d.beast} ${d.hunger} ${d.other})  ${pad(((S.selfWillShare[era] ?? 0) * 100).toFixed(1) + '%', 8)}`);
    }
    L.push('');
    L.push(`decisions: forage_safe at T6 ${(S.forageSafeShareT6 * 100).toFixed(1)}%, follow_decree at T5 ${(S.followDecreeShareT5 * 100).toFixed(1)}%`);
    const G = S.goals;
    L.push(`goals: active among adults ${Object.entries(G.activeShare).map(([e, x]) => `${e} ${(x * 100).toFixed(1)}%`).join(' ')} (T5–T6 ${(G.activeShareT5T6 * 100).toFixed(1)}%); self_pursuit windows advancing a goal ${G.selfPursuitAdvanced}/${G.selfPursuitWindows} (${(G.selfPursuitAdvanceShare * 100).toFixed(1)}%); completed ${G.completedTotal} ${JSON.stringify(G.completed)}; emigrations ${S.emigrations}, protests ${S.protests}`);
    const Dc = S.decrees;
    const fmtShare = (o) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${k} ${(x * 100).toFixed(0)}%`).join(' ');
    for (const band of ['T2-T3', 'T4', 'T5+']) L.push(`decrees ${band}: issued ${fmtShare(Dc.share[band])} | fixed chain ${fmtShare(Dc.fixedShare[band])}`);
    L.push(`decrees distance (TVD): T5+ vs T2-T3 ${Dc.tvd.t5VsT2T3}, T5+ vs fixed chain ${Dc.tvd.t5VsFixed}, T4 vs fixed chain ${Dc.tvd.t4VsFixed}`);
    const Fw = Dc.councilFollow;
    L.push(`council follow rate: ${Fw.followed}/${Fw.towns} town decisions issued the council's decree (${(Fw.rate * 100).toFixed(1)}%); by decree ${Object.entries(Fw.byArm).sort((a, b) => b[1].towns - a[1].towns).map(([k, x]) => `${k} ${(x.rate * 100).toFixed(0)}% of ${x.towns}`).join(', ')}`);
    const Cc = S.council;
    L.push(`council: ${Cc.kingdoms} T5+ kingdoms with a trend (${Cc.updates} updates), mean reward ${Cc.meanReward}, mean slope ${Cc.meanSlope}, non-negative slope ${(Cc.nonNegativeSlopeShare * 100).toFixed(0)}%, second-half minus first-half ${Cc.meanHalfChange}; arms ${JSON.stringify(Cc.arms)}`);
    L.push(`culture non-zero cells at year ${S.cultureCells.year}: ${S.cultureCells.meanPerSeed} per seed, ${S.cultureCells.meanPerVillage} per village (by seed ${S.cultureCells.bySeed.join(',')})`);
    L.push('');
    L.push(`first era year (median): ${Object.entries(S.firstEraYearMedian).map(([k, v]) => `${k} ${v ?? '-'}`).join('  ')}`);
    L.push(`villages reaching T6 per seed: ${S.villagesReachingT6.join(',')}`);
    L.push(`internal strife (rebellion + coup + uprising): ${S.internalStrife}  reforms: ${S.reforms}  min villages per seed: ${S.minVillages.join(',')}  population plateau: ${S.popPlateau}`);
    L.push(`campaigns by attacker: ${JSON.stringify(S.campaigns.byAttackerRace)}  kinds: ${JSON.stringify(S.campaigns.byKind)}`);
    L.push(`campaign shares: non-orc ${S.campaigns.nonOrcShare} (without raids ${S.campaigns.nonOrcShareNoRaids}), by a non-orc aggressor ${S.campaigns.nonOrcAggressorShare}`);
    L.push(`kingdom wars declared by race: ${JSON.stringify(S.wars.declaredByRace)}  peaces made: ${S.wars.peaces} ${JSON.stringify(S.wars.peacesByRacePair)}`);
    L.push(`conquests annex by victim era: ${JSON.stringify(S.conquests.annex)}  province: ${JSON.stringify(S.conquests.province)}  (T3+ victims ${S.conquests.victimsT3plus})`);
    L.push(`towns ceded by treaty by era: ${JSON.stringify(S.cessions)}  (T3+ ${S.cessionsT3plus}; T3+ conquests + cessions ${S.conquests.victimsT3plus + S.cessionsT3plus})`);
    L.push(`diplomacy: ${Object.entries(S.keyEvents).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    const T = S.treaties;
    L.push(`treaties formed: ${JSON.stringify(T.formed)}  renewed: ${JSON.stringify(T.renewed)}  broken: ${JSON.stringify(T.broken)}  expired: ${JSON.stringify(T.expired)}`);
    L.push(`treaties: calls to arms ${T.callToArms}, betrayals ${T.betrayals} (${(T.betrayalRate * 100).toFixed(1)}% of non-truce treaties), seeds with ${Object.entries(T.seedsWith).map(([k, v]) => `${k} ${v}`).join(', ')}, with NAP+alliance+vassal ${T.seedsWithAll}`);
    L.push(`war<->peace flips: total ${S.flips.total}, ${S.flips.perVillagePairPer100y} per village pair per 100 y; to-war per 100 y by race pair: ${JSON.stringify(S.flips.per100yByRacePair)}`);
    return L.join('\n');
}

function parseSeeds(spec) {
    const out = [];
    for (const part of String(spec).split(',')) {
        const m = /^(\d+)-(\d+)$/.exec(part.trim());
        if (m) for (let s = Number(m[1]); s <= Number(m[2]); s++) out.push(s);
        else if (part.trim()) out.push(Number(part));
    }
    if (!out.length || out.some((s) => !Number.isInteger(s))) throw new Error(`bad --seeds "${spec}"`);
    return out;
}

function parseArgs(argv) {
    const a = { seeds: '11-22', years: 200, preset: 'continents', jobs: 0, out: null, worker: null };
    for (let i = 0; i < argv.length; i++) {
        const [k, inline] = argv[i].replace(/^--/, '').split('=');
        const val = () => (inline !== undefined ? inline : argv[++i]);
        if (k === 'seeds') a.seeds = val();
        else if (k === 'years') a.years = Number(val());
        else if (k === 'preset') a.preset = val();
        else if (k === 'jobs') a.jobs = Number(val());
        else if (k === 'out') a.out = val();
        else if (k === 'worker') a.worker = Number(val());
        else throw new Error(`unknown option --${k}`);
    }
    return a;
}

/** Runs one seed in a child process; resolves with its raw counts. */
function runChild(seed, opt) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', String(seed), '--years', String(opt.years), '--preset', opt.preset], { stdio: ['ignore', 'pipe', 'inherit'] });
        let buf = '';
        child.stdout.on('data', (d) => (buf += d));
        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) return reject(new Error(`seed ${seed} exited with ${code}`));
            try {
                resolve(JSON.parse(buf));
            } catch (err) {
                reject(err);
            }
        });
    });
}

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    if (opt.worker != null) {
        process.stdout.write(JSON.stringify(runSeed({ seed: opt.worker, years: opt.years, preset: opt.preset })));
        return;
    }
    const seeds = parseSeeds(opt.seeds);
    const jobs = Math.max(1, Math.min(seeds.length, opt.jobs || os.cpus().length));
    const runs = [];
    const queue = [...seeds];
    const t0 = performance.now();
    await Promise.all(Array.from({ length: jobs }, async () => {
        while (queue.length) {
            const seed = queue.shift();
            const r = await runChild(seed, opt);
            runs.push(r);
            console.error(`  seed ${seed}: ${r.years} y in ${r.simSec.toFixed(1)} s (${r.simYearsPerSec.toFixed(2)} y/s)`);
        }
    }));
    runs.sort((a, b) => a.seed - b.seed);
    const summary = mergeRuns(runs);
    summary.wallSec = round((performance.now() - t0) / 1000, 1);
    console.log(formatSummary(summary));
    if (opt.out) {
        fs.writeFileSync(opt.out, JSON.stringify(summary, null, 1));
        console.log(`\nwrote ${opt.out}`);
    }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
