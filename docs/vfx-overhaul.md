# VFX overhaul (2026-12-20)

Follows the technical pass in `docs/sfx-vfx-upgrade.md` (culling, caps, adaptive quality, trauma shake,
photosensitivity caps). That pass made the VFX cheap and safe; this one makes them read as pixel art.

## What looked bad (headless screenshots, before)

- Every effect was single-colour squares: fire tiles were flat orange rectangles with a yellow square core,
  smoke and dust were grey translucent squares, explosions a soft banded blob.
- Nothing had stages: no anticipation (a meteor just appears), the impact is one frame of squares, no aftermath
  (no crater, scorch, smoke column, blood, cracks).
- Night was a 24 % blue overlay: no darkness, no light pools from windows, fires or magic.
- No atmosphere: no weather, no rain or snow with the seasons, the rain power was 3–4 one-pixel drops a call.
- Combat did not read: 0.16 s slashes, no directional sparks, no blood on the ground, no death poof or soul.
- Earthquake and era-up were nearly invisible (a faint ring, nothing for a new era).

## What changed

| File | Change |
|---|---|
| `js/vfx/pixelSprites.js` (new) | Procedural pixel sprite atlas built once at start (no assets): flame tongues (3 sizes × 6 frames), smoke / dust / steam / miasma / holy / acid / frost puffs (7 sizes × 4 Bayer-dithered fade steps), fireballs that break up into smoke, debris chunks and chips of 12 materials (4 tumble frames), droplets, splash crowns, ripples, leaves and petals, snow, glyph sparkles (star, spark, heart, cross, rune, note × 8 tints), soul wisp, dove, firework rocket, scorch marks, craters (plain and molten), splats, quake cracks, claw prints, magic circles, banded light sprite. Everything is drawn on the 0.5-unit grid of the 32 px art, lit from the top-left with 3-tone ramps and warm dark outlines. Node-safe: frames are computed headless, only the canvas is skipped. |
| `js/vfx/decals.js` (new) | Ground decal layer under everything that stands: preallocated slots, capped (140), re-adding at the same spot refreshes, quantised fade over the last 40 % of life, view-culled. |
| `js/vfx/lightMap.js` (new) | Night light map: a world-aligned low-res buffer filled with the ambient light (moonlit blue at night, amber at dusk, grey under storms), lights added with `lighter`, then multiplied over the world. Lights live in a preallocated `Float32Array`, are culled to the view and capped (200, `dropped` counter). Texel size 1/2/4… world units keeps the buffer under 480 × quality texels wide. |
| `js/vfx/weather.js` (new) | Weather tied to season, biome and the rain / acid powers: the view is sampled for season, desert and water share; random fronts are wetter in autumn / winter / spring and dry over deserts; drops become snow over winter or snow tiles and vanish over sand and lava; slanted rain streaks with splashes and ripples on water; wind-blown autumn leaves and spring petals; drifting cloud shadows (replace the renderer's ellipses), dark rain-cell clouds under the rain and acid powers, dusk / damp mist banks. Drop counts scale with quality and reduced motion (half). |
| `js/vfx.js` | Rewritten on top of the above, same public API. Particles carry an atlas sprite, animation mode (once over life, loop, puff growth + dither fade, tumble-then-settle), drag and flags (glow, streak, lands as splat, splash, light, settle). Signature sequences in a pooled effect table (24 slots). See "Effects" below. |
| `js/renderer.js` | Pass order: terrain → overlays (legacy fire blocks only when the VFX atlas could not be built) → borders, roads → **VFX ground decals** → y-sorted world (**VFX flames** are items of this pass, so units in front of a fire cover it) → **VFX base pass** → **weather cloud shadows** → birds → **light map** (replaces the flat night tint when it draws) → **additive glow** → capture rings, entity overlays, village labels, fireflies → **popup texts** → grid, cursor → age tint → **screen pass** (season grade, night vignette, flash). The old order is kept for a VFX object without the new methods. |
| `js/engine.js` | `world.onEvent` also calls `vfx.onWorldEvent(entry, tileSize)`; `updateAmbient` gets `elapsedTime` (work chips sync with the work animation). |
| `js/godPowers.js` | Earthquake uses `spawnQuake`, nuke uses `spawnNova`; heal / inspire / bless / peace use `spawnBlessing`; war adds `spawnWarDeclared`. Calls use `?.` so stub VFX objects in tests keep working. |
| `js/simulationAI.js` | One VFX-only line in the death block: `this.vfx.spawnDeath?.(…)`. |

## Effects

- **Fire**: three animated flame tongues per burning tile (size by remaining fuel), a glowing ember bed decal,
  embers and growing smoke puffs that drift with the wind, warm light pools at night; badly damaged buildings
  get roof flames and smoke, ruins smoulder for 25 s.
- **Explosion** (`spawnExplosion`): fireball sprite(s) that break up into smoke, spark streaks, debris of the
  local ground material that tumbles, bounces and settles, a rolling dust ring, embers, growing smoke, heat
  light, two capped shockwaves and a scorch decal. Over water: splash crown, droplets, steam, ripples.
- **Meteor**: anticipation (growing ground shadow, pulsing dashed warning ring, tremor pebbles, heat light),
  flame + smoke + spark trail, impact (explosion 1.8, debris, capped flash), aftermath (molten crater and
  scorch decals, a 6 s smoke column with embers, an 8 s crater glow at night).
- **Lightning**: branching bolt as before plus a star scorch decal, ground sparks, electric glyph crackle, a smoke
  wisp and a sky + ground light in the light map.
- **Earthquake** (`spawnQuake`): branching crack decals, dust bursting along them for 1.4 s, rocks popping, a
  squashed rolling ground ring.
- **Nuke** (`spawnNova`): capped flash, white fireball, three shock rings, a dust wall, a mushroom cloud
  (stem, then a spreading cap with fire glints) for 6 s, raining embers, molten crater, burn ring, long glow.
- **UFO**: scanline tractor beam, abduction sparkles, scorch marks where it fires, beam light.
- **Rain / acid powers**: a local rain cell (dark cloud, dense streaks, splashes, acid hiss puffs).
- **Plague**: low miasma cloud (one per brushed area), purple / green spores; infected citizens trail miasma.
- **Heal / inspire / bless / peace / crown** (`spawnBlessing`): rising glyph column (crosses, runes, hearts,
  stars), a magic circle decal, a soft light; crown adds a light shaft and confetti; peace releases doves and
  petals. Drag tools keep one column that follows the brush.
- **Combat**: slashes have a white core, a coloured edge and a smear and live 1.5× longer; `spawnImpact`
  draws a star spark and directional spark streaks along the slash direction (same-frame `spawnSlash` at the
  same point) plus a dust puff; blood bursts become droplets that fly, fall and land as small splats (one
  splash crown); arrows have a fletching streak and drop splinters; stones tumble with a ground shadow;
  cannonballs leave a smoke trail and a scorch; plasma bolts travel with a trail and burst.
- **Death** (`spawnDeath`): splat decal by race (blood, ichor, bone, ember, mana; only with the blood law),
  a dust poof, a soul wisp rising for civilised folk (gold, with a light shaft, for leaders).
- **Work feedback** (budgeted, view-only): wood chips and leaves when chopping, stone / ore chips and sparks
  when mining, grain flecks when harvesting, splashes when fishing, dust and splinters when building, all on
  the impact frame of the swing (same phase as `selectPose`); a golden sparkle when a building completes;
  ship wakes; claw prints and dust under giants.
- **Civ events** (`onWorldEvent`): new tech tier → fireworks, golden aura and shaft over the village;
  government / reform → coronation (shaft, star crown, confetti); war declared between kingdoms → red banner
  pulses at both capitals; festival / market day → confetti and music notes.
- **Grading**: light map (night, dusk, storms), a subtle season grade (cool winter, warm autumn), night
  vignette.

## New APIs (`ParticleSystem`)

`renderGround(ctx)`, `renderClouds(ctx)`, `renderLight(ctx, night) → bool`, `renderOverlay(ctx)`,
`spawnDeath(x, y, race, leader, civilized, blood)`, `spawnBlessing(x, y, radiusPx, kind)`,
`spawnQuake(x, y, radiusPx)`, `spawnNova(x, y, radiusPx)`, `spawnEraUp(x, y)`, `spawnCoronation(x, y)`,
`spawnWarDeclared(x, y)`, `onWorldEvent(entry, tileSize)`, `ambientLight(night)`; `updateAmbient` takes an
optional 5th `elapsed`. Members: `decals` (DecalLayer), `lightMap` (LightMap), `weather` (Weather, with
`force(kind, intensity)` for demos), `fxCount`, `lifeEmitted`. Exports `MAX_FX`, `MAX_DECALS`, `MAX_LIGHTS`,
`LIFE_MAX_PER_FRAME`.

## Budgets kept

- Pools and caps: particle pool 1200; effect sequences 24; decals 140; lights 200; weather drops 480 and
  leaves 40; UFOs 16; the other old array caps are unchanged. Effects spawned by a sequence end within the
  sequence's time plus their own life. Caps never change gameplay: a meteor or UFO dropped by its cap
  still delivers its impact / every remaining beam at once.
- No allocation per particle, light, drop or decal: preallocated pools and typed buffers for lights, drops,
  leaves and building caches; colour and light-sprite caches are bounded; CSS strings for the ambient and the
  grade are rebuilt only when the value changes.
- View culling for every spawn and draw; ambient ≤ 8 particles a frame and life feedback ≤ 4 a frame (both
  × quality); weather × quality; light map texels scale with quality. When more than 200 lights are asked
  for, the small particle glows are dropped first (big transient lights, then buildings, fires and lava are
  added before them).
- Reduced motion: no shake, steady bolt, dimmed flashes, no light flicker, half the weather.
- Photosensitivity: the screen flash (≤ 0.45 alpha) and every large light pulse share one pace,
  `_takePulse`: one pulse per 0.55 s (pulses in the same frame count as one), so at most 2 in any second.
  "Large" is a radius of 60 world px or 120 screen px (zoomed in, small lights fill the view). This covers
  big flashes, explosion heat light (flash and fireball glow), the lightning light (one light for all lit
  strikes, the brightest, decaying smoothly; a strike inside the gap adds no light), firework bursts,
  blessing / banner / nova lights (those wait for the next free slot instead of being dropped). Big lights
  do not flicker. A test samples the mean WCAG luminance of a 10° field (light map, glow and flash) under
  lightning, TNT, blast, meteor, blessing and banner spam at zoom 1, 2, 4 and 6 and requires at most 2
  flashes in any second.
- World changes: `resetWorld()` (new world, Clear All, loading a save) drops every effect, decal, light,
  weather cell, meteor and UFO of the old world (their callbacks are not fired) and the id-keyed caches.
- Determinism: Math.random only; nothing writes simulation state. Tests run the new APIs with a throwing
  `simRandom` override, and run a generated world for 1200 ticks with powers and world events with and
  without the VFX attached and compare the entities, villages, tick and event count.

## Measured

Method: headless Chrome 159 on an Apple M2 (ANGLE Metal backend), 1280 × 800, the same save, seed, camera
(zoom 2) and power schedule for both builds, VFX quality pinned at 1. Base = `3a0bf4d`. A/B is interleaved:
each repetition loads each build in a fresh page, in alternating order. 3 repetitions × 180 frames per scene,
medians over the repetitions. "Frame" is one engine loop (simulation at speed 5 plus `renderer.render`)
followed by a forced raster flush (`getImageData`), so GPU work is included. The heavy scene: 25 burning tiles,
a nuke, a UFO and an earthquake at once, then a meteor and lightning every 0.5 s, TNT every 0.75 s, and rain
and acid cells for the first 2 s.

| Scene | Build | Frame avg (ms) | Frame p95 | `render` avg | `render` p95 | VFX draw avg | Particles | Decals | Lights | Drops |
|---|---|---|---|---|---|---|---|---|---|---|
| idle day | base | 13.9 | 22.0 | 2.9 | 6.6 | 0.06 | 24 | – | – | – |
| idle day | after | 13.6 | 20.8 | 2.9 | 6.0 | 0.12 | 64 | 1 | 0 | 9 |
| idle night | base | 14.7 | 23.7 | 3.1 | 7.4 | 0.06 | 31 | – | – | – |
| idle night | after | 14.7 | 21.2 | 3.1 | 6.5 | 0.28 | 96 | 3 | 92 | 13 |
| heavy day | base | 19.4 | 30.5 | 5.4 | 14.0 | 0.38 | 858 | – | – | – |
| heavy day | after | 21.8 | 29.6 | 6.0 | 12.8 | 1.59 | 938 | 140 | 200 | 270 |
| heavy night | base | 19.2 | 28.8 | 5.4 | 12.7 | 0.41 | 903 | – | – | – |
| heavy night | after | 23.2 | 33.4 | 6.5 | 14.2 | 1.52 | 958 | 140 | 200 | 270 |

Counts are the maxima over the run. In the heavy scene decals and lights reach their caps (140 and 200);
particles and drops stay under theirs (1200 and 480). A full forced rain front with no powers draws 466
drops for 0.37 ms of VFX draw time.

Caveats:

- The machine was shared with other agents (load average 5–100). The same A/B on the software backend
  (SwiftShader) gave frame times that varied up to 6× between repetitions of one build; those runs are not
  reported.
- An earlier protocol loaded three worlds one after another in one page. Both builds then stalled in the
  heavy night scene (frame p95 0.6 s base, 1.7 s after). The time went into the renderer's sprite pass
  (`pass.flush`, about 0.5 s) and the raster flush, not into VFX code (VFX draw stayed under 3 ms). The same
  scene in a fresh page did not stall. The cause is probably GPU memory pressure from sprite caches built for
  three worlds, with the VFX canvases adding to it; this was not investigated further.

Screenshots (same seed, camera and zoom; SwiftShader, 1280 × 800) were kept outside the repo: 59 before and
59 after frames of every god power, combat, fire, work, night, dusk, the four seasons, forced rain / snow /
autumn weather, a war and an era-up.
