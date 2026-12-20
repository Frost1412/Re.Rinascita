# NPC review: defects, fixes, tests and retraining

This page records a review of the citizen and creature AI (`js/entity.js`, `js/mind.js`,
`js/rlBrain.js`, `js/rlMlp.js`, `js/simulationAI.js`, `js/beastPressure.js`), what was wrong, what
changed, how it is tested, and the numbers before and after on the same seeds.

- **Base:** commit `3a0bf4d` (the branch point).
- **Fixed:** the citizen and creature fixes below (commits `bf8d994`, `06f5f39`).
- **Final:** the fixed simulation plus the MLP weights kept from the retraining (see the last part).

{{FINAL_COMMIT_NOTE}}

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
`npm test`: {{TEST_COUNT}} tests, all passing. New files (registered in `tests/runTests.mjs`):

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
about {{SOAK_TEST_SECONDS}} s to `npm test`.

Changed: `tests/civIntelT2.mjs` item 5 (the blood lesson needs a fresh decision) now makes its
decision in a telling state (hp 25 %), since a quiet one no longer teaches.

## Before and after (fixes only, shipped MLP weights)
{{NPC_TABLES}}

## Retraining the MLP prior
{{TRAINING}}

## Final numbers
{{FINAL_TABLES}}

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
{{OPEN_POINTS}}
