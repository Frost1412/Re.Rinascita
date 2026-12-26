#!/usr/bin/env node
/**
 * Renders every SFX cue variant of js/sfxBank.js to 16-bit WAV files, to listen to them outside the
 * game, and prints a render-time / level table.
 *
 *   node tools/renderSfx.mjs [outDir] [--only=prefix] [--sr=48000] [--no-wet]
 *
 * outDir defaults to out/sfx/ (git-ignored). Files: <cue>_v<n>.wav (the dry mono buffer the game
 * caches) and wet/<cue>.wav (variant 0 in stereo with a reverb tail standing in for the in-game
 * reverb send, closer to what the player hears). Columns: render time per variant, length, peak,
 * loudness (K-weighted, loudest 100 ms) of the buffer, and that level after the in-game category mix.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CUE_IDS, SFX_CUES, renderCue, previewWet } from '../js/sfxBank.js';
import { SFX_ROUTE } from '../js/audio.js';
import { encodeWav, peak, loudness, gainToDb } from '../js/audioDsp.js';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}`));
const outDir = resolve(args.find((a) => !a.startsWith('--')) ?? 'out/sfx');
const only = flag('only')?.split('=')[1] ?? '';
const srOverride = Number(flag('sr')?.split('=')[1] ?? 0);
const wet = !flag('no-wet');

mkdirSync(outDir, { recursive: true });
if (wet) mkdirSync(join(outDir, 'wet'), { recursive: true });

const routeOf = (id) => SFX_ROUTE[id] ?? SFX_ROUTE[id.split('.')[0] === 'tab' ? 'tab' : id.split('.')[0]];

const rows = [];
let totalMs = 0;
let totalBytes = 0;
let files = 0;
for (const id of CUE_IDS) {
    if (only && !id.startsWith(only)) continue;
    const info = SFX_CUES[id];
    const sr = srOverride || info.rate;
    let ms = 0;
    let maxMs = 0;
    let len = 0;
    let pk = 0;
    let loud = -Infinity;
    for (let v = 0; v < info.variants; v++) {
        const t0 = performance.now();
        const x = renderCue(id, v, { sr });
        const dt = performance.now() - t0;
        ms += dt;
        maxMs = Math.max(maxMs, dt);
        len = Math.max(len, x.length / sr);
        pk = Math.max(pk, peak(x));
        loud = Math.max(loud, gainToDb(loudness(x, sr)));
        totalBytes += x.length * 4;
        writeFileSync(join(outDir, `${id}_v${v}.wav`), encodeWav([x], sr));
        files++;
        if (wet && v === 0) {
            writeFileSync(join(outDir, 'wet', `${id}.wav`), encodeWav(previewWet(x, sr, routeOf(id)?.reverb ?? 0.1), sr));
            files++;
        }
    }
    totalMs += ms;
    rows.push({ id, cat: info.cat, variants: info.variants, sr, msAvg: ms / info.variants, msMax: maxMs, len, peakDb: gainToDb(pk), loudDb: loud, gameDb: loud + gainToDb(info.mix) });
}

const pad = (s, n) => String(s).padEnd(n);
const num = (x, n, d = 1) => x.toFixed(d).padStart(n);
console.log(`${pad('cue', 16)}${pad('category', 10)}var   rate  ms/var  ms max  len s  peak dB  loud dB  game dB`);
for (const r of rows) {
    console.log(`${pad(r.id, 16)}${pad(r.cat, 10)}${num(r.variants, 3, 0)} ${num(r.sr, 6, 0)} ${num(r.msAvg, 7)} ${num(r.msMax, 7)} ${num(r.len, 6, 2)} ${num(r.peakDb, 8)} ${num(r.loudDb, 8)} ${num(r.gameDb, 8)}`);
}
console.log(`\n${rows.length} cues, ${files} files in ${outDir}`);
console.log(`render total ${totalMs.toFixed(0)} ms, cached sample memory ${(totalBytes / 1e6).toFixed(1)} MB (Float32)`);
