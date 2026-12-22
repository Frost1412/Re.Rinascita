// revo_v29 Task 7: Tiny MLP prior (12 → 16 tanh → 9) and the deterministic ES trainer.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MLP_PARAMS, MLP_ERAS, flattenMlp, mlpWeightsFor, predictMlpLogits, setMlpWeightsOverride, unflattenMlp } from '../js/rlMlp.js';
import { RL_MLP_WEIGHTS } from '../js/rlMlpWeights.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export default function register(test) {
    test('RL MLP: 361 parameters per era, shipped for T3..T6 when trained', () => {
        assert.equal(MLP_PARAMS, 361);
        for (const era of MLP_ERAS) {
            const W = RL_MLP_WEIGHTS[era];
            if (!W) continue; // placeholder module before the first training run
            assert.equal(flattenMlp(W).length, 361);
            assert.equal(W.w1.length, 192);
            assert.equal(W.b1.length, 16);
            assert.equal(W.w2.length, 144);
            assert.equal(W.b2.length, 9);
        }
    });

    test('RL MLP: inference matches a hand-computed case; zero logits below T3', () => {
        const theta = new Float32Array(MLP_PARAMS);
        const W = unflattenMlp(theta);
        // hidden 0 = tanh(0.5·x0 + 0.1), hidden 1 = tanh(-1·x1); out 2 = 2·h0 − 1·h1 + 0.25
        W.w1[0] = 0.5;
        W.b1[0] = 0.1;
        W.w1[12 + 1] = -1;
        W.w2[2 * 16 + 0] = 2;
        W.w2[2 * 16 + 1] = -1;
        W.b2[2] = 0.25;
        const x = new Float32Array(12);
        x[0] = 0.8;
        x[1] = 0.6;
        const out = new Float32Array(9);
        setMlpWeightsOverride({ 4: W });
        try {
            assert.equal(predictMlpLogits(x, 4, out), true);
            const want = 2 * Math.tanh(0.5 * 0.8 + 0.1) - Math.tanh(-0.6) + 0.25;
            assert.ok(Math.abs(out[2] - want) < 1e-5, `${out[2]} vs ${want}`);
            assert.equal(out[0], 0);
            out.fill(9);
            assert.equal(predictMlpLogits(x, 2, out), false);
            assert.deepEqual([...out], new Array(9).fill(0), 'T2 has no prior');
            assert.equal(mlpWeightsFor(3), null, 'override without T3 → no prior at T3');
        } finally {
            setMlpWeightsOverride(null);
        }
    });

    test('RL MLP trainer: a 1-generation smoke run is deterministic and writes a loadable module', () => {
        const dir = mkdtempSync(join(tmpdir(), 'rlmlp-'));
        try {
            const run = (name) => {
                const out = join(dir, name);
                execFileSync(process.execPath, [join(ROOT, 'tools/trainRlMlp.mjs'), '--eras=3', '--generations=1', '--pairs=1', '--years=1', '--seed=7', `--out=${out}`, '--quiet'], { cwd: ROOT, timeout: 120000 });
                return out;
            };
            const a = run('a.js');
            const b = run('b.js');
            const strip = (p) => readFileSync(p, 'utf8').replace(/timestamp: [^,}]*/, '');
            assert.equal(strip(a), strip(b), 'same seed → same weights');
            const probe = `const m = await import(${JSON.stringify(pathToFileURL(a).href)}); const W = m.RL_MLP_WEIGHTS[3];
                console.log(JSON.stringify([W.w1.length + W.b1.length + W.w2.length + W.b2.length, m.RL_MLP_META.seed, m.RL_MLP_META.generations]));`;
            const got = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' }));
            assert.deepEqual(got, [361, 7, 1]);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
}
