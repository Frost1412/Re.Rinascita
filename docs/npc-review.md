# NPC review: defects, fixes, tests and retraining

This page records a review of the citizen and creature AI (`js/entity.js`, `js/mind.js`,
`js/rlBrain.js`, `js/rlMlp.js`, `js/simulationAI.js`, `js/beastPressure.js`), what was wrong, what
changed, how it is tested, and the numbers before and after on the same seeds.

- **Base:** commit `3a0bf4d` (the branch point).
- **Fixed:** the citizen and creature fixes below (commits `bf8d994`, `06f5f39`, `7ae5fca`).
- **Final:** the fixed simulation plus the MLP weights kept from the retraining (new T3 weights).

The columns below are **base** (`3a0bf4d`), **fixed** (`06f5f39`: the behaviour fixes with the
shipped MLP weights; one more fix, for a crash, came after it) and **final** (this branch: all fixes
and the new T3 weights).

## How it was measured
- `tools/npcSoak.mjs` (new): headless worlds of 120 × 120 tiles, eras running freely, sampled once
  per sim-second. It reports per era: where adult citizens spend their time (idle standing, walking,
  in a session, gathering, building, resting by reason, defending), **stuck** (no progress for 6 s
  or more), **frozen** (no 1-tile move in 60 s outside rest / build / defend / sessions),
  **returns** (A → B → A within 2 s; a quick errand looks the same, so reported only), **ping-pong**
  (A → B → A → B within 4 s: an undecided unit), **starving** (hunger ≥ 95) with food in the pantry,
  deaths by cause, RL actions and decision sources, the mean decision-window reward, deliveries and
  finished buildings, creature intents and kills, culture-table health (non-zero cells, |Q|, cells
  at the ±12 clamp, NaN). Command for every npcSoak column below:
  `node tools/npcSoak.mjs --seeds 31-34 --years 100 --presets continents,pangaea,desert --jobs 2`.
  The base column ran the same (current) tool from a checkout of `3a0bf4d`; every hook is guarded.
- `tools/rlSoak.mjs` with the era frozen at T1…T6, **16 seeds × 50 years** (seeds 4100–4115),
  one process per era. `--mlp=none|<file>` (new) swaps the MLP prior.
- `tools/civSoak.mjs --seeds 11-22 --years 200` (12 seeds, `continents`).
- All runs are deterministic: the same seed and code give the same numbers. Deaths are per 100
  citizen-years (old age excluded). Timing columns were taken on a machine shared with other jobs
  (load average 10–60), so ms/tick numbers are only comparable within one table.

## Defects found
File:line references are to the base commit `3a0bf4d`.

| # | Where | Defect | Effect seen |
|---|---|---|---|
| 1 | `entity.js:1670`, `:1677` (`_pickShelter`) | A shelter within 4 tiles of the beast was rejected, so a citizen standing by the hall ran to a farther house, crossing the pack. Children run at 0.68× speed. | About half of the T1 beast deaths were people caught on the way to a shelter they did not need to reach. |
| 2 | `entity.js:1339` | A child's danger check ignored the "ignore this monster" timer set when it gave up sheltering, so it re-entered the shelter loop at once. | Children stuck between shelter and idle near a lingering beast. |
| 3 | `entity.js:2952` | A sheltered child left after 30 s even while still safe inside. | Children stepped out next to a prowling pack. |
| 4 | `entity.js:1650`, `:1655` (`_assessMonster`) | The fight / hold / flee verdict had no hysteresis: allies stepping in and out of the 8–9 tile radius flipped it every few updates. | `defend ↔ idle` was the commonest ping-pong pair at T1–T2. |
| 5 | `entity.js:1434`, `:1488` | A unit that fled or fell back to heal turned round as soon as it passed the threshold again (flee ratio, or 0.28 for soldiers), and engaged any threat in sight on its way home. | `rest:heal ↔ defend` and `rest:flee ↔ defend` ping-pong; soldiers killed at ~30 % hp. |
| 6 | `rlBrain.js:181`, `entity.js:1218` | The REST instinct pulled from hunger 35 and `_rlApply` ate from 35. A meal removes 55, so 43 % of meals (T1–T4) were taken below hunger 50, wasting part of the meal plus a walk to the table. | Rest:eat at 9.5–28 % of adult time; extra trips. |
| 7 | `entity.js:1218`, `:1351`, `:1426`, `:2903` | Only `inventory.food` counted as food a citizen carries; a hunter's `inventory.meat` did not. | Hunters starved carrying meat when the pantry was empty. |
| 8 | `rlBrain.js:360`, `simulationAI.js:263` | A death within the decision window wrote −4.5 into the culture cell of that (state, action) whatever the state: also states with nothing wrong (no threat, healthy, fed). Most such deaths are arrows from beyond sight, plague, or raids on quiet fields. | Villages learned to fear their busiest cells (follow the decree −1.9, forage −2.4 in the commonest states). |
| 9 | `rlBrain.js:181` with `entity.js` `_rlObserve` | The brain had no notion of an empty pantry: the hunger instinct always pointed at REST (eat) even with nothing to eat. The 216-state code has no food bit (state aliasing), and adding one would change the saved Q-table shape. | Hungry citizens chose to rest at an empty table; the reflex then sent them foraging two seconds later. |
| 10 | `entity.js:2975`–`:2994` (`_stateRest`) | The meal (and the hospital) destination was the **first** tavern / bakery / granary in the building list, not the nearest. | In grown T3+ towns citizens walked across the city at hunger 70+ and reached 95+ on the way (starving beside a full pantry 0.9 % of T3 time). |
| 11 | `entity.js:2924` | A sheltered unit left as soon as the beast it fled was gone, even with the rest of the pack beside the door, and ran back in. | `idle ↔ rest:shelter` ping-pong (second commonest at T1). |
| 12 | `entity.js:4011` (`_canPursue`) | Bears and other creatures chased faster creatures that were neither their prey nor after them (foxes, direwolves, scorpions) for the full 20 s chase limit. | Bears spent 45 % of their time "attacking" quarry they could not catch. |
| 13 | `tools/trainRlMlp.mjs:93`–`:94` | The trainer's fitness capped survival at 2× start population and growth at 3× start buildings; both saturate within a few years, so every candidate scored about the same (shipped fitness 2.87–2.93 of a 3.0 ceiling) and the ES update was a random walk. It also trained and selected on the same four worlds, with no held-out check. | The shipped MLP prior was not trained toward anything measurable. |

Reviewed and found sound (no change): ε per era (0.58 → 0.04, tested values); state encoding is a
bijection over 216 states (now tested through `decodeState`); TD clamps; culture tables stay finite
and inside ±12 (max |Q| 4.5 after 100 years); personal Q tables stay small (mean 5.5, max 21 entries);
save/load of minds (`rlSave` tests; no save format change here); decision-window lengths (p50 4.25 s,
p99 11.75 s, so no reward normalisation is needed); idle crowds (3.5–5.8 % idle standing); stuck
(0.1–0.2 %) and frozen citizens (≈ 0). The council's "negative reward trend" is a kingdom-level
signal (`council.js`), not the citizens' RL; `decisions.md` already settles its reading.

## Fixes
| # | Change |
|---|---|
| 1 | `_pickShelter` races the beast: for each shelter, the lead = beast's time to it − this unit's time to it. Any shelter won by more than `SHELTER_LEAD_SECONDS` (0.5 s) beats every lost race, and among those the nearest wins; if all races are lost, the one lost by the least. Once inside it stays. From a **boss** (lair monsters: dragons and the like burn what they stand by) the old rule stays: the farthest shelter, never within 4 tiles of it. |
| 2 | The child danger check skips the monster on the ignore timer. |
| 3 | A child already inside does not give up its shelter after 30 s. |
| 4 | `FIGHT_ODDS_HYSTERESIS = 0.7`: a unit already fighting this beast (or one of its pack within 6 tiles) keeps fighting while the odds stay above 0.7 of what it takes to engage. |
| 5 | `RETREAT_RECOVER_MARGIN = 0.3`: a unit fleeing or falling back to heal keeps going until its hp is 0.3 above the threshold that sent it (cap 0.95), and on the way only strikes back at a foe already on it. `SOLDIER_RETREAT_HP = 0.28` is now a named constant. |
| 6 | `MEAL_HUNGER = 50` (`rlBrain.js`): the meal instinct starts there and `_rlApply` eats only from there. The state buckets (35 / 75, part of the spec and the saved Q tables) are unchanged. |
| 7 | `_carriesFood()` counts meat; the rest-state snack eats meat when no food is carried. |
| 8 | `isQuietState(s)` / `decodeState(s)` (`rlBrain.js`): `applyBloodLesson` skips decisions taken in a quiet state (no threat, hp bucket < 2, hunger bucket < 2). |
| 9 | `noFood` in the brain's context (nothing carried, pantry empty): the REST meal pull drops to 0 and FORAGE gets +0.5 (hunger > 35) or +1.1 (hunger > 75). Instinct only, so no state or save change. |
| 10 | `_nearestBuilding()`: meals at the nearest tavern / bakery / granary (home instead when it is 6+ tiles closer), heal and quarantine at the nearest site. |
| 11 | Before leaving a shelter, a unit looks 7 tiles around for another beast and keeps hiding from it. |
| 12 | `CHASE_FASTER_CONTACT = 2`: a creature does not start or keep a chase of a faster non-prey creature that is not attacking it, unless it is within reach + 2 tiles. |
| 13 | Trainer rebuilt (see below). |

Tools: `tools/npcSoak.mjs` (new), `--mlp` on `rlSoak` and `npcSoak`, `rl.lastReward` (the closed
window's reward, read by the tools; not saved).

## Tests
`npm test`: 391 tests, all passing. New files (registered in `tests/runTests.mjs`):

**`tests/npcBehavior.mjs`** (deterministic scenarios; 9 of the 13 that also run on the base code
fail there):

| scenario | checks | fails on base |
|---|---|---|
| hungry citizen and peckish citizen | the hungry one walks to the pantry and eats; one held just under `MEAL_HUNGER` does not | yes |
| nearest tavern | a hungry citizen eats at the tavern beside it, not the first one built across town | yes |
| meal instinct | no meal pull below 50; with nothing to eat, foraging pulls harder than a meal would | yes |
| empty pantry | a hungry citizen forages (not rest:eat) and finds food | no (guard) |
| carried meat | a starving hunter far from home eats its own catch within 3 s | yes |
| night | a tired citizen turns in at night and only gets up rested | no (guard) |
| work | builders advance a blueprint; woodcutters deliver wood | no (guard) |
| shelter race | the shelter two steps away is chosen though the wolf is within 4 tiles of it; the citizen hides there | yes |
| boss shelter | from a dragon, the far shelter, never the one beside it | no (guard) |
| soldiers | soldiers engage a direwolf; a wounded one retreats, does not turn back below the recovery line, rejoins above it | yes |
| fight hysteresis | there is a band of odds where an engaged soldier fights and a fresh one holds; never the reverse | yes |
| creatures | a wolf hunts a sheep that runs; a bear does not chase a faster fox but still strikes in reach | yes |
| RL canonical states, T1…T6 | hurt and outmatched → flee; starving with food → eat; starving, no food → forage; nothing wrong → follow the decree | yes |
| state codes, blood lessons | `decodeState` inverts `encodeState` over all 216 states; quiet states teach no lesson, threatened ones do | new API |

**`tests/npcBehaviorSoak.mjs`**: three 100-year worlds (continents, pangaea, desert, seed 31) in
parallel child processes through `tools/npcSoak.mjs`: no race dies out, population grows ≥ 4× and
never falls below half its running peak, stays ≤ 300; deaths < 3 per 100 citizen-years; per era with
≥ 200 citizen-years: stuck < 1 %, ≤ 2 frozen citizens, starving beside food < 2 %, ping-pong < 60 per
citizen-hour, finite rewards; culture tables finite and inside the clamp; creatures hunt. It adds
about 20 s to `npm test` (3 child processes on 8 cores; the whole suite runs in about 40 s).

Changed: `tests/civIntelT2.mjs` item 5 (the blood lesson needs a fresh decision) now makes its
decision in a telling state (hp 25 %), since a quiet one no longer teaches.

## Before and after
### npcSoak: 12 worlds × 100 years, eras free (seeds 31–34 × continents, pangaea, desert)
| metric | base 3a0bf4d | fixed 06f5f39, shipped MLP | final |
|---|---|---|---|
| deaths / 100 cy, all eras | 1.242 | 0.859 | 1.005 |
| buildings finished (12 runs) | 4174 | 4824 | 4723 |
| extinctions / collapses | 0 / 0 | 0 / 0 | 0 / 0 |
| population at year 100 (sum of 12) | 3120 | 3120 | 3119 |
| **T1** citizen-years | 66070.5 | 63840.2 | 65712.7 |
| T1 deaths / 100 cy (beast, war) | 2.606 (2.422, 0.183) | 1.847 (1.518, 0.329) | 2.214 (1.598, 0.615) |
| T1 ping-pong / citizen-hour | 28.123 | 21.655 | 21.838 |
| T1 starving beside food | 0.3 % | 0.3 % | 0.3 % |
| T1 rest (of which eat) | 24.9 % (9.5 %) | 26.9 % (5.5 %) | 27.8 % (4.9 %) |
| T1 deliveries, builds per adult-hour | 26.52, 18.36 | 26.13, 19.98 | 26.2, 20.49 |
| **T2** citizen-years | 76786.8 | 71127.8 | 75804.5 |
| T2 deaths / 100 cy (beast, war) | 0.546 (0.159, 0.385) | 0.554 (0.1, 0.451) | 0.503 (0.108, 0.392) |
| T2 ping-pong / citizen-hour | 21.254 | 17.524 | 15.495 |
| T2 starving beside food | 0.7 % | 0.3 % | 0.4 % |
| T2 rest (of which eat) | 24.4 % (20.1 %) | 18.4 % (12.4 %) | 19.0 % (13.3 %) |
| T2 deliveries, builds per adult-hour | 26.77, 17.28 | 30.31, 19.38 | 26.7, 18.63 |
| **T3** citizen-years | 38015.5 | 42981.5 | 40770.7 |
| T3 deaths / 100 cy (beast, war) | 0.634 (0, 0.634) | 0.275 (0.007, 0.268) | 0.346 (0.002, 0.343) |
| T3 ping-pong / citizen-hour | 15.906 | 13.351 | 15.909 |
| T3 starving beside food | 0.9 % | 0.4 % | 0.4 % |
| T3 rest (of which eat) | 32.4 % (28.5 %) | 19.1 % (13.1 %) | 18.8 % (14.1 %) |
| T3 deliveries, builds per adult-hour | 15.01, 15.18 | 21.09, 17.85 | 23.99, 16.4 |
| **T4** citizen-years | 9997.8 | 18504.2 | 14248.8 |
| T4 deaths / 100 cy (beast, war) | 0.18 (0, 0.18) | 0.076 (0, 0.076) | 0.239 (0.007, 0.232) |
| T4 ping-pong / citizen-hour | 9.524 | 12.091 | 14.246 |
| T4 starving beside food | 0.9 % | 0.3 % | 0.3 % |
| T4 rest (of which eat) | 26.1 % (22.7 %) | 15.7 % (12.4 %) | 17.1 % (13.1 %) |
| T4 deliveries, builds per adult-hour | 14.61, 11.78 | 19.39, 11.79 | 14.49, 13.51 |
| **T5** citizen-years | 2429 | 6851.2 | 4635 |
| T5 deaths / 100 cy (beast, war) | 0 (0, 0) | 0.598 (0, 0.598) | 0.259 (0, 0.259) |
| T5 ping-pong / citizen-hour | 15.131 | 19.623 | 16.417 |
| T5 starving beside food | 0.5 % | 0.4 % | 0.5 % |
| T5 rest (of which eat) | 21.4 % (16.6 %) | 18.6 % (12.6 %) | 20.4 % (14.9 %) |
| T5 deliveries, builds per adult-hour | 25.52, 8.9 | 23.38, 8.45 | 20, 8.21 |
| culture: non-zero cells / village, max abs Q, NaN | 23.4, 9.577, 0 | 23.3, 4.5, 0 | 22.8, 4.502, 0 |
| bear time spent attacking | 45.0 % | 8.6 % | 8.0 % |

Stuck stays at 0.1–0.3 % and frozen citizens at 0–1 in every column. In every column all 12 worlds
grow from 16 citizens to the population cap (259–260 at year 100), with no extinction or collapse.

Reading it:
- **Deaths** fall by a fifth overall (1.24 → 1.01 per 100 citizen-years) and **T1 beast deaths by a
  third** (2.42 → 1.60). Mostly the shelter fixes: on two T1 test worlds (seeds 4100–4101, 50 years)
  the shelter changes alone took beast deaths from 171 to 92.
- **Meals:** rest:eat drops from 9.5–28.5 % of adult time to 4.9–14.9 %; starving beside a full
  pantry halves at T2–T4 (0.7–0.9 % → 0.3–0.4 %).
- **Ping-pong** falls at T1–T2 (28.1 → 21.8 and 21.3 → 15.5 per citizen-hour). From T3 on the
  numbers move both ways between runs: the eras are reached at different times in each world
  (T4 has 10.0 k citizen-years in the base and 14.2 k in the final), so these rows mix different
  wars. `defend ↔ idle` is still the commonest pair at T1 (direwolf packs strike and fall back).
- **Work:** builds +13 % (4174 → 4723 in the same 100 years); deliveries per adult-hour up at T3
  (15.0 → 24.0).
- **Bears** spend 8 % of their time attacking instead of 45 %.
- **War deaths** move with the campaigns of a few worlds; T1 war deaths rose (0.18 → 0.62 per 100
  citizen-years). See open points.

### rlSoak: era frozen, 16 seeds × 50 years (seeds 4100–4115)
Mortality per 100 citizen-years (beast and war deaths counted over the 16 worlds) and resources
gained per citizen-year:

| era | base 3a0bf4d | fixed 06f5f39, shipped MLP | final |
|---|---|---|---|
| T1 | 2.22 (beast 1351, war 24) · gain 0.48 | 1.18 (beast 676, war 122) · gain 0.43 | 1.1 (beast 661, war 83) · gain 0.44 |
| T2 | 0.47 (beast 112, war 318) · gain 0.61 | 0.56 (beast 87, war 397) · gain 0.62 | 0.59 (beast 86, war 442) · gain 0.62 |
| T3 | 0.45 (beast 1, war 419) · gain 0.72 | 0.67 (beast 0, war 644) · gain 0.72 | 0.48 (beast 2, war 434) · gain 0.73 |
| T4 | 0.49 (beast 2, war 497) · gain 0.81 | 0.48 (beast 1, war 487) · gain 0.81 | 0.48 (beast 1, war 487) · gain 0.81 |
| T5 | 0.5 (beast 0, war 511) · gain 0.84 | 0.47 (beast 0, war 489) · gain 0.84 | 0.47 (beast 0, war 489) · gain 0.84 |
| T6 | 0.38 (beast 1, war 371) · gain 0.64 | 0.4 (beast 0, war 402) · gain 0.64 | 0.4 (beast 0, war 402) · gain 0.64 |
| T1 ÷ T4–T6 (target 1.5–2.5×) | 4.86× | 2.62× | 2.44× |
| civilians outside war, T1 ÷ T4–T6 | 29.1× | 12.75× | 13.12× |
| RL ms / tick (max era) | 0.1359 | 0.0886 | 0.0274 |

- T1 mortality halves (2.22 → 1.10); the T1 ÷ T4–T6 ratio comes into the 1.5–2.5× band
  (4.86× → 2.44×). The 2.27× in `decisions.md` (2026-12-16) no longer held at the base: late-era
  deaths had dropped since.
- T2 and T6 war deaths rose (318 → 442, 371 → 402); T3 rose with the fixes and came back with the
  new T3 weights (419 → 644 → 434).
- One race died out in one world at T1, T2 and T6 each (3 of 384 race-worlds; base 0). The T1 one
  is the humans of seed 4103, conquered by orcs. With fewer beast deaths the T1 worlds are fuller
  at year 50 (mean 205 citizens instead of 180; the median human town 38 instead of 15), and more
  of their deaths are war deaths (see open points).
- RL cost: all columns are under 0.08 ms/tick; the base and fixed timings were taken under heavy
  machine load (they are not comparable with the final one, taken on a quieter machine).

### civSoak: 12 seeds × 200 years, `continents`, eras free
| metric | base `3a0bf4d` | final |
|---|---|---|
| deaths / 100 cy T1 (war, beast) | 4.13 (0.55, 3.52) | 1.89 (0.29, 1.58) |
| T2 | 0.58 (0.33, 0.18) | 0.50 (0.35, 0.11) |
| T3 | 0.24 (0.18, 0) | 0.39 (0.30, 0) |
| T4 | 0.16 (0.12, 0) | 0.14 (0.11, 0) |
| T5 | 0.06 (0.03, 0) | 0.22 (0.16, 0) |
| T6 | 0 | 0.01 |
| population plateau | 258.6 | 258.6 |
| first year of T3 / T4 / T5 / T6 (median) | 50 / 78 / 88 / 105 | 54 / 75 / 88 / 104 |
| campaigns (orc share) | 603 (81 %) | 439 (66 %) |
| conquests, annexed towns | 97, 60 | 62, 44 |
| kingdoms at years 181–200 | 2.9 | 3.3 |
| council (T5+): mean reward slope, second-half − first-half | +0.0023, +0.075 | +0.0057, +0.064 |
| culture non-zero cells per village at year 100 | 22.5 | 22.6 |


## Retraining the MLP prior
### Trainer changes (`tools/trainRlMlp.mjs`)
- **Fitness that does not saturate.** Per run, from per-capita rates:
  `F = 1.0·alive + 1.2·growth + 0.6·work + 0.8·stability + 0.5·reward + β_self·intrinsic − 2.5·extinction`, with
  alive = 1 − (deaths per 100 citizen-years)/4, growth = ln(end/start population)/ln 16,
  work = (buildings finished per citizen-year)/0.1 (cap 1.5), stability = share of yearly village
  samples with food ≥ 2 × population, reward = the citizens' mean decision-window reward mapped from
  [−0.25, 0.25] to [0, 1] (all clamped). Shipped weights now score about 3.0 with room above.
- **More worlds, held out.** Each candidate runs on every scenario (balanced, scarce, beasts; clash
  at T5+) × `--seeds-per` world seeds. Every `--val-every` generations θ is scored on validation seeds
  never used for the update; the θ written is the best by validation (generation 0 = the start
  weights, so a run that finds nothing better writes its start weights back).
- `--init=shipped|random|zero|<module>`, `--log=<jsonl>` (one line per generation and validation),
  `--generations=0` (score and write the start weights: used to combine eras trained in separate runs);
  eras not trained keep their weights and their record (`carried`, `initFrom` in `RL_MLP_META`).
- `--mlp` on `rlSoak` / `npcSoak` and `theta: 'none'` in the evaluator, to compare against no prior.

### Run
On the fixed simulation (`bf8d994`), T3 and T4:
`node tools/trainRlMlp.mjs --eras=3,4 --generations=16 --pairs=10 --years=30 --seeds-per=2 --val-seeds=3 --val-every=4 --init=shipped --seed=2901 --workers=6`.
That is 120 thirty-year runs per generation; 57 minutes of wall clock on the 8-core machine, which
was shared with other jobs (load average 10–260). A T5/T6 run (`--generations=10 --pairs=8`, 3
workers) was started next to it and stopped after one validation, when it was clear it would not
finish inside the time budget: **T5 and T6 keep the shipped weights.** (T5–T6 are about 3 % of the
citizen-years of a 100-year world, but 29 % of a 200-year one.) The meal-destination and shelter crash fixes landed after the
snapshot; the T3 validation score of the kept weights is the same to four decimals on the final
simulation (3.0400), so they did not touch these worlds.

Training curve (mean and best of the 20 candidates per generation on the training worlds;
validation = 3 scenarios × 3 held-back seeds):

| gen | T3 mean | T3 best | T3 validation | T4 mean | T4 best | T4 validation |
|---|---|---|---|---|---|---|
| 0 | — | — | 3.0285 | — | — | 3.0445 |
| 1 | 2.9729 | 3.1496 |  | 3.0517 | 3.1234 |  |
| 2 | 2.9969 | 3.1099 |  | 3.0414 | 3.1713 |  |
| 3 | 2.9591 | 3.0872 |  | 3.0762 | 3.1771 |  |
| 4 | 3.0029 | 3.1509 | 3.0157 | 3.0940 | 3.1421 | 3.1302 |
| 5 | 2.9810 | 3.0716 |  | 3.0837 | 3.1310 |  |
| 6 | 3.0034 | 3.1027 |  | 3.0856 | 3.1294 |  |
| 7 | 2.9889 | 3.0872 |  | 3.1115 | 3.1410 |  |
| 8 | 2.9977 | 3.1376 | 3.0334 | 3.1127 | 3.1697 | 3.1250 |
| 9 | 2.9964 | 3.1537 |  | 3.1188 | 3.1561 |  |
| 10 | 2.9942 | 3.1491 |  | 3.1122 | 3.1411 |  |
| 11 | 3.0427 | 3.1384 |  | 3.1224 | 3.1454 |  |
| 12 | 3.0085 | 3.1222 | 3.0400 | 3.1128 | 3.1325 | 3.1250 |
| 13 | 3.0188 | 3.1495 |  | 3.1097 | 3.1310 |  |
| 14 | 3.0121 | 3.1317 |  | 3.1213 | 3.1409 |  |
| 15 | 3.0048 | 3.1258 |  | 3.1283 | 3.1360 |  |
| 16 | 2.9910 | 3.1075 | 3.0286 | 3.1109 | 3.1875 | 3.1254 |

T3 kept generation 12 (validation 3.0285 → 3.0400); T4 kept generation 4 (3.0445 → 3.1302).

### Held-out evaluation and decision
Scored with the trainer's own evaluator on world seeds used neither for training nor for validation
(scenario seed + 9000 + 53k), on the final simulation, paired by world (same world, the two weight
sets), mean ± standard error of the paired difference:

| era | held-out set | shipped | new | no prior | new − shipped | no prior − shipped |
|---|---|---|---|---|---|---|
| T3 | A: 12 seeds × 3 scenarios (n 36) | 3.0398 | 3.0729 | 3.0137 | +0.033 ± 0.029 (18 wins) | −0.026 ± 0.032 |
| T3 | B: next 40 seeds × 3 (n 120, disjoint from A) | 2.9979 | 3.0475 | — | **+0.050 ± 0.022** (69 wins) | — |
| T4 | A (n 36) | 3.0719 | 3.0581 | 3.0531 | −0.014 ± 0.026 (18 wins) | −0.019 ± 0.035 |
| T4 | B (n 120) | 3.0780 | 3.0689 | — | −0.009 ± 0.015 (54 wins) | — |

Set A alone was inconclusive for T3 (1.1 standard errors); set B, larger and disjoint, was run for
both eras. Pooled, T3 gains +0.046 ± 0.018 (about 2.5 standard errors), with fewer deaths (A 0.52 →
0.41, B 0.69 → 0.53 per 100 citizen-years) and slightly higher population; buildings per
citizen-year are flat (0.0313 → 0.0302 in B). T4's validation gain did not carry over to new worlds
(it was selected on 9 validation runs; the held-out difference is negative), so it is rejected.

A second check on a different tool and seeds, `rlSoak` at frozen T3, 16 seeds × 50 years (4100–4115):

| T3 | mortality / 100 cy | war deaths | gain / citizen-year | extinct races |
|---|---|---|---|---|
| shipped weights | 0.67 | 644 | 0.72 | 0 / 64 |
| new T3 weights | 0.48 | 434 | 0.73 | 0 / 64 |

**Kept: the new T3 weights. T4, T5, T6: the shipped weights.** `js/rlMlpWeights.js` records this in
`RL_MLP_META` (`initFrom` holds the training run, `carried` the eras kept from the old file).

What the prior is worth at all: with ±0.15 per action (`MLP_CONTRIB_CLAMP`) it can only reorder
near-tied choices, mostly which work to do in quiet states. No prior at all scores 0.02–0.03 below the
shipped one, within one standard error. Telling such effects apart takes 100+ paired worlds per era;
the old trainer's 4 worlds could not.


## Culture Q priors
Considered, not built. A village's culture table starts empty and is filled online (TD steps and
blood lessons); a "culture prior" path would harvest tables from long soaks, average them per race and
ship them as the starting table, as the MLP weights are shipped. Against it, for now:
- the tables are sparse: about 22 non-zero cells per village after 100 years (of 1944), mean |Q| below
  0.001 and max |Q| 4.5, so a harvested prior would mostly be zeros plus a handful of lessons;
- the lessons learned before this review were biased by defect 8 (deaths in quiet states), so a prior
  harvested from older runs would ship exactly the wrong fears;
- shipping a starting table changes what a new village's save holds from tick 0 and would need the
  same held-out evaluation the MLP gets.
If it is revisited, harvest from the fixed simulation only, keep cells with enough visits, and judge
it with `tools/trainRlMlp.mjs`'s held-out seeds and `tools/rlSoak.mjs`.

## Open points
- **War deaths after the fixes.** T1 beast deaths halved, so T1–T2 villages are larger, and war
  deaths rose at T1–T3 in the frozen-era soak and at T3/T5 in the 200-year soak, while campaigns and
  conquests fell. Ablations on 4 T3 worlds (no retreat hysteresis 249, no lesson filter 210, old meal
  thresholds 189, all fixes 266, base 138 war deaths) are inside the swing of a single campaign
  (±30 deaths per world), so no one change is to blame on that evidence. The new T3 weights bring T3
  back to the base level. Worth a look by whoever owns the war system: the T1 race extinction is an
  orc conquest; the T2 and T6 ones were not traced.
- **T1 mortality ratio** sits at 2.44×, inside the 1.5–2.5× band but near its top (recorded in
  `decisions.md`, 2026-12-20).
- **T5/T6 MLP** not retrained (time budget). The T4 retraining did not beat the shipped weights on
  held-out worlds and was dropped.
- **Decision-source telemetry:** `sourceOf` calls a choice "culture" whenever |Q_culture| is the
  largest learned term, however tiny (mean |Q| < 0.001); 57 % "culture" at T2 mostly means "instinct
  with a trace of culture". Reporting only, behaviour unaffected.
- **Sleep** rarely starts (fatigue seldom passes 48 by night): by design, left as is.
- **`defend ↔ idle`** remains the commonest T1 ping-pong pair: packs strike and fall back, and soldiers
  follow. A pursuit memory for soldiers would be the next step.

