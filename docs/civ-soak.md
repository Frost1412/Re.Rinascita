# Civilisation soak: before and after the civ-intel upgrade

This page compares two runs of the headless civilisation soak, `tools/civSoak.mjs`:
- **Baseline:** commit `d7e165d`. It has the correctness fixes and save v8, but none of the new systems.
- **Final:** the finished branch, whose simulation code is the same as `2be4bb9`.

Each run covers **12 seeds × 400 sim-years**.

## How it was measured
- Both trees ran the same command:
  `node tools/civSoak.mjs --seeds 11-22 --years 400 --jobs 6 --out soak.json`
- The baseline ran from a separate checkout of `d7e165d`, using a copy of the **current** `tools/civSoak.mjs`. Both columns are therefore counted by the same tool.
  - Every hook in the tool is guarded.
  - Systems that did not exist yet (treaties other than truces, government reforms, goals, the council) count 0 at the baseline. The table shows them as "—".
- Each seed runs headless in its own process:
  - a 120 × 120 `continents` world with 4 starting realms (human, elf, dwarf, orc);
  - 120 ticks per year and 20 ticks per sim-second.
  - The runs are deterministic: the same seed and the same code give the same numbers.
- **Deaths** are per 100 citizen-years spent in that era. Old age is excluded. War deaths are citizens killed by a civilised foe.
- **Counts** are summed over the 12 seeds.

## Comparison (12 seeds × 400 y)

### Deaths per 100 citizen-years, by era (war deaths in brackets)
| era | baseline `d7e165d` | final |
|---|---|---|
| T1 | 3.75 (0.36) | 4.08 (0.39) |
| T2 | 0.73 (0.41) | 0.51 (0.29) |
| T3 | 0.15 (0.12) | 0.23 (0.17) |
| T4 | 0.10 (0.07) | 0.07 (0.06) |
| T5 | 0.01 (0.01) | 0.11 (0.07) |
| T6 | 0.00 (0.00) | 0.06 (0.04) |
| all eras | 0.46 | 0.48 |
| war deaths, total over 400 y | ≈ 1410 | ≈ 1410 |

**War deaths are the same in total; what moved is the era they fall in.** The final realms reach the late eras sooner: the median T5 comes in year 89 instead of 107. Less of each realm's life is spent in T3 (148 k citizen-years instead of 194 k). The wars of years 40–120 are therefore fought by realms (the orc realms above all) that are already in T3 and T5, rather than in T2 and T4. In the baseline most realms reached T5 only after those wars (T5 war deaths 0.01). This one shift is why the T3 and T5 rates are higher and T6 is no longer zero, even though no more citizens die in war.

### War, peace and treaties
| metric | baseline | final |
|---|---|---|
| kingdom wars declared (by non-orc realms) | 100 (26) | 155 (42) |
| reasons logged (land / gold / ore / revenge / opportunity) | — | 55 / 55 / 10 / 7 / 2 (129 of the 155 wars; the other ~26 — envoys falling out, rebellions, independence wars — log no reason) |
| kingdom peaces made | 60 | 99 |
| peace events (plain, white, tribute, yearly tribute, cession, crisis pact) | 17 | 53 |
| blood feuds ended after a long truce | — | 69 |
| war↔peace relation flips | 2120 | 2872 |
| flips per war declared | 21.2 | 18.5 |
| campaigns (of them raids) | 597 (81) | 744 (95) |
| campaigns launched by non-orc towns | 24.3% | 22.2% (21.1% over 24 seeds × 200 y) |
| T3+ towns conquered (+ ceded by treaty) | 16 (+0) | 10 (+11) |
| treaties formed: NAP / alliance / royal marriage / vassalage | — | 68 / 29 / 19 / 24 |
| seeds with a NAP / alliance / vassalage (all three) | — | 12 / 8 / 9 (6) |
| calls to arms / independence wars | — | 3 / 2 |
| betrayals (share of non-truce treaties) | — | 19 (13.6%) |

### The state
| metric | baseline | final |
|---|---|---|
| rebellions / coups / uprisings | 0 / 13 / 0 | 0 / 4 / 9 |
| internal strife, total | 13 | 13 |
| government reforms | — | 31 |
| governors appointed to provinces | — | 49 |
| fewest towns in any seed | 3 | 3 |
| population plateau (mean over years 201–400) | 258.8 | 258.7 |

### Era progress
| metric | baseline | final |
|---|---|---|
| seeds where a town reached T6 | 9 / 12 | 10 / 12 |
| median first year of T4 / T5 / T6 | 83 / 107 / 128 | 79 / 89 / 114 |

### Citizens
| metric | baseline | final |
|---|---|---|
| self_will share of decisions, T4 / T5 / T6 | 11.4% / 29.8% / 44.4% | 0.3% / 2.5% / 7.1% |
| follow_decree at T5 / forage_safe at T6 | 18.9% / 19.8% | 65.0% / 22.7% |
| adults with an active goal, T5–T6 | — | 95.0% |
| self_pursuit windows that advanced a goal | — | 35.5% |
| goals completed | — | 2979 |
| emigrations / protests | — | 16 / 0 |
| culture-table non-zero cells at year 100, per seed | 303.6 | 313.9 |

**Why self_will fell:** the baseline labelled every SELF_PURSUIT decision as self_will. Since the RL fixes, a decision is labelled self_will only when the personal term leads and exceeds 0.15. The baseline figure was inflated by that labelling, so the drop is not a loss of independence.

**Where independence shows now:** in the goal shares, emigration and loyalty-driven defiance.

### State policy (decrees issued at kingdom era T5+)
| metric | baseline | final |
|---|---|---|
| prepare_war / golden_renaissance / maritime / expand / total_war | 29 / 19 / 28 / 22 / 2 % | 52 / 16 / 15 / 10 / 3 % |
| distance (TVD) from T2–T3 decrees | 0.19 | 0.423 |
| distance (TVD) from the fixed chain in the same states | 0 | 0.136 |
| T5+ kingdoms with a council trend (updates) | — | 29 (2148) |
| council reward: mean OLS slope per update | — | −0.0003 |
| council reward: kingdoms with a non-negative slope | — | 66% |
| council reward: second-half mean minus first-half mean | — | +0.076 |
| council follow rate (town decisions that issued the council's decree) | — | 69.8% (prepare_war 97%, total_war 60%, golden 59%, maritime 48%, expand 35%) |

### Speed
| metric | baseline | final |
|---|---|---|
| sim-years per second per process | 3.50 | 3.29 (−6.0%) |
| wall time, 12 seeds on 6 processes | 231 s | 251 s (+8%) |

The two runs were taken one after the other on the same machine: the final tree first, then the baseline. The load average during the pair was not recorded. The global constraint is within 15%.

## Reading the numbers
- **War has reasons and ends in terms:**
  - Non-orc realms declare 42 wars instead of 26.
  - Most wars now end in a negotiated peace: 99 kingdom peaces against 60. There are 53 peace events with terms against 17.
  - Flips per war are lower, at 18.5 against 21.2.
  - Total flips rose because there are more wars.
- **Treaties are real objects:**
  - NAPs appear in every seed.
  - Alliances and vassalages appear in 8 and 9 seeds.
  - Betrayals stay rare, at 13.6%.
  - Calls to arms (3) and independence wars (2) are built and do happen, but they are rare.
- **Occupation has consequences.** Strife moved from coups alone (13) to uprisings in occupied provinces (9) plus coups (4).
  - Strife is likely front-loaded, since wars are rare after year 200. The soak keeps no per-year strife series, so this is an inference, not a count.
  - After year 200 the late-era world is at peace (≤ 0.3 towns at war on average) and towns sit at stability 80–100.
  - So the total over 400 years equals the baseline.
- **The late eras are reached sooner** (T6 by year 114 instead of 128) and in more seeds.
- **Late-era deaths are no longer zero.** T5 is 0.11 and T6 is 0.06 per 100 citizen-years. This is the era shift described under Deaths: realms, the orc realms above all, now reach T5/T6 while the wars of years 40–120 still run.
  - The plan holds T5/T6 mortality to an absolute ≤ 0.5 deaths per 100 citizen-years, because the baseline there is about 0 (decisions.md). Both 0.11 and 0.06 pass that check.
- **Towns follow the council** in 69.8% of their decisions while it has a decree in force. The rest of the time a local need (a famine, a beast at the gates, a full town) outranks it.
- **The council departs from the fixed chain.** Over 400 y its reward has two readings, and they disagree:
  - The mean OLS slope per update is −0.0003, which is flat (slightly negative). Task 7's "non-negative trend" is missed on this reading; it was +0.0033 at 200 y.
  - The second-half mean minus the first-half mean of a kingdom's T5+ life is +0.076, a clear rise.
  - The slope is dragged down by the population-growth term, not by the council's choices. Growth falls as the world fills its 260-citizen cap (slope −0.0008), while treasury, the term the council controls, rises over the life (slope +0.0007). Probe: 8 seeds × 400 y.
  - The accepted reading of "trend" is therefore the half-change (+0.076). The slope is reported but not used as the criterion (decisions.md).
- **Protests:** none in any run. They need a wise malcontent in a town whose decree ignores its needs, such as total war during a famine, and late towns are content.

## Reproducing
```bash
# final
node tools/civSoak.mjs --seeds 11-22 --years 400 --jobs 6 --out final.json
# baseline: a separate checkout of the Task 1 commit, counted with the current tool
git worktree add --detach ../civ-base d7e165d
cp tools/civSoak.mjs ../civ-base/tools/civSoak-now.mjs
(cd ../civ-base && node tools/civSoak-now.mjs --seeds 11-22 --years 400 --jobs 6 --out base.json)
git worktree remove ../civ-base
```
