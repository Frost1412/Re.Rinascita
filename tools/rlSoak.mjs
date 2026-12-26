#!/usr/bin/env node
/**
 * revo_v29 soak benchmark: headless worlds with the era frozen at T1..T6, reporting per era
 *   - deaths per 100 citizen-years (violent / starvation; old age excluded),
 *   - villages whose race died out (T1 extinction is the one that matters),
 *   - resource gain (food + wood + stone) per citizen-year,
 *   - RL cost: ms per tick spent inside the citizens' decision clock (_rlTick) and whole-sim ms/tick.
 *
 *   node tools/rlSoak.mjs [--eras=1,2,3,4,5,6] [--seeds=4] [--seedBase=4100] [--years=50] [--preset=continents] [--beasts=0] [--mlp=none|weights.js] [--json]
 *
 * --beasts=N also sends N wolves/bears at every village each 5 years, on top of the era beast
 * pressure (js/beastPressure.js: direwolf packs prowl T1 villages every night, T2 some nights).
 *
 * --mlp=none runs without the MLP prior, --mlp=<file> with a weights module written by
 * tools/trainRlMlp.mjs --out (default: the shipped js/rlMlpWeights.js).
 *
 * Acceptance (spec §8): T1 mortality 1.5–2.5× that of T4–T6; RL < 0.08 ms/tick.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { World } from '../js/world.js';
import { AISystem } from '../js/simulationAI.js';
import { Entity } from '../js/entity.js';
import { setMlpWeightsOverride } from '../js/rlMlp.js';

const TICKS_PER_YEAR = 120;
const TICK_DT = 1 / 20;

function parseArgs(argv) {
    const a = { eras: [1, 2, 3, 4, 5, 6], seeds: 4, years: 50, preset: 'continents', json: false, seedBase: 4100, beasts: 0, mlp: null };
    for (const arg of argv) {
        const [k, v] = arg.replace(/^--/, '').split('=');
        if (k === 'eras') a.eras = v.split(',').map(Number);
        else if (k === 'preset' || k === 'mlp') a[k] = v;
        else if (k === 'json') a.json = true;
        else if (k in a) a[k] = Number(v);
        else throw new Error(`unknown option --${k}`);
    }
    return a;
}

// Time the RL decision clock without touching the game code.
let rlMs = 0;
const rlTick = Entity.prototype._rlTick;
Entity.prototype._rlTick = function timedRlTick(...args) {
    const t = performance.now();
    try {
        return rlTick.apply(this, args);
    } finally {
        rlMs += performance.now() - t;
    }
};

// Remember the last hitter of each citizen, to tell war deaths from beasts, hunger and accidents.
const takeDamage = Entity.prototype.takeDamage;
Entity.prototype.takeDamage = function soakTakeDamage(amount, opts) {
    if (this.rl) this._soakHitBy = opts?.source ?? null;
    return takeDamage.call(this, amount, opts);
};

/** Death cause of a citizen being removed: war (killed by a civilised foe), beast, hunger or other. */
function causeOf(e) {
    const src = e._soakHitBy;
    if (src?.raceDef?.isCivilized) return 'war';
    if (src) return 'beast';
    if (e.hunger >= 95) return 'hunger';
    return 'other';
}

/** One frozen-era run → raw counts. */
export function soakRun(era, seed, years, preset = 'continents', beasts = 0) {
    const w = new World(120, 120, 16);
    w.generate(preset, seed);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    const freeze = () => {
        for (const v of ai.villages) v.techLevel = era;
    };
    freeze();
    let deaths = 0;
    let civilianDeaths = 0;
    const causes = { war: 0, beast: 0, hunger: 0, other: 0 };
    const remove = ai._removeEntity.bind(ai);
    ai._removeEntity = (e, i) => {
        if (e.rl && !e.isAlive() && e.age < e.maxAge) {
            deaths++;
            const c = causeOf(e);
            causes[c]++;
            // The era's clumsiness (spec §2) is about civilians outside war.
            if (c !== 'war' && e.role !== 'soldier' && !e.isMilitia) civilianDeaths++;
        }
        return remove(e, i);
    };
    const stock = () => ai.villages.reduce((n, v) => n + (v.resources.food || 0) + (v.resources.wood || 0) + (v.resources.stone || 0), 0);
    // Settlers found their villages during the run: every race that ever held a village counts.
    const startRaces = new Set();
    const startStock = stock();
    let citizenYears = 0;
    let harvested = 0;
    let lastStock = startStock;
    rlMs = 0;
    const ticks = Math.round(years * TICKS_PER_YEAR);
    const t0 = performance.now();
    for (let t = 1; t <= ticks; t++) {
        w.step();
        ai.step(TICK_DT);
        if (t % 20 === 0) {
            freeze();
            for (const v of ai.villages) startRaces.add(v.race);
        }
        if (beasts > 0 && t % (5 * TICKS_PER_YEAR) === 0) {
            for (const v of ai.villages) {
                for (let i = 0; i < beasts; i++) {
                    const ang = (v.id * 2.399 + i * 2.1 + t) % (Math.PI * 2);
                    ai.spawnEntity(i % 2 ? 'bear' : 'wolf', v.centerX + Math.cos(ang) * 9, v.centerY + Math.sin(ang) * 9);
                }
            }
        }
        if (t % TICKS_PER_YEAR === 0) {
            citizenYears += ai.entities.reduce((n, e) => n + (e.rl && e.isAlive() ? 1 : 0), 0);
            const s = stock();
            harvested += Math.max(0, s - lastStock);
            lastStock = s;
        }
    }
    const simMs = performance.now() - t0;
    const endRaces = new Set(ai.villages.filter((v) => v.population > 0).map((v) => v.race));
    return {
        deaths, civilianDeaths, war: causes.war, beast: causes.beast, hunger: causes.hunger, other: causes.other, citizenYears, harvested, ticks, simMs, rlMs,
        extinctRaces: [...startRaces].filter((r) => !endRaces.has(r)).length,
        startRaces: startRaces.size,
    };
}

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    if (opt.mlp === 'none') setMlpWeightsOverride({});
    else if (opt.mlp) setMlpWeightsOverride((await import(pathToFileURL(resolve(opt.mlp)).href)).RL_MLP_WEIGHTS);
    const rows = [];
    for (const era of opt.eras) {
        const agg = { era, deaths: 0, civilianDeaths: 0, war: 0, beast: 0, hunger: 0, other: 0, citizenYears: 0, harvested: 0, ticks: 0, simMs: 0, rlMs: 0, extinctRaces: 0, startRaces: 0 };
        for (let s = 0; s < opt.seeds; s++) {
            const r = soakRun(era, opt.seedBase + s, opt.years, opt.preset, opt.beasts);
            for (const k of Object.keys(r)) agg[k] += r[k];
        }
        rows.push({
            era,
            mortalityPer100: Number(((100 * agg.deaths) / Math.max(1, agg.citizenYears)).toFixed(2)),
            civilianPer100: Number(((100 * agg.civilianDeaths) / Math.max(1, agg.citizenYears)).toFixed(2)),
            war: agg.war,
            beast: agg.beast,
            hunger: agg.hunger,
            other: agg.other,
            citizenYears: agg.citizenYears,
            extinctRaces: `${agg.extinctRaces}/${agg.startRaces}`,
            gainPerCitizenYear: Number((agg.harvested / Math.max(1, agg.citizenYears)).toFixed(2)),
            rlMsPerTick: Number((agg.rlMs / agg.ticks).toFixed(4)),
            simMsPerTick: Number((agg.simMs / agg.ticks).toFixed(3)),
        });
    }
    const late = rows.filter((r) => r.era >= 4);
    const t1 = rows.find((r) => r.era === 1);
    const lateMort = late.length ? late.reduce((n, r) => n + r.mortalityPer100, 0) / late.length : null;
    const lateCiv = late.length ? late.reduce((n, r) => n + r.civilianPer100, 0) / late.length : null;
    const summary = {
        t1VsLateMortality: t1 && lateMort ? Number((t1.mortalityPer100 / Math.max(1e-9, lateMort)).toFixed(2)) : null,
        t1VsLateCivilianMortality: t1 && lateCiv ? Number((t1.civilianPer100 / Math.max(1e-9, lateCiv)).toFixed(2)) : null,
        maxRlMsPerTick: Math.max(...rows.map((r) => r.rlMsPerTick)),
    };
    if (opt.json) {
        console.log(JSON.stringify({ options: opt, rows, summary }, null, 2));
    } else {
        console.table(rows);
        console.log(`T1 / T4–T6 mortality: all ${summary.t1VsLateMortality}×, civilians outside war ${summary.t1VsLateCivilianMortality}× (target 1.5–2.5×) · RL max ${summary.maxRlMsPerTick} ms/tick (target < 0.08)`);
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
