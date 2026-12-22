#!/usr/bin/env node
/**
 * revo_v29 offline trainer for the Tiny MLP prior (spec §6.2): deterministic antithetic Evolution
 * Strategies over headless World + AISystem runs, one 361-parameter weight set per era T3..T6.
 *
 *   node tools/trainRlMlp.mjs --eras=3,4,5,6 --generations=120 --pairs=24 --years=200 --seed=2901
 *
 * Each candidate θ ± σε is scored on the era's benchmark scenarios (balanced, scarce food, beasts
 * at the gates, and at T5–T6 a decree that clashes with personalities), the era frozen for the run:
 *   F = 1.0·survival + 1.2·growth + 0.8·resourceStability + βself(era)·intrinsic − 2.5·extinction
 * The update uses rank-normalised fitness, learning rate η and weight decay. Every random number
 * comes from the trainer's own seeded PRNG or the worlds' own seeds, so the same arguments give
 * the same weights (parallel workers only change wall time). Writes js/rlMlpWeights.js rounded to
 * 4 decimals. The spec's full budget runs for days on one machine; see --help for a reduced run.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { availableParallelism } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const importModule = (rel) => import(pathToFileURL(join(ROOT, rel)).href);
const TICKS_PER_YEAR = 120;
const TICK_DT = 1 / 20;

// ------------------------------------------------------------------ scenarios
/** Benchmark worlds per era (deterministic: preset + world seed + setup). */
function scenariosFor(era) {
    const list = [
        { id: 'balanced', preset: 'continents', seed: 2901 },
        { id: 'scarce', preset: 'desert', seed: 2902 },
        { id: 'beasts', preset: 'pangaea', seed: 2903, beasts: 3 },
    ];
    if (era >= 5) list.push({ id: 'clash', preset: 'continents', seed: 2904, decree: 'total_war' });
    return list;
}

// ------------------------------------------------------------------ evaluation (worker side)
async function evaluate({ era, theta, scenario, years }) {
    const [{ World }, { AISystem }, mlp, { profileFor }] = await Promise.all([
        importModule('js/world.js'),
        importModule('js/simulationAI.js'),
        importModule('js/rlMlp.js'),
        importModule('js/rlBrain.js'),
    ]);
    mlp.setMlpWeightsOverride({ [era]: mlp.unflattenMlp(Float32Array.from(theta)) });
    const w = new World(120, 120, 16);
    w.generate(scenario.preset, scenario.seed);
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
    const civ = () => ai.entities.filter((e) => e.rl && e.isAlive());
    const startPop = Math.max(1, civ().length);
    const startRaces = new Set(ai.villages.map((v) => v.race));
    const startBuildings = Math.max(1, ai.villages.reduce((n, v) => n + v.buildings.length, 0));
    let stableSamples = 0;
    let samples = 0;
    let intrinsicSum = 0;
    let intrinsicN = 0;
    const ticks = Math.max(1, Math.round(years * TICKS_PER_YEAR));
    for (let t = 1; t <= ticks; t++) {
        w.step();
        ai.step(TICK_DT);
        if (t % 20 === 0) freeze();
        if (t % TICKS_PER_YEAR === 0 || t === ticks) {
            for (const v of ai.villages) {
                samples++;
                if (v.resources.food >= Math.max(1, v.population) * 2) stableSamples++;
            }
            for (const e of civ()) {
                intrinsicSum += e.rl.intrinsic || 0;
                intrinsicN++;
            }
        }
    }
    const endPop = civ().length;
    const endRaces = new Set(ai.villages.filter((v) => v.population > 0).map((v) => v.race));
    const endBuildings = ai.villages.reduce((n, v) => n + v.buildings.length, 0);
    const survival = Math.min(2, endPop / startPop) / 2;
    const growth = Math.min(3, endBuildings / startBuildings) / 3;
    const stability = samples > 0 ? stableSamples / samples : 0;
    const intrinsic = intrinsicN > 0 ? intrinsicSum / intrinsicN : 0;
    const extinction = startRaces.size > 0 ? [...startRaces].filter((r) => !endRaces.has(r)).length / startRaces.size : 0;
    const p = profileFor(era);
    return 1.0 * survival + 1.2 * growth + 0.8 * stability + p.betaSelf * intrinsic - 2.5 * extinction;
}

if (!isMainThread) {
    parentPort.on('message', async (job) => {
        try {
            parentPort.postMessage({ id: job.id, fitness: await evaluate(job) });
        } catch (err) {
            parentPort.postMessage({ id: job.id, error: String(err?.stack || err) });
        }
    });
} else {
    await main();
}

// ------------------------------------------------------------------ trainer (main thread)
function parseArgs(argv) {
    const a = {
        eras: [3, 4, 5, 6], generations: 120, pairs: 24, years: 200, sigma: 0.08, lr: 0.03, decay: 0.001,
        seed: 2901, out: join(ROOT, 'js/rlMlpWeights.js'), workers: Math.max(1, availableParallelism() - 1), quiet: false,
    };
    for (const arg of argv) {
        const [k, v] = arg.replace(/^--/, '').split('=');
        if (k === 'help') {
            console.log('usage: node tools/trainRlMlp.mjs [--eras=3,4,5,6] [--generations=120] [--pairs=24] [--years=200]\n'
                + '  [--sigma=0.08] [--lr=0.03] [--decay=0.001] [--seed=2901] [--workers=N] [--out=js/rlMlpWeights.js] [--quiet]\n'
                + 'Full spec budget ≈ days; a reduced run: --generations=12 --pairs=6 --years=20');
            process.exit(0);
        }
        if (k === 'eras') a.eras = v.split(',').map(Number).filter((e) => e >= 3 && e <= 6);
        else if (k === 'out') a.out = v;
        else if (k === 'quiet') a.quiet = true;
        else if (k in a) a[k] = Number(v);
        else throw new Error(`unknown option --${k}`);
    }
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
            else cb.resolve(m.fitness);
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

async function main() {
    const opt = parseArgs(process.argv.slice(2));
    const { MLP_PARAMS, unflattenMlp } = await importModule('js/rlMlp.js');
    const log = (...m) => opt.quiet || console.log(...m);
    const pool = makePool(Math.max(1, Math.min(opt.workers, opt.pairs * 2 + 1)));
    const gauss = gaussianSource(opt.seed);
    const result = {};
    const fitnessScore = {};
    const t0 = Date.now();
    try {
        for (const era of opt.eras) {
            const scen = scenariosFor(era);
            /** Mean fitness of θ over the era's scenarios. */
            const score = async (theta) => {
                const fs = await Promise.all(scen.map((scenario) => pool.run({ era, theta: Array.from(theta), scenario, years: opt.years })));
                return fs.reduce((x, y) => x + y, 0) / fs.length;
            };
            const theta = new Float32Array(MLP_PARAMS);
            for (let i = 0; i < MLP_PARAMS; i++) theta[i] = 0.1 * gauss();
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
                const fit = await Promise.all(cands.map(score));
                const r = rankNormalise(fit);
                const n = cands.length;
                for (let i = 0; i < MLP_PARAMS; i++) {
                    let gsum = 0;
                    for (let p = 0; p < opt.pairs; p++) gsum += (r[2 * p] - r[2 * p + 1]) * eps[p][i];
                    theta[i] += opt.lr * (gsum / (n * opt.sigma)) - opt.lr * opt.decay * theta[i];
                }
                log(`T${era} gen ${g + 1}/${opt.generations}: best ${Math.max(...fit).toFixed(4)} mean ${(fit.reduce((x, y) => x + y, 0) / n).toFixed(4)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
            }
            fitnessScore[era] = Number((await score(theta)).toFixed(4));
            log(`T${era} final fitness ${fitnessScore[era]}`);
            result[era] = theta;
        }
    } finally {
        await pool.close();
    }
    writeFileSync(opt.out, renderModule(result, opt, fitnessScore, unflattenMlp));
    log(`wrote ${opt.out}`);
}

function renderModule(result, opt, fitnessScore, unflattenMlp) {
    const arr = (v) => `new Float32Array([${Array.from(v, (x) => Number(x.toFixed(4))).join(', ')}])`;
    const eras = Object.keys(result).map(Number).sort((a, b) => a - b);
    const body = eras.map((era) => {
        const W = unflattenMlp(result[era]);
        return `    ${era}: Object.freeze({\n        w1: ${arr(W.w1)},\n        b1: ${arr(W.b1)},\n        w2: ${arr(W.w2)},\n        b2: ${arr(W.b2)},\n    }),`;
    }).join('\n');
    const meta = {
        seed: opt.seed, generations: opt.generations, pairs: opt.pairs, years: opt.years, sigma: opt.sigma, lr: opt.lr,
        decay: opt.decay, eras, fitnessScore,
    };
    return `// Generated by tools/trainRlMlp.mjs — do not edit by hand (npm run train:rl).\n`
        + `export const RL_MLP_META = Object.freeze(${JSON.stringify({ ...meta, timestamp: new Date().toISOString() }).replace('"timestamp":', 'timestamp: ')});\n`
        + `export const RL_MLP_WEIGHTS = Object.freeze({\n${body}\n});\n`;
}
