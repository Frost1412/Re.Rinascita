#!/usr/bin/env node
/**
 * revo_v29 offline trainer for the Tiny MLP prior (spec §6.2): deterministic antithetic Evolution
 * Strategies over headless World + AISystem runs, one 361-parameter weight set per era T3..T6.
 *
 *   node tools/trainRlMlp.mjs --eras=3,4,5,6 --generations=16 --pairs=8 --years=25 --seeds-per=2 --log=train.jsonl
 *
 * Each candidate θ ± σε is scored on the era's benchmark scenarios (balanced, scarce food, beasts
 * at the gates, and at T5–T6 a decree that clashes with personalities), each on --seeds-per world
 * seeds, the era frozen for the run. The fitness (fitnessOf) is built from per-capita rates that do
 * not saturate within a run:
 *   F = 1.0·alive + 1.2·growth + 0.6·work + 0.8·stability + 0.5·reward + βself(era)·intrinsic − 2.5·extinction
 *   alive      1 − (deaths per 100 citizen-years, old age excluded) / 4, clamped to [0, 1]
 *   growth     ln(end population / start population) / ln 16, clamped to [0, 1]
 *   work       buildings completed per citizen-year / 0.1, clamped to [0, 1.5]
 *   stability  share of yearly village samples with food ≥ 2 × population
 *   reward     the citizens' mean decision-window reward (what the brain itself learns from), mapped
 *              from [−0.25, 0.25] onto [0, 1]
 * (The first version scored survival as min(2, end/start pop)/2 and growth as min(3, end/start
 * buildings)/3: both sat at their cap after a few years, so every candidate scored the same and the
 * update was a random walk.)
 *
 * The update uses rank-normalised fitness, learning rate η and weight decay. θ starts from the
 * shipped weights (--init=shipped; or random / zero, or a weights module written by an earlier run).
 * With --generations=0 a run only scores its start θ on the validation seeds and writes it: that is
 * how weights trained in separate runs for different eras are combined into one module. Every --val-every generations, and at the start
 * and the end, θ is scored on held-out validation seeds (never used for the update); the weights
 * written are the best θ by validation score, so a run that finds nothing better than the shipped
 * prior writes the shipped prior back. Eras not trained keep their shipped weights. Every random
 * number comes from the trainer's own seeded PRNG or the worlds' own seeds, so the same arguments
 * give the same weights (parallel workers only change wall time). --log writes one JSON line per
 * generation and validation (the training curve). Writes js/rlMlpWeights.js rounded to 4 decimals.
 */
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { writeFileSync, appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { availableParallelism } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const importModule = (rel) => import(pathToFileURL(join(ROOT, rel)).href);
const TICKS_PER_YEAR = 120;
const TICK_DT = 1 / 20;

// ------------------------------------------------------------------ scenarios
/** Benchmark worlds per era (deterministic: preset + world seed + setup). */
export function scenariosFor(era) {
    const list = [
        { id: 'balanced', preset: 'continents', seed: 2901 },
        { id: 'scarce', preset: 'desert', seed: 2902 },
        { id: 'beasts', preset: 'pangaea', seed: 2903, beasts: 3 },
    ];
    if (era >= 5) list.push({ id: 'clash', preset: 'continents', seed: 2904, decree: 'total_war' });
    return list;
}

/** Training seeds of a scenario: its own seed, then +100, +200, ... (k < seedsPer). */
export function trainingSeeds(scenario, seedsPer) {
    return Array.from({ length: Math.max(1, seedsPer) }, (_, k) => scenario.seed + 100 * k);
}

/** Held-out validation seeds of a scenario (disjoint from trainingSeeds for seedsPer < 50). */
export function validationSeeds(scenario, n) {
    return Array.from({ length: Math.max(1, n) }, (_, k) => scenario.seed + 5000 + 37 * k);
}

function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
}

/** Fitness of one run's metrics at `era` (see the header). Exported for tests. */
export function fitnessOf(m, betaSelf) {
    const alive = clamp(1 - m.deathsPer100 / 4, 0, 1);
    const growth = clamp(Math.log(Math.max(1, m.endPop) / Math.max(1, m.startPop)) / Math.log(16), 0, 1);
    const work = clamp(m.buildsPerCy / 0.1, 0, 1.5);
    const reward = clamp((m.meanReward + 0.25) / 0.5, 0, 1);
    return 1.0 * alive + 1.2 * growth + 0.6 * work + 0.8 * m.stability + 0.5 * reward + betaSelf * m.intrinsic - 2.5 * m.extinction;
}

// ------------------------------------------------------------------ evaluation (worker side)
async function evaluate({ era, theta, scenario, seed, years }) {
    const [{ World }, { AISystem }, mlp, { profileFor }, { Entity }, { Building }] = await Promise.all([
        importModule('js/world.js'),
        importModule('js/simulationAI.js'),
        importModule('js/rlMlp.js'),
        importModule('js/rlBrain.js'),
        importModule('js/entity.js'),
        importModule('js/building.js'),
    ]);
    // theta: the weights to score; null scores the module's own weights, 'none' runs without the prior.
    mlp.setMlpWeightsOverride(theta === 'none' ? {} : theta ? { [era]: mlp.unflattenMlp(Float32Array.from(theta)) } : null);
    const w = new World(120, 120, 16);
    w.generate(scenario.preset, seed);
    const ai = new AISystem(w, null);
    ai.seedStarterWorld();
    const freeze = () => {
        for (const v of ai.villages) {
            v.techLevel = era;
            if (scenario.decree) v.activeDecree = scenario.decree;
        }
    };
    freeze();
    if (scenario.beasts) {
        for (const v of ai.villages) {
            for (let i = 0; i < scenario.beasts; i++) {
                const ang = (v.id * 2.399 + i * 2.1) % (Math.PI * 2);
                ai.spawnEntity(i % 2 ? 'bear' : 'wolf', v.centerX + Math.cos(ang) * 9, v.centerY + Math.sin(ang) * 9);
            }
        }
    }
    // Instrumentation (restored below): deaths, finished buildings and each decision window's reward.
    let deaths = 0;
    let builds = 0;
    let rewardSum = 0;
    let rewardN = 0;
    const P = Entity.prototype;
    const rlTick = P._rlTick;
    const addWork = Building.prototype.addWork;
    P._rlTick = function trainRlTick(dt, aiRef, village, isCombatant, seenThreat) {
        const rl = this.rl;
        if (!rl || !village) return rlTick.call(this, dt, aiRef, village, isCombatant, seenThreat);
        const d0 = rl.decisions;
        const had = rl.lastState >= 0;
        const out = rlTick.call(this, dt, aiRef, village, isCombatant, seenThreat);
        if (had && rl.decisions > d0 && Number.isFinite(rl.lastReward)) {
            rewardSum += rl.lastReward;
            rewardN++;
        }
        return out;
    };
    Building.prototype.addWork = function trainAddWork(amount) {
        const done = addWork.call(this, amount);
        if (done) builds++;
        return done;
    };
    const removeEntity = ai._removeEntity.bind(ai);
    ai._removeEntity = (e, i) => {
        if (e.rl && !e.isAlive() && e.age < e.maxAge) deaths++;
        return removeEntity(e, i);
    };
    const civ = () => ai.entities.filter((e) => e.rl && e.isAlive());
    const startPop = Math.max(1, civ().length);
    const startRaces = new Set(ai.villages.map((v) => v.race));
    let stableSamples = 0;
    let samples = 0;
    let intrinsicSum = 0;
    let intrinsicN = 0;
    let citizenYears = 0;
    const ticks = Math.max(1, Math.round(years * TICKS_PER_YEAR));
    try {
        for (let t = 1; t <= ticks; t++) {
            w.step();
            ai.step(TICK_DT);
            if (t % 20 === 0) freeze();
            if (t % TICKS_PER_YEAR === 0 || t === ticks) {
                const alive = civ();
                citizenYears += alive.length * (t % TICKS_PER_YEAR === 0 ? 1 : (t % TICKS_PER_YEAR) / TICKS_PER_YEAR);
                for (const v of ai.villages) {
                    samples++;
                    if (v.resources.food >= Math.max(1, v.population) * 2) stableSamples++;
                }
                for (const e of alive) {
                    intrinsicSum += e.rl.intrinsic || 0;
                    intrinsicN++;
                }
            }
        }
    } finally {
        P._rlTick = rlTick;
        Building.prototype.addWork = addWork;
    }
    const endPop = civ().length;
    const endRaces = new Set(ai.villages.filter((v) => v.population > 0).map((v) => v.race));
    const cy = Math.max(1, citizenYears);
    const m = {
        startPop, endPop,
        deathsPer100: (100 * deaths) / cy,
        buildsPerCy: builds / cy,
        stability: samples > 0 ? stableSamples / samples : 0,
        meanReward: rewardN > 0 ? rewardSum / rewardN : 0,
        intrinsic: intrinsicN > 0 ? intrinsicSum / intrinsicN : 0,
        extinction: startRaces.size > 0 ? [...startRaces].filter((r) => !endRaces.has(r)).length / startRaces.size : 0,
    };
    return { fitness: fitnessOf(m, profileFor(era).betaSelf), metrics: m };
}

if (!isMainThread) {
    parentPort.on('message', async (job) => {
        try {
            const r = await evaluate(job);
            parentPort.postMessage({ id: job.id, fitness: r.fitness, metrics: r.metrics });
        } catch (err) {
            parentPort.postMessage({ id: job.id, error: String(err?.stack || err) });
        }
    });
} else if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
    // argv[1] resolved: run through a symlinked path the module URL is the real one (as in npcSoak.mjs).
    await main();
}

// ------------------------------------------------------------------ trainer (main thread)
function parseArgs(argv) {
    const a = {
        eras: [3, 4, 5, 6], generations: 120, pairs: 24, years: 200, sigma: 0.08, lr: 0.03, decay: 0.001,
        seed: 2901, seedsPer: 1, valSeeds: 2, valEvery: 5, init: 'shipped', log: null,
        out: join(ROOT, 'js/rlMlpWeights.js'), workers: Math.max(1, availableParallelism() - 1), quiet: false,
    };
    const alias = { 'seeds-per': 'seedsPer', 'val-seeds': 'valSeeds', 'val-every': 'valEvery' };
    for (const arg of argv) {
        const [k0, v] = arg.replace(/^--/, '').split('=');
        const k = alias[k0] ?? k0;
        if (k === 'help') {
            console.log('usage: node tools/trainRlMlp.mjs [--eras=3,4,5,6] [--generations=120] [--pairs=24] [--years=200]\n'
                + '  [--seeds-per=1] [--val-seeds=2] [--val-every=5] [--init=shipped|random|zero|weights.js] [--log=file.jsonl]\n'
                + '  [--sigma=0.08] [--lr=0.03] [--decay=0.001] [--seed=2901] [--workers=N] [--out=js/rlMlpWeights.js] [--quiet]\n'
                + 'Cost per generation and era: 2 × pairs × scenarios × seeds-per runs of --years.');
            process.exit(0);
        }
        if (k === 'eras') a.eras = v.split(',').map(Number).filter((e) => e >= 3 && e <= 6);
        else if (k === 'out' || k === 'log' || k === 'init') a[k] = v;
        else if (k === 'quiet') a.quiet = true;
        else if (k in a) a[k] = Number(v);
        else throw new Error(`unknown option --${k0}`);
    }
    if (!a.init) throw new Error('--init must be shipped, random, zero or a weights module path');
    return a;
}

/** mulberry32 + Box–Muller: the trainer's own deterministic Gaussian source. */
function gaussianSource(seed) {
    let s = seed >>> 0;
    const u = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
}

/** Fitnesses → centred ranks in [-0.5, 0.5] (ties keep input order, which is deterministic). */
function rankNormalise(f) {
    const idx = f.map((_, i) => i).sort((x, y) => f[x] - f[y] || x - y);
    const r = new Array(f.length);
    idx.forEach((i, rank) => (r[i] = f.length > 1 ? rank / (f.length - 1) - 0.5 : 0));
    return r;
}

function makePool(n) {
    const workers = [];
    const waiting = new Map();
    let next = 0;
    for (let i = 0; i < n; i++) {
        const wk = new Worker(fileURLToPath(import.meta.url));
        wk.on('message', (m) => {
            const cb = waiting.get(m.id);
            waiting.delete(m.id);
            if (m.error) cb.reject(new Error(m.error));
            else cb.resolve(m);
        });
        workers.push(wk);
    }
    return {
        run(job) {
            const id = next++;
            return new Promise((resolve, reject) => {
                waiting.set(id, { resolve, reject });
                workers[id % workers.length].postMessage({ ...job, id });
            });
        },
        close: () => Promise.all(workers.map((wk) => wk.terminate())),
    };
}

function mean(xs) {
    return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : 0;
}

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    const { MLP_PARAMS, unflattenMlp, flattenMlp } = await importModule('js/rlMlp.js');
    const { RL_MLP_WEIGHTS: SHIPPED, RL_MLP_META: SHIPPED_META } = await importModule('js/rlMlpWeights.js');
    const initModule = ['shipped', 'random', 'zero'].includes(opt.init) ? null : await import(pathToFileURL(resolve(opt.init)).href);
    const INIT = initModule?.RL_MLP_WEIGHTS ?? null;
    const log = (...m) => opt.quiet || console.log(...m);
    const logLine = (o) => opt.log && appendFileSync(opt.log, `${JSON.stringify(o)}\n`);
    const pool = makePool(Math.max(1, opt.workers));
    const gauss = gaussianSource(opt.seed);
    const result = {};
    const fitnessScore = {};
    const validation = {};
    const t0 = Date.now();
    const secs = () => Math.round((Date.now() - t0) / 1000);
    logLine({ kind: 'start', opt: { ...opt, out: undefined, log: undefined }, shippedMeta: SHIPPED_META ?? null });
    try {
        for (const era of opt.eras) {
            const scen = scenariosFor(era);
            /** Mean fitness (and the mean of each metric) of θ over the scenarios × the given seeds. */
            const score = async (theta, seedsOf) => {
                const jobs = [];
                for (const scenario of scen) for (const seed of seedsOf(scenario)) jobs.push(pool.run({ era, theta: Array.from(theta), scenario, seed, years: opt.years }));
                const rs = await Promise.all(jobs);
                const metrics = {};
                for (const k of Object.keys(rs[0].metrics)) metrics[k] = Number(mean(rs.map((r) => r.metrics[k])).toFixed(4));
                return { fitness: mean(rs.map((r) => r.fitness)), metrics };
            };
            const train = (s) => trainingSeeds(s, opt.seedsPer);
            const val = (s) => validationSeeds(s, opt.valSeeds);
            const theta = new Float32Array(MLP_PARAMS);
            if (INIT?.[era]) theta.set(flattenMlp(INIT[era]));
            else if (opt.init === 'shipped' && SHIPPED?.[era]) theta.set(flattenMlp(SHIPPED[era]));
            else if (opt.init === 'random') for (let i = 0; i < MLP_PARAMS; i++) theta[i] = 0.1 * gauss();
            const v0 = await score(theta, val);
            let best = { theta: Float32Array.from(theta), val: v0.fitness, gen: 0 };
            validation[era] = [{ gen: 0, fitness: Number(v0.fitness.toFixed(4)) }];
            log(`T${era} start (${opt.init}): validation ${v0.fitness.toFixed(4)} ${JSON.stringify(v0.metrics)} (${secs()} s)`);
            logLine({ kind: 'val', era, gen: 0, fitness: v0.fitness, metrics: v0.metrics, t: secs() });
            for (let g = 0; g < opt.generations; g++) {
                const eps = [];
                const cands = [];
                for (let p = 0; p < opt.pairs; p++) {
                    const e = new Float32Array(MLP_PARAMS);
                    for (let i = 0; i < MLP_PARAMS; i++) e[i] = gauss();
                    eps.push(e);
                    const plus = new Float32Array(MLP_PARAMS);
                    const minus = new Float32Array(MLP_PARAMS);
                    for (let i = 0; i < MLP_PARAMS; i++) {
                        plus[i] = theta[i] + opt.sigma * e[i];
                        minus[i] = theta[i] - opt.sigma * e[i];
                    }
                    cands.push(plus, minus);
                }
                const scored = await Promise.all(cands.map((c) => score(c, train)));
                const fit = scored.map((s) => s.fitness);
                const r = rankNormalise(fit);
                const n = cands.length;
                for (let i = 0; i < MLP_PARAMS; i++) {
                    let gsum = 0;
                    for (let p = 0; p < opt.pairs; p++) gsum += (r[2 * p] - r[2 * p + 1]) * eps[p][i];
                    theta[i] += opt.lr * (gsum / (n * opt.sigma)) - opt.lr * opt.decay * theta[i];
                }
                const fm = mean(fit);
                log(`T${era} gen ${g + 1}/${opt.generations}: best ${Math.max(...fit).toFixed(4)} mean ${fm.toFixed(4)} (${secs()} s)`);
                logLine({ kind: 'gen', era, gen: g + 1, best: Math.max(...fit), mean: fm, min: Math.min(...fit), t: secs() });
                if ((g + 1) % Math.max(1, opt.valEvery) === 0 || g + 1 === opt.generations) {
                    const v = await score(theta, val);
                    validation[era].push({ gen: g + 1, fitness: Number(v.fitness.toFixed(4)) });
                    if (v.fitness > best.val) best = { theta: Float32Array.from(theta), val: v.fitness, gen: g + 1 };
                    log(`T${era} validation after gen ${g + 1}: ${v.fitness.toFixed(4)} (best ${best.val.toFixed(4)} at gen ${best.gen}) ${JSON.stringify(v.metrics)}`);
                    logLine({ kind: 'val', era, gen: g + 1, fitness: v.fitness, metrics: v.metrics, best: best.val, bestGen: best.gen, t: secs() });
                }
            }
            fitnessScore[era] = Number(best.val.toFixed(4));
            log(`T${era} kept θ of gen ${best.gen}: validation fitness ${fitnessScore[era]}`);
            result[era] = { theta: best.theta, bestGen: best.gen };
        }
    } finally {
        await pool.close();
    }
    writeFileSync(opt.out, renderModule(result, opt, fitnessScore, validation, unflattenMlp, SHIPPED, SHIPPED_META, initModule?.RL_MLP_META));
    logLine({ kind: 'done', fitnessScore, t: secs() });
    log(`wrote ${opt.out}`);
}

function renderModule(result, opt, fitnessScore, validation, unflattenMlp, shipped, shippedMeta, initMeta) {
    const arr = (v) => `new Float32Array([${Array.from(v, (x) => Number(x.toFixed(4))).join(', ')}])`;
    const trained = Object.keys(result).map(Number);
    const eras = [...new Set([...trained, ...Object.keys(shipped || {}).map(Number)])].sort((a, b) => a - b);
    const body = eras.map((era) => {
        const W = result[era] ? unflattenMlp(result[era].theta) : shipped[era];
        return `    ${era}: Object.freeze({\n        w1: ${arr(W.w1)},\n        b1: ${arr(W.b1)},\n        w2: ${arr(W.w2)},\n        b2: ${arr(W.b2)},\n    }),`;
    }).join('\n');
    const meta = {
        seed: opt.seed, generations: opt.generations, pairs: opt.pairs, years: opt.years, sigma: opt.sigma, lr: opt.lr,
        decay: opt.decay, seedsPer: opt.seedsPer, valSeeds: opt.valSeeds, init: initMeta ? basename(opt.init) : opt.init, eras: trained.sort((a, b) => a - b), fitnessScore,
        keptGeneration: Object.fromEntries(trained.map((e) => [e, result[e].bestGen])), validation,
    };
    // Started from an earlier run's module: keep that run's record (how the start weights were trained).
    if (initMeta) {
        const { timestamp, carried: older, ...prev } = initMeta;
        meta.initFrom = { ...prev, trainedAt: timestamp ?? null };
        void older;
    }
    // Eras this run did not train keep the weights (and the record) of the module they came from.
    const carried = eras.filter((e) => !result[e]);
    if (carried.length && shippedMeta) {
        const { timestamp, carried: older, ...prev } = shippedMeta;
        meta.carried = { eras: carried, from: { ...prev, trainedAt: timestamp ?? null } };
        void older;
    }
    return `// Generated by tools/trainRlMlp.mjs — do not edit by hand (npm run train:rl).\n`
        + `export const RL_MLP_META = Object.freeze(${JSON.stringify({ ...meta, timestamp: new Date().toISOString() }).replace('"timestamp":', 'timestamp: ')});\n`
        + `export const RL_MLP_WEIGHTS = Object.freeze({\n${body}\n});\n`;
}
