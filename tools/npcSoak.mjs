#!/usr/bin/env node
/**
 * NPC behaviour soak: headless worlds run for N years on several seeds × presets (in parallel child
 * processes), measuring how the citizens and creatures actually behave:
 *   - time share of each FSM state per era (idle split into session / walking / standing, rest by reason),
 *   - stuck rate (tried to move ≥ 6 s without getting 0.5 tile further, the FSM's own noProgress
 *     counter) and frozen rate (idle / gathering without moving 1 tile for 60 s, no session),
 *   - flip-flops (state A → B → A within 2 s) per citizen-minute,
 *   - starvation: share of citizen time at hunger ≥ 95, and the part of it while the village pantry
 *     held food; deaths per 100 citizen-years by cause, hunger deaths with food in the pantry,
 *   - the brain: macro-action and source shares at decision time per era, mean reward per window,
 *     culture-table statistics (mean / max |Q|, cells at the clamp, non-finite cells),
 *   - work: deliveries and building completions per citizen-hour,
 *   - creatures: time share per intent by species, kills by species, wild deaths by killer kind,
 *   - population per year (min / final relative to the start, extinctions).
 *
 *   node tools/npcSoak.mjs --seeds 31-34 --years 100 [--presets continents,pangaea] [--era N] [--jobs N] [--out f.json]
 *
 * --era N freezes every village at era N (as tools/rlSoak.mjs does). Deterministic per (seed, preset).
 * Library use (tests): runNpcSeed({ seed, years, preset, era }) returns one run's raw counts;
 * mergeNpc(runs) builds the summary; formatNpc prints it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TileType } from '../js/config.js';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity, EntityState } from '../js/entity.js';
import { Building } from '../js/building.js';
import { MACRO_ACTION_IDS, rewardTotal } from '../js/rlBrain.js';

export const TICKS_PER_YEAR = 120;
const TICK_DT = 1 / 20;
const SAMPLE_TICKS = 20; // one sample per sim-second
const SAMPLE_SEC = SAMPLE_TICKS * TICK_DT;
const YEARS_PER_SEC = 1 / (TICKS_PER_YEAR * TICK_DT);
/** Seconds without moving 1 tile (outside rest / build / sessions / fights) that count as frozen. */
export const FROZEN_SECONDS = 60;
/** A → B → A inside this many seconds is a return (reported only: a quick errand looks the same). */
export const FLIP_SECONDS = 2;
/** A → B → A → B inside this many seconds is a ping-pong (an undecided unit). */
export const PINGPONG_SECONDS = 4;
const STUCK_NO_PROGRESS = 6;

const inc = (o, k, n = 1) => {
    o[k] = (o[k] || 0) + n;
};
const inc2 = (o, a, b, n = 1) => inc((o[a] ||= {}), b, n);
const round = (v, d = 3) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const eraKey = (v) => `T${Math.max(1, Math.min(6, Math.floor(v?.techLevel ?? 1)))}`;

/** Death cause tag from the hit that is about to land (called inside the takeDamage hook). */
function damageCause(e, opts, ai) {
    const src = opts?.source;
    if (src && src !== e) return src.raceDef?.isCivilized ? 'war' : `beast`;
    if (opts?.sourceVillageId != null) return 'war';
    if (opts?.fromTower) return 'war';
    const t = ai?.world?.getTile?.(Math.floor(e.x), Math.floor(e.y));
    if (t && (t.isBurning || t.type === TileType.LAVA)) return 'fire';
    if (e.hunger >= 95 && e.raceDef?.isCivilized) return 'hunger';
    if (e.infected) return 'plague';
    if (e.poisonTimer > 0) return 'poison';
    return 'other';
}

/** One run → raw counts. Prototype hooks are restored before returning. */
export function runNpcSeed({ seed, years, preset = 'continents', era = 0 }) {
    const w = new World(120, 120, 16);
    w.generate(preset, seed);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    const freeze = () => {
        if (era > 0) for (const v of ai.villages) v.techLevel = era;
    };
    freeze();

    const R = {
        seed, years, preset, era,
        citizenSec: {}, adultSec: {}, state: {}, idle: {}, rest: {}, intent: {},
        stuckSec: {}, frozenSec: {}, frozenIds: {}, flips: {}, pingpong: {}, flipPairs: {}, starvingSec: {}, starvingFoodSec: {},
        deaths: {}, starvedWithFood: {}, oldAge: {},
        actions: {}, sources: {}, rewardSum: {}, rewardN: {},
        deliveries: {}, delivered: {}, builds: 0, buildsByEra: {},
        creatureIntent: {}, creatureKills: {}, wildDeaths: {}, beastKillsOfCitizens: {},
        pop: [], villages: [], startPop: 0, minPopRatio: 1, extinct: 0, culture: null,
        simSec: 0,
    };

    // ---- hooks
    const P = Entity.prototype;
    const orig = {
        takeDamage: P.takeDamage, updateFSM: P._updateCitizenFSM, rlApply: P._rlApply, rlTick: P._rlTick,
        stateGather: P._stateGather, awardKill: P.awardKill, addWork: Building.prototype.addWork,
    };
    P.takeDamage = function npcTakeDamage(amount, opts) {
        this._npcCause = damageCause(this, opts, ai);
        this._npcKiller = opts?.source && opts.source !== this ? opts.source.race : null;
        return orig.takeDamage.call(this, amount, opts);
    };
    const flipState = new Map();
    P._updateCitizenFSM = function npcFsm(dt, aiRef) {
        const before = this.state === EntityState.REST ? `rest:${this.memory.restReason}` : this.state;
        const r = orig.updateFSM.call(this, dt, aiRef);
        const after = this.state === EntityState.REST ? `rest:${this.memory.restReason}` : this.state;
        if (after !== before && this.isAlive()) {
            const now = ai.aiTick * TICK_DT;
            let f = flipState.get(this.id);
            if (!f) flipState.set(this.id, (f = { states: [before], times: [] }));
            f.states.push(after);
            f.times.push(now);
            if (f.states.length > 4) {
                f.states.shift();
                f.times.shift();
            }
            const k = eraKey(ai.getVillage(this.villageId));
            const n = f.states.length;
            // Return: A -> B -> A inside FLIP_SECONDS (a quick errand looks the same; reported, not judged).
            if (n >= 3 && f.states[n - 3] === after && f.times.length >= 2 && now - f.times[f.times.length - 2] <= FLIP_SECONDS) inc(R.flips, k);
            // Ping-pong: A, B, A, B inside PINGPONG_SECONDS — undecided, the defect this counts.
            if (n === 4 && f.states[0] === f.states[2] && f.states[1] === f.states[3] && f.times.length === 3 && now - f.times[0] <= PINGPONG_SECONDS) {
                inc(R.pingpong, k);
                inc2(R.flipPairs, k, [f.states[0], f.states[1]].sort().join('<>'));
                f.states = [after];
                f.times = [];
            }
        }
        return r;
    };
    P._rlTick = function npcRlTick(dt, aiRef, village, isCombatant, seenThreat) {
        const rl = this.rl;
        if (!rl || !village) return orig.rlTick.call(this, dt, aiRef, village, isCombatant, seenThreat);
        const d0 = rl.decisions;
        const snap = rl.lastState >= 0 ? { hpAtEval: rl.hpAtEval, hungerAtEval: rl.hungerAtEval, civic: rl.civic, intrinsic: this._rlIntrinsic() } : null;
        delete rl.lastReward;
        const out = orig.rlTick.call(this, dt, aiRef, village, isCombatant, seenThreat);
        if (rl.decisions > d0 && snap) {
            let r = rl.lastReward;
            if (!Number.isFinite(r)) {
                const hpR = this.maxHp > 0 ? this.hp / this.maxHp : 0;
                r = rewardTotal({
                    dHp: hpR - snap.hpAtEval, dHunger: (this.hunger - snap.hungerAtEval) / 100,
                    critical: hpR < 0.25 || this.hunger > 85, civic: Math.min(snap.civic, 3), intrinsic: snap.intrinsic,
                }, village.techLevel ?? 1);
            }
            const k = eraKey(village);
            inc(R.rewardSum, k, r);
            inc(R.rewardN, k);
        }
        return out;
    };
    P._rlApply = function npcRlApply(aiRef, village, a, obs) {
        const k = eraKey(village);
        inc2(R.actions, k, MACRO_ACTION_IDS[a] ?? String(a));
        inc2(R.sources, k, this.rl?.lastSource ?? '?');
        return orig.rlApply.call(this, aiRef, village, a, obs);
    };
    P._stateGather = function npcGather(dt, aiRef, village) {
        const inv = this.inventory;
        const carry = inv.wood + inv.stone + inv.food + (inv.meat || 0) + inv.iron + inv.gold + inv.crystal + inv.herb;
        const out = orig.stateGather.call(this, dt, aiRef, village);
        if (carry >= 4 && village) {
            const after = inv.wood + inv.stone + inv.food + (inv.meat || 0) + inv.iron + inv.gold + inv.crystal + inv.herb;
            if (after === 0) {
                const k = eraKey(village);
                inc(R.deliveries, k);
                inc(R.delivered, k, carry);
            }
        }
        return out;
    };
    P.awardKill = function npcAwardKill(victim, aiRef) {
        if (!this.raceDef?.isCivilized && victim && typeof victim.isAlive === 'function') inc(R.creatureKills, this.race);
        return orig.awardKill.call(this, victim, aiRef);
    };
    Building.prototype.addWork = function npcAddWork(amount) {
        const done = orig.addWork.call(this, amount);
        if (done) {
            R.builds++;
            const v = ai.villages.find((vv) => vv.buildings.includes(this));
            inc(R.buildsByEra, eraKey(v));
        }
        return done;
    };
    const removeEntity = ai._removeEntity.bind(ai);
    ai._removeEntity = (e, i) => {
        if (!e.isAlive()) {
            if (e.rl) {
                const v = ai.villageMap.get(e.villageId);
                const k = eraKey(v);
                if (e.age >= e.maxAge) inc(R.oldAge, k);
                else {
                    const cause = e._npcCause ?? 'other';
                    inc2(R.deaths, k, cause);
                    if (cause === 'beast' && e._npcKiller) inc(R.beastKillsOfCitizens, e._npcKiller);
                    if (cause === 'hunger' && ((v?.resources?.food ?? 0) > 0 || e.inventory.food > 0)) inc(R.starvedWithFood, k);
                }
            } else if (!e.raceDef?.isCivilized && e.age < e.maxAge) {
                const killer = e._npcKiller;
                const kind = killer == null ? (e._npcCause ?? 'other') : killerIsCiv(killer) ? 'citizen' : 'creature';
                inc2(R.wildDeaths, e.race, kind);
            }
        }
        return removeEntity(e, i);
    };
    const civRaces = new Set();
    const killerIsCiv = (race) => civRaces.has(race);

    // ---- per-citizen frozen tracking
    const anchors = new Map();
    const t0 = performance.now();
    const ticks = Math.round(years * TICKS_PER_YEAR);
    const countCitizens = () => ai.entities.reduce((n, e) => n + (e.rl && e.isAlive() ? 1 : 0), 0);
    try {
        for (const e of ai.entities) if (e.raceDef?.isCivilized) civRaces.add(e.race);
        R.startPop = countCitizens();
        for (let t = 1; t <= ticks; t++) {
            w.step();
            ai.step(TICK_DT);
            if (era > 0 && t % 20 === 0) freeze();
            if (t % SAMPLE_TICKS !== 0) continue;
            const now = t * TICK_DT;
            for (const e of ai.entities) {
                if (!e.isAlive() || e.onVesselId != null) continue;
                if (!e.rl) {
                    if (!e.raceDef?.isCivilized && e.corralId == null) inc2(R.creatureIntent, e.race, e.state === EntityState.DEFEND ? 'attack' : (e.memory?.intent ?? 'idle'));
                    continue;
                }
                civRaces.add(e.race);
                const v = ai.villageMap.get(e.villageId);
                const k = eraKey(v);
                inc(R.citizenSec, k, SAMPLE_SEC);
                if (e.hunger >= 95) {
                    inc(R.starvingSec, k, SAMPLE_SEC);
                    if ((v?.resources?.food ?? 0) > 0) inc(R.starvingFoodSec, k, SAMPLE_SEC);
                }
                if (e.isChild()) continue;
                inc(R.adultSec, k, SAMPLE_SEC);
                inc2(R.state, k, e.state, SAMPLE_SEC);
                const m = e.memory;
                if (e.state === EntityState.REST) inc2(R.rest, k, m.restReason ?? 'none', SAMPLE_SEC);
                if (e.state === EntityState.IDLE) inc2(R.idle, k, m.session ? 'session' : e.path.length > 0 ? 'walking' : 'standing', SAMPLE_SEC);
                inc2(R.intent, k, m.intent ?? 'none', SAMPLE_SEC);
                if ((m.noProgress ?? 0) >= STUCK_NO_PROGRESS) inc(R.stuckSec, k, SAMPLE_SEC);
                // Frozen: idle / gathering without a session, a fight or a build site, and no 1-tile move for 60 s.
                const exempt = e.state === EntityState.REST || e.state === EntityState.BUILD || e.state === EntityState.DEFEND || m.session;
                let a = anchors.get(e.id);
                if (!a || exempt || Math.hypot(e.x - a.x, e.y - a.y) >= 1) {
                    a = { x: e.x, y: e.y, at: now };
                    anchors.set(e.id, a);
                } else if (now - a.at >= FROZEN_SECONDS) {
                    inc(R.frozenSec, k, SAMPLE_SEC);
                    (R.frozenIds[k] ||= new Set()).add(e.id);
                }
            }
            if (t % TICKS_PER_YEAR === 0) {
                const pop = countCitizens();
                R.pop.push(pop);
                R.villages.push(ai.villages.filter((v) => v.population > 0).length);
                if (R.startPop > 0) R.minPopRatio = Math.min(R.minPopRatio, pop / R.startPop);
                for (const id of anchors.keys()) if (!ai.entityMap.has(id)) anchors.delete(id);
                for (const id of flipState.keys()) if (!ai.entityMap.has(id)) flipState.delete(id);
            }
        }
        R.extinct = countCitizens() === 0 ? 1 : 0;
        // Culture tables at the end.
        const C = { villages: 0, cells: 0, nonZero: 0, sumAbs: 0, maxAbs: 0, atClamp: 0, nonFinite: 0, personalEntries: 0, personalMax: 0, citizens: 0 };
        for (const v of ai.villages) {
            const q = v.rlCulture?.qTable;
            if (!q) continue;
            C.villages++;
            for (let i = 0; i < q.length; i++) {
                const x = q[i];
                C.cells++;
                if (!Number.isFinite(x)) {
                    C.nonFinite++;
                    continue;
                }
                if (x !== 0) C.nonZero++;
                C.sumAbs += Math.abs(x);
                C.maxAbs = Math.max(C.maxAbs, Math.abs(x));
                if (Math.abs(x) >= 11.99) C.atClamp++;
            }
        }
        for (const e of ai.entities) {
            if (!e.rl || !e.isAlive()) continue;
            C.citizens++;
            C.personalEntries += e.rl.personalQ.size;
            C.personalMax = Math.max(C.personalMax, e.rl.personalQ.size);
            for (const x of e.rl.personalQ.values()) if (!Number.isFinite(x)) C.nonFinite++;
        }
        R.culture = C;
    } finally {
        Object.assign(P, {
            takeDamage: orig.takeDamage, _updateCitizenFSM: orig.updateFSM, _rlApply: orig.rlApply, _rlTick: orig.rlTick,
            _stateGather: orig.stateGather, awardKill: orig.awardKill,
        });
        Building.prototype.addWork = orig.addWork;
    }
    R.simSec = (performance.now() - t0) / 1000;
    for (const k of Object.keys(R.frozenIds)) R.frozenIds[k] = R.frozenIds[k].size;
    return R;
}

// ---------------------------------------------------------------------------------------- summary
const sumObj = (dst, src) => {
    for (const [k, v] of Object.entries(src || {})) {
        if (v && typeof v === 'object') sumObj((dst[k] ||= {}), v);
        else dst[k] = (dst[k] || 0) + v;
    }
    return dst;
};
const shares = (o, total) => Object.fromEntries(Object.entries(o || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, round(v / Math.max(1e-9, total), 4)]));

export function mergeNpc(runs) {
    const T = {};
    for (const r of runs) {
        for (const key of ['citizenSec', 'adultSec', 'state', 'idle', 'rest', 'intent', 'stuckSec', 'frozenSec', 'frozenIds', 'flips', 'pingpong', 'flipPairs', 'starvingSec', 'starvingFoodSec',
            'deaths', 'starvedWithFood', 'oldAge', 'actions', 'sources', 'rewardSum', 'rewardN', 'deliveries', 'delivered', 'buildsByEra',
            'creatureIntent', 'creatureKills', 'wildDeaths', 'beastKillsOfCitizens']) {
            sumObj((T[key] ||= {}), r[key]);
        }
    }
    const eras = Object.keys(T.citizenSec).sort();
    const perEra = {};
    let allDeaths = 0;
    let allCy = 0;
    for (const k of eras) {
        const cSec = T.citizenSec[k] || 0;
        const aSec = T.adultSec[k] || 0;
        const cy = cSec * YEARS_PER_SEC;
        const dByCause = T.deaths[k] || {};
        const deaths = Object.values(dByCause).reduce((a, b) => a + b, 0);
        allDeaths += deaths;
        allCy += cy;
        const nAct = Object.values(T.actions[k] || {}).reduce((a, b) => a + b, 0);
        const nSrc = Object.values(T.sources[k] || {}).reduce((a, b) => a + b, 0);
        perEra[k] = {
            citizenYears: round(cy, 1),
            adultMinutes: round(aSec / 60, 1),
            state: shares(T.state[k], aSec),
            idle: shares(T.idle[k], aSec),
            rest: shares(T.rest[k], aSec),
            topIntents: Object.fromEntries(Object.entries(shares(T.intent[k], aSec)).slice(0, 12)),
            stuckShare: round((T.stuckSec[k] || 0) / Math.max(1, aSec), 4),
            frozenShare: round((T.frozenSec[k] || 0) / Math.max(1, aSec), 4),
            frozenCitizens: T.frozenIds[k] || 0,
            flipsPerCitizenMin: round((T.flips[k] || 0) / Math.max(1, aSec / 60), 4),
            pingpongPerCitizenHour: round((T.pingpong[k] || 0) / Math.max(1e-9, aSec / 3600), 3),
            topFlips: Object.fromEntries(Object.entries(T.flipPairs[k] || {}).sort((a, b) => b[1] - a[1]).slice(0, 6)),
            starvingShare: round((T.starvingSec[k] || 0) / Math.max(1, cSec), 4),
            starvingWithFoodShare: round((T.starvingFoodSec[k] || 0) / Math.max(1, cSec), 4),
            deathsPer100: round((100 * deaths) / Math.max(1e-9, cy), 3),
            deathsByCausePer100: Object.fromEntries(Object.entries(dByCause).map(([c, n]) => [c, round((100 * n) / Math.max(1e-9, cy), 3)])),
            deaths: dByCause,
            starvedWithFood: T.starvedWithFood[k] || 0,
            oldAge: T.oldAge[k] || 0,
            actions: shares(T.actions[k], nAct),
            sources: shares(T.sources[k], nSrc),
            decisions: nAct,
            meanReward: round((T.rewardSum[k] || 0) / Math.max(1, T.rewardN[k] || 0), 4),
            deliveriesPerAdultHour: round((T.deliveries[k] || 0) / Math.max(1e-9, aSec / 3600), 2),
            deliveredPerAdultHour: round((T.delivered[k] || 0) / Math.max(1e-9, aSec / 3600), 1),
            buildsPerAdultHour: round((T.buildsByEra[k] || 0) / Math.max(1e-9, aSec / 3600), 2),
        };
    }
    const C = runs.reduce((acc, r) => sumObj(acc, r.culture || {}), {});
    const popRuns = runs.map((r) => ({
        seed: r.seed, preset: r.preset, start: r.startPop, final: r.pop[r.pop.length - 1] ?? 0,
        min: Math.min(...(r.pop.length ? r.pop : [0])), max: Math.max(...(r.pop.length ? r.pop : [0])),
        minRatio: round(r.minPopRatio, 3), extinct: r.extinct, villagesEnd: r.villages[r.villages.length - 1] ?? 0,
    }));
    const creatureIntent = {};
    for (const [race, o] of Object.entries(T.creatureIntent || {})) {
        const tot = Object.values(o).reduce((a, b) => a + b, 0);
        creatureIntent[race] = { samples: tot, ...Object.fromEntries(Object.entries(shares(o, tot)).slice(0, 6)) };
    }
    return {
        runs: runs.length,
        years: runs[0]?.years ?? 0,
        presets: [...new Set(runs.map((r) => r.preset))],
        seeds: [...new Set(runs.map((r) => r.seed))],
        era: runs[0]?.era ?? 0,
        overall: {
            deathsPer100: round((100 * allDeaths) / Math.max(1e-9, allCy), 3),
            builds: runs.reduce((n, r) => n + r.builds, 0),
            extinctions: runs.reduce((n, r) => n + r.extinct, 0),
            collapses: popRuns.filter((p) => p.minRatio < 0.25).length,
            simSec: round(runs.reduce((n, r) => n + r.simSec, 0), 1),
        },
        perEra,
        population: popRuns,
        culture: {
            villages: C.villages || 0,
            nonZeroPerVillage: round((C.nonZero || 0) / Math.max(1, C.villages || 0), 1),
            meanAbsQ: round((C.sumAbs || 0) / Math.max(1, C.cells || 0), 4),
            maxAbsQ: round(runs.reduce((n, r) => Math.max(n, r.culture?.maxAbs ?? 0), 0), 3),
            cellsAtClamp: C.atClamp || 0,
            nonFinite: C.nonFinite || 0,
            personalEntriesMean: round((C.personalEntries || 0) / Math.max(1, C.citizens || 0), 1),
            personalEntriesMax: runs.reduce((n, r) => Math.max(n, r.culture?.personalMax ?? 0), 0),
        },
        creatures: { intent: creatureIntent, kills: T.creatureKills, wildDeaths: T.wildDeaths, killersOfCitizens: T.beastKillsOfCitizens },
    };
}

const pct = (v) => (v == null ? '—' : `${(100 * v).toFixed(1)}%`);

export function formatNpc(S) {
    const L = [];
    L.push(`NPC soak: ${S.runs} runs (${S.presets.join(', ')}; seeds ${S.seeds.join(',')}) × ${S.years} y${S.era ? `, era frozen at T${S.era}` : ''}`);
    L.push(`overall deaths/100 cy ${S.overall.deathsPer100} · builds ${S.overall.builds} · extinctions ${S.overall.extinctions} · collapses (<25% start) ${S.overall.collapses}`);
    L.push('');
    L.push('era | cit-y | idle stand | idle walk | session | gather | build | rest | defend | stuck | frozen (cit) | returns/min | ping-pong/h | starving (with food) | deaths/100 | hunger d. w/ food | reward');
    for (const [k, E] of Object.entries(S.perEra)) {
        L.push(`${k} | ${E.citizenYears} | ${pct(E.idle.standing)} | ${pct(E.idle.walking)} | ${pct(E.idle.session)} | ${pct(E.state.gather)} | ${pct(E.state.build)} | ${pct(E.state.rest)} | ${pct(E.state.defend)} | ${pct(E.stuckShare)} | ${pct(E.frozenShare)} (${E.frozenCitizens}) | ${E.flipsPerCitizenMin} | ${E.pingpongPerCitizenHour} | ${pct(E.starvingShare)} (${pct(E.starvingWithFoodShare)}) | ${E.deathsPer100} | ${E.starvedWithFood} | ${E.meanReward}`);
    }
    L.push('');
    for (const [k, E] of Object.entries(S.perEra)) {
        L.push(`${k} deaths: ${JSON.stringify(E.deathsByCausePer100)} · rest: ${JSON.stringify(E.rest)}`);
        L.push(`${k} actions: ${JSON.stringify(E.actions)} · sources: ${JSON.stringify(E.sources)}`);
        L.push(`${k} ping-pong pairs: ${JSON.stringify(E.topFlips)} · top intents: ${JSON.stringify(E.topIntents)}`);
        L.push(`${k} work: deliveries/h ${E.deliveriesPerAdultHour} (${E.deliveredPerAdultHour} units) · builds/h ${E.buildsPerAdultHour}`);
    }
    L.push('');
    L.push(`culture: ${JSON.stringify(S.culture)}`);
    L.push(`population: ${S.population.map((p) => `${p.preset}/${p.seed} ${p.start}→${p.final} (min ×${p.minRatio}, max ${p.max})`).join(' · ')}`);
    L.push(`creature kills: ${JSON.stringify(S.creatures.kills)} · killers of citizens: ${JSON.stringify(S.creatures.killersOfCitizens)}`);
    return L.join('\n');
}

// ---------------------------------------------------------------------------------------- CLI
function parseSeeds(spec) {
    const out = [];
    for (const part of String(spec).split(',')) {
        const [a, b] = part.split('-').map(Number);
        if (Number.isFinite(b)) for (let s = a; s <= b; s++) out.push(s);
        else if (Number.isFinite(a)) out.push(a);
    }
    return out;
}

/**
 * --mlp: `none` runs without the MLP prior, a path runs with that weights module (a file written by
 * tools/trainRlMlp.mjs --out); unset keeps the shipped weights.
 */
export async function useMlpWeights(spec) {
    if (!spec) return;
    const { setMlpWeightsOverride } = await import('../js/rlMlp.js');
    if (spec === 'none') setMlpWeightsOverride({});
    else setMlpWeightsOverride((await import(pathToFileURL(path.resolve(spec)).href)).RL_MLP_WEIGHTS);
}

function parseArgs(argv) {
    const a = { seeds: '31-34', years: 100, presets: 'continents', era: 0, jobs: 0, out: null, worker: null, mlp: null };
    for (let i = 0; i < argv.length; i++) {
        const [k0, v0] = argv[i].replace(/^--/, '').split('=');
        const v = v0 ?? argv[i + 1];
        if (v0 === undefined && !['help'].includes(k0)) i++;
        if (k0 === 'help') {
            console.log('usage: node tools/npcSoak.mjs --seeds 31-34 --years 100 [--presets continents,pangaea] [--era N] [--jobs N] [--mlp none|weights.js] [--out f.json]');
            process.exit(0);
        } else if (k0 === 'worker') a.worker = v;
        else if (k0 in a) a[k0] = ['years', 'era', 'jobs'].includes(k0) ? Number(v) : v;
        else throw new Error(`unknown option --${k0}`);
    }
    return a;
}

function runChild(job, opt) {
    return new Promise((resolve, reject) => {
        const args = [fileURLToPath(import.meta.url), '--worker', `${job.seed}:${job.preset}`, '--years', String(opt.years), '--era', String(opt.era)];
        if (opt.mlp) args.push('--mlp', opt.mlp);
        const child = spawn(process.execPath, args,
            { stdio: ['ignore', 'pipe', 'inherit'] });
        let buf = '';
        child.stdout.on('data', (d) => (buf += d));
        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) reject(new Error(`worker ${job.seed}:${job.preset} exited ${code}`));
            else resolve(JSON.parse(buf));
        });
    });
}

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    if (opt.worker != null) {
        await useMlpWeights(opt.mlp);
        const [seed, preset] = String(opt.worker).split(':');
        process.stdout.write(JSON.stringify(runNpcSeed({ seed: Number(seed), years: opt.years, preset, era: opt.era })));
        return;
    }
    const jobsList = [];
    for (const preset of String(opt.presets).split(',')) for (const seed of parseSeeds(opt.seeds)) jobsList.push({ seed, preset });
    const jobs = Math.max(1, Math.min(jobsList.length, opt.jobs || os.cpus().length));
    const runs = [];
    const queue = [...jobsList];
    const t0 = performance.now();
    await Promise.all(Array.from({ length: jobs }, async () => {
        while (queue.length) {
            const job = queue.shift();
            const r = await runChild(job, opt);
            runs.push(r);
            console.error(`  ${job.preset}/${job.seed}: ${r.years} y in ${r.simSec.toFixed(1)} s`);
        }
    }));
    runs.sort((a, b) => a.preset.localeCompare(b.preset) || a.seed - b.seed);
    const S = mergeNpc(runs);
    S.wallSec = round((performance.now() - t0) / 1000, 1);
    console.log(formatNpc(S));
    if (opt.out) {
        fs.writeFileSync(opt.out, JSON.stringify(S, null, 1));
        console.log(`\nwrote ${opt.out}`);
    }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
