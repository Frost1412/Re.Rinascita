/**
 * revo_v29 Tiny MLP prior (spec §6.1): 12 features → 16 tanh → 9 linear logits, one weight set per
 * era T3..T6, trained offline by tools/trainRlMlp.mjs and shipped in rlMlpWeights.js. The brain adds
 * wMlp · logits[a] to score(s, a); the MLP itself never learns in the browser (culture and personal
 * Q do that online).
 */
import { RL_MLP_WEIGHTS } from './rlMlpWeights.js';

export const MLP_IN = 12;
export const MLP_HIDDEN = 16;
export const MLP_OUT = 9;
/** 12·16 + 16 + 16·9 + 9 */
export const MLP_PARAMS = MLP_IN * MLP_HIDDEN + MLP_HIDDEN + MLP_HIDDEN * MLP_OUT + MLP_OUT;
export const MLP_ERAS = Object.freeze([3, 4, 5, 6]);

let override = null;

/** Trainer hook: `{ [era]: weights }` replaces the shipped weights (null restores them). */
export function setMlpWeightsOverride(map) {
    override = map || null;
}

/** Weight set used at `era` (T6 also serves anything later), or null below T3 / when none exists. */
export function mlpWeightsFor(era) {
    const e = Math.floor(Number(era) || 0);
    if (e < 3) return null;
    const k = Math.min(6, e);
    const src = override || RL_MLP_WEIGHTS;
    return src?.[k] ?? null;
}

const _hidden = new Float32Array(MLP_HIDDEN);

/** Logits for feature vector `x` into `out` (Float32Array(9)); zeros and false when there is no prior. */
export function predictMlpLogits(x, era, out) {
    const W = mlpWeightsFor(era);
    if (!W) {
        out.fill(0);
        return false;
    }
    const { w1, b1, w2, b2 } = W;
    for (let h = 0; h < MLP_HIDDEN; h++) {
        let z = b1[h];
        const row = h * MLP_IN;
        for (let i = 0; i < MLP_IN; i++) z += w1[row + i] * x[i];
        _hidden[h] = Math.tanh(z);
    }
    for (let o = 0; o < MLP_OUT; o++) {
        let z = b2[o];
        const row = o * MLP_HIDDEN;
        for (let h = 0; h < MLP_HIDDEN; h++) z += w2[row + h] * _hidden[h];
        out[o] = z;
    }
    return true;
}

/** Flat parameter vector [w1, b1, w2, b2] → weight set (views share the vector's buffer). */
export function unflattenMlp(theta) {
    let o = 0;
    const take = (n) => {
        const v = theta.subarray(o, o + n);
        o += n;
        return v;
    };
    return { w1: take(MLP_IN * MLP_HIDDEN), b1: take(MLP_HIDDEN), w2: take(MLP_HIDDEN * MLP_OUT), b2: take(MLP_OUT) };
}

/** Weight set → flat Float32Array(MLP_PARAMS). */
export function flattenMlp(W) {
    const out = new Float32Array(MLP_PARAMS);
    out.set(W.w1, 0);
    out.set(W.b1, MLP_IN * MLP_HIDDEN);
    out.set(W.w2, MLP_IN * MLP_HIDDEN + MLP_HIDDEN);
    out.set(W.b2, MLP_IN * MLP_HIDDEN + MLP_HIDDEN + MLP_HIDDEN * MLP_OUT);
    return out;
}
