# Living NPCs, one clock and a balanced mix (2026-12-26)

What was wrong, what was changed, and what it measures. "Before" is commit `6ea9e6e` (main plus
PR #12). Nobody has judged the sound by ear yet: every audio number below comes from rendering the
real Web Audio graph offline in a headless browser.

## Why the people looked stiff

| Cause | Fix | Where |
| --- | --- | --- |
| Each citizen is updated every 5th tick, and the renderer eased toward the new place: a stop-and-go of 81 % around the mean speed | the last step is replayed at constant speed until the next one is due (0 % variation) | `js/render/motion.js` |
| Legs ran on a clock, not on the ground covered: people skated or walked in place | the walk cycle follows the distance walked, for people and beasts | `characterSprites.js`, `creatureSprites.js` |
| Paths ran from tile centre to tile centre, with a stop at every waypoint | runs of waypoints are pulled straight when the line costs no more; a step carries over waypoints | `straightenPath` in `js/pathfinding.js`, `_followPath` |
| Strolls were dropped halfway for the next idea: 26 about-turns per walking minute | a walk that is nearly done is finished (12 per minute) | `_tripOn` in `js/entity.js` |
| Nobody ever did anything with anybody else | chats, evenings by the fire, tag, visits, reactions of a crowd, idle habits, emote bubbles, ten new poses | `js/social.js`, `js/art/sprites/people.js` |
| Three clocks: a sine of wall time for the darkness, a 360-tick cycle for bedtime, another for the music. People slept in the sun and worked in the dark | one clock on simulation ticks | `js/dayClock.js` |
| Everybody slept in the street | people sleep, eat and shelter inside; a "Zzz" stands over the door | `_goInside`, `memory.indoors` |

### Day clock
One day is 2,160 ticks (108 s at 1x). Tick 0 is mid-morning. It drives the light, bedtime, undead,
wolf packs, crickets and dawn music, so it stops with the pause button and speeds up with 2x and 5x.
Wolf packs used to come every 360 ticks, day and night. They now come in three waves per night, each
one wolf larger, and leave the day alone.

### Social acts
An act is a transient record in `memory.act` (`{ kind, pose, left, lookX, lookY, scene }`) and is never
saved. It lives only in the IDLE state, so any threat, order, hunger or bedtime ends it. All choices use
the simulation's seeded RNG. Chats are taken out of the 35 % leisure share, not out of work: the first
version took them from working time and deliveries fell by a third.

To add a pose: `ANIM_FRAMES` and `lifePose` in `people.js`, then `ANIMS` in `characterSprites.js`.
To add a bubble: `EMOTE_PARTS` in `people.js`.

## Logic defects fixed

| # | Defect | Before | After |
| --- | --- | --- | --- |
| 1 | the task board gave scouts ordinary jobs, so they never scouted | 0–1 reports in 700 s | 28–93 |
| 2 | babies were placed halfway between their parents | 22 % on blocked tiles or in water | 0 |
| 3 | colonists kept the id of a dead campaign and never worked | up to 190 s idle | 0 |
| 4 | job claims were wiped every second, workers piled onto one target | 27–29 % of worked tiles | 2–3 % |
| 5 | fractional and negative stocks shown in the inspector | `gold: 41.47000000000001` | whole units |
| 6 | warships left half empty, the rest walked over the sea | 6 of 14 aboard | 14 of 14 |
| 7 | couples split between towns stayed married and childless | 3–10 % of married time | ≤ 0.6 % |
| 8 | the allied-reinforcement doctrine flickered during a siege | up to 22 switches | about half as many |
| 9 | harbour trade only tried the first partner, even a broke one | 0 of 20 sales | 20 of 20 |
| 10 | the `maritime_venture` decree changed nothing | same plans | the harbour comes first |
| 11 | a king could be drafted into a conquered town's garrison | realm without a ruler | never |
| 12 | a phoenix that died of age was reborn at the same age and died again | 6 ticks | reborn young |
| 13 | short paths cut through building corners and left people stuck beside doors | stuck for good | walks round |
| 14 | canals could be dug under a standing house | possible | refused |
| 15 | a scout had to reach the centre of the town hall, which some sides of a big hall never allow | stood at the wall for minutes | reports at the wall |
| 16 | an army whose campaign ended 60 tiles away strolled until it was hungry, then walked home starving | T5 starving 0.73 % | 0.07 % |

Rows 3, 4, 6, 8 and 9 were measured on isolated fixes; the rest on the merged code. Rows 15 and 16 came
to light in the 100-year soak, once scouts really scouted.
Row 7 is a choice: one partner moves to the smaller town when both are in one realm, within reach and it
has room. Otherwise the marriage ends and both may marry again.

## Before and after

Six worlds (seeds 11–16) × 360 s unless noted:

| | before | after |
| --- | --- | --- |
| standing still with nothing to do, share of waking time | 1.5–1.6 % | 0.4 % |
| about-turns per walking minute | 26.2 | 11.2 |
| time in company or showing a feeling | 0 % | 22–24 % |
| sleep in the open | 100 % | 1.2 % |
| sleep in daylight | 53–56 % | 0 % |
| deliveries per citizen-minute | 0.41 | 0.39 |
| mean era of the towns | 2.12 | 2.35 |
| simulation cost, nothing else running | 1.2 ms per tick | 1.8 ms per tick (a tick has 50 ms) |

`tools/npcSoak.mjs`, 12 worlds (seeds 31–34 × continents, pangaea, desert) × 100 years:

| | before | after |
| --- | --- | --- |
| violent and hunger deaths per 100 citizen-years | 0.65 | 0.51 |
| undecided back-and-forth per citizen-hour, T1 / T2 / T3 | 12.7 / 15.8 / 12.7 | 8.0 / 7.7 / 8.0 |
| starving beside a full pantry, T1 / T2 / T3 | 0.38 / 0.37 / 0.13 % | 0.18 / 0.11 / 0.04 % |
| citizens standing on one spot for a minute | 0 | 0 |
| peoples died out | 0 | 0 |

War deaths swing widely between runs. With the era frozen at T5 and T6 (`tools/rlSoak.mjs`) the new code
had more of them on one set of seeds (381 against 225) and fewer on another (372 against 482).

## Sound

| | before | after |
| --- | --- | --- |
| day score | −20.5 LUFS | −26.0 |
| work, combat, interface | −38.3, −37.9, −42.0 | −28.0, −26.7, −32.8 |
| meadow by day, by night | −53.8, −50.0 | −40.6, −36.4 |
| battle: time the tune is buried under the band | 57–75 % | 1–5 % |
| battle: loudness range | 0.5–0.8 LU | 6.4–7.3 LU |

- **Mix:** the score sits under the world. The master stage is a peak limiter (−3 dB, 20:1), so a big
  moment is really louder. Balance levels in the browser, not with `tools/renderMusic.mjs`: that tool
  does not model the browser compressor's make-up gain.
- **One song through the day:** day, dawn and night share a song; the band changes at a section line, at
  most every 45 s (`Composer.setScene`). The calm scenes and the title share one tune (`THEME`).
- **Beds:** ocean, wind, fire and the new rain are 9 s stereo loops whose ends overlap at equal power.
  Snow is silent.
- **Voices:** `chatter.*` and `laugh.*` (man, woman, child) follow the chats on screen, and `_townLife`
  adds talk, children and hammers by the number of people in view.

## Tests
`tests/dailyLife.mjs` covers the clock, motion, routes, social acts, poses and the defects above.
`tests/musicComposer.mjs` covers the song that goes on through the night.
