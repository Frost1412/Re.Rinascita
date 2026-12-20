// NPC behaviour soak (docs/npc-review.md): three 100-year headless worlds (continents, pangaea,
// desert; one seed each, run in parallel child processes by tools/npcSoak.mjs) must keep their
// population alive and bounded, and their citizens out of the failure modes the review found:
// stuck or frozen in place, ping-ponging between two states, starving beside a full pantry,
// corrupted culture tables. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export default function register(test) {
    console.log('\n=== NPC BEHAVIOUR SOAK (100 years × 3 presets) ===');

    test('NPC soak: 100-year worlds on three presets keep a living, bounded population and healthy citizen behaviour', () => {
        const dir = mkdtempSync(join(tmpdir(), 'npcsoak-'));
        let S;
        try {
            const out = join(dir, 'soak.json');
            try {
                execFileSync(process.execPath, [join(ROOT, 'tools/npcSoak.mjs'), '--seeds', '31', '--presets', 'continents,pangaea,desert',
                    '--years', '100', '--jobs', '3', '--out', out], { cwd: ROOT, timeout: 600000, stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 16 << 20 });
            } catch (err) {
                // A crash in a soak world shows its stack, not just "Command failed".
                const stderr = String(err.stderr ?? '').trim().split('\n').slice(-40).join('\n');
                throw new Error(`tools/npcSoak.mjs failed (${err.status ?? err.signal ?? err.code}):\n${stderr || err.message}`);
            }
            S = JSON.parse(readFileSync(out, 'utf8'));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
        assertSoakHealthy(S);
    });
}

/** The soak's health checks, on tools/npcSoak.mjs output for seed 31 × continents, pangaea, desert. */
export function assertSoakHealthy(S) {
    assert.equal(S.population.length, 3);
    for (const p of S.population) {
        const tag = `${p.preset}/${p.seed}`;
        assert.equal(p.extinct, 0, `${tag}: no race died out`);
        assert.ok(p.final >= p.start * 4, `${tag}: the population grew (${p.start} → ${p.final})`);
        assert.ok(p.minRatio >= 0.5, `${tag}: never collapsed (min ×${p.minRatio})`);
        assert.ok(p.max <= 300, `${tag}: bounded (max ${p.max})`);
    }
    assert.equal(S.overall.extinctions, 0);
    assert.ok(S.overall.deathsPer100 < 3, `violent / hunger deaths per 100 citizen-years (${S.overall.deathsPer100})`);
    for (const [era, E] of Object.entries(S.perEra)) {
        if (E.citizenYears < 200) continue; // too few citizen-years in that era to judge
        assert.ok(E.stuckShare < 0.01, `${era}: stuck share ${E.stuckShare}`);
        assert.ok(E.frozenCitizens <= 2, `${era}: frozen citizens ${E.frozenCitizens}`);
        assert.ok(E.starvingWithFoodShare < 0.02, `${era}: starving beside food ${E.starvingWithFoodShare}`);
        assert.ok(E.pingpongPerCitizenHour < 60, `${era}: ping-pong per citizen-hour ${E.pingpongPerCitizenHour}`);
        assert.ok(Number.isFinite(E.meanReward), `${era}: finite rewards`);
    }
    assert.equal(S.culture.nonFinite, 0, 'no NaN / Infinity in culture tables');
    assert.ok(S.culture.maxAbsQ <= 12, `culture Q within its clamp (${S.culture.maxAbsQ})`);
    const kills = Object.values(S.creatures.kills ?? {}).reduce((n, k) => n + k, 0);
    assert.ok(kills > 0, 'creatures hunt and are hunted');

    // Bounds the base (3a0bf4d) misses on these worlds and the fixed code meets with room to spare
    // (docs/npc-review.md, round 2; base → fixed): T1 beast deaths 2.51 → 1.23 per 100 citizen-years,
    // T1 ping-pong 31.3 → 12.4 per citizen-hour, T1 returns 2.13 → 1.06 per citizen-minute, meals at
    // T2 / T3 21 % / 31 % → 13 % / 14 % of adult time, T3 starving beside food 1.7 % → 0.1 %, bears
    // attacking 33 % → 21 % of their time.
    const t1 = S.perEra.T1;
    assert.ok((t1.deathsByCausePer100.beast ?? 0) < 2, `T1 beast deaths per 100 citizen-years (${t1.deathsByCausePer100.beast})`);
    assert.ok(t1.pingpongPerCitizenHour < 25, `T1 ping-pong per citizen-hour (${t1.pingpongPerCitizenHour})`);
    assert.ok(t1.flipsPerCitizenMin < 1.8, `T1 returns per citizen-minute (${t1.flipsPerCitizenMin})`);
    for (const [era, E] of Object.entries(S.perEra)) {
        if (E.citizenYears < 5000) continue;
        assert.ok((E.rest.eat ?? 0) < 0.18, `${era}: share of adult time at meals (${E.rest.eat})`);
        assert.ok(E.starvingWithFoodShare < 0.012, `${era}: starving beside food (${E.starvingWithFoodShare})`);
    }
    assert.ok((S.creatures.intent?.bear?.attack ?? 0) < 0.28, `bears' time spent attacking (${S.creatures.intent?.bear?.attack})`);
}
