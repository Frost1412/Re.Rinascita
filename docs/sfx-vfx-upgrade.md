# SFX / VFX upgrade — audit and plan (2026-12-19)

Branch `hieuthunhat/sfx-vfx-upgrade` from `main` 5283dcb.

## 1. Audit (before)

### Audio (`js/audio.js`, 800 lines, Web Audio, zero assets)

| # | Finding | Impact |
|---|---|---|
| A1 | SFX and BGM buses go straight to `destination`: no master bus, no limiter. Stacked explosions + war horns clip. | Harsh distortion in big fights |
| A2 | No spatial audio. Every sim sound (hits, war horns, trade bells, creature calls) plays at full volume wherever it happens, even off-screen. | A 400-entity world is a wall of noise unrelated to what the player looks at |
| A3 | Ambience picks a random entity in the whole world, and plays even while paused. No continuous beds: waves and wind are 1 s noise one-shots every few seconds. | Ambience is choppy and ignores the view |
| A4 | BGM uses `setInterval(416 ms)` and schedules at `currentTime`: jitter, drift, throttled in background tabs. One 4-chord loop, no melody, never changes with night, war or era. | Monotone, audibly unsteady music |
| A5 | 15 of the 60 SFX are defined but never called: era ascension, coronation, season shift, sword clash, cannon, plasma, anvil, golem, UFO hum, crabzilla roar, meteor fall, acid sizzle, solar nova, tab chime (game), plus no bow sound for arrows. | Big moments (new age, tech tier, coronation, nuke) are silent or use a generic cue |
| A6 | Only on/off toggles. No volume levels. | Players mute instead of turning down |
| A7 | No voice cap: each call creates nodes. Bursts at 5x speed can schedule hundreds of oscillators. | CPU spikes, crackle |
| A8 | Audio keeps running when the tab is hidden. | Battery, annoyance |
| A9 | All voices are dry: no space/reverb, no per-voice variation (pitch jitter) — repeated hits sound mechanical. | Flat, "beepy" mix |

### VFX (`js/vfx.js`, 684 lines; render pass in `js/renderer.js`)

| # | Finding | Impact |
|---|---|---|
| V1 | No viewport culling: every particle in the world is updated, and spawn calls run for off-screen events. Render scans the whole 1200 pool and draws off-screen ones. | Wasted frame time at 5x speed |
| V2 | Particles, rings, slashes and meteors are drawn with fractional sizes, `arc()` strokes and anti-aliasing in a pixel-art game. | Blurry, off-style effects |
| V3 | Per-particle `fillStyle`/`globalAlpha` changes with continuous alpha. | Many canvas state changes |
| V4 | No additive light: fire, magic, lightning and pillars are flat colours; nothing glows at night. | Effects look dull, especially at night |
| V5 | Screenshake is white noise per frame, framerate-dependent, global (an off-screen meteor shakes the view), and ignores `prefers-reduced-motion`. | Jittery, motion-sickness risk |
| V6 | Meteor drawn as two circles; its ground shadow is drawn after the meteor (on top of it). `spawnExplosion` pushes shockwaves without the 24 cap; projectiles use `splice` and have no cap. | Visual bug, unbounded arrays |
| V7 | No ambient emitters: burning tiles have no embers or smoke, lava no sparks, houses no chimney smoke. | The living world looks static |
| V8 | Lightning is a single polyline with no branches, flash or afterglow; nukes/meteors have no screen flash or light. | Weak impact on the biggest powers |
| V9 | No adaptive quality: particle counts are fixed regardless of FPS. | Low-end devices drop frames during cataclysms |

## 2. Plan

### Audio (owner: main session)

1. **Mix chain**: `sfx`, `ambience`, `music` buses → `master` → `DynamicsCompressor` (limiter) → destination. Procedural convolution reverb send (generated impulse, no asset) for large cues.
2. **Volume levels**: master / SFX / music / ambience 0–100 % sliders in the HUD menu, persisted in localStorage; mute toggles (M, B) keep working.
3. **Spatial audio**: `AudioEngine.setListener(view)` from the camera each frame. `audio.at(wx, wy)` before any play call pans (stereo) and attenuates by distance from the view centre and zoom; far-off positional sounds are culled. Pure helper `spatialMix()` (tested).
4. **Voice budget**: max concurrent voices with priority (UI and world events beat hits); per-voice pitch jitter.
5. **Event director**: `world.onEvent` hook in `World.logEvent`; a cue table maps major event keys to cues (new age, tech tier, government/reform, coronation, rebellion, uprising, conquest, nuke, crabzilla, UFO, season…), only for keys that have no direct sound call (no double play).
6. **Wire unused SFX**: sword clash for melee, bow / cannon / plasma for ranged classes, meteor fall, acid sizzle, UFO hum, crabzilla roar, solar nova, tab chime and preset select in the HUD.
7. **Living ambience**: continuous looping beds (ocean, wind, night crickets, fire crackle) whose gains follow what is on screen (water/forest share of visible tiles, burning tiles in view, night factor, winter). Creature calls only from entities in view, positional, and stopped while paused.
8. **Adaptive music**: lookahead scheduler on the audio clock (25 ms timer, 120 ms horizon). Moods: calm (day), night (sparser, darker filter), war (minor progression, driving drums) chosen from game state with crossfade; generative pentatonic melody; tape-hiss bed.
9. **Lifecycle**: suspend the AudioContext when the tab is hidden; resume on return.

### VFX (owner: VFX implementer agent)

1. **Culling**: `setView(bounds)` each frame; spawners skip off-screen bursts (callbacks of meteors/UFOs still run); render skips off-screen particles.
2. **Pixel-crisp rendering**: snap particle positions/sizes to the 0.5-unit grid, pixel rings (stepped dots) instead of `arc()` strokes, pixel slashes, pixel meteor with tail.
3. **Batched draw**: quantised alpha steps, state set only when it changes.
4. **Additive glow pass**: `glow` particles (fire, sparks, magic, lightning, pillars) drawn with `lighter`; light flashes (radial) for explosions, lightning and nukes, stronger at night.
5. **Screenshake**: trauma model (shake = trauma²), smooth value noise, frame-rate independent decay, attenuated by distance of the source from the view, scaled to 0 under `prefers-reduced-motion`. Screen flash overlay (also reduced under reduced motion).
6. **Lightning**: branching bolt, pre-flash, afterglow and scorch sparks.
7. **Ambient emitters** (view-only, rate-limited): embers + smoke from burning tiles, sparks from lava, chimney smoke from houses (more in winter/night).
8. **Explosion polish**: debris chunks, heat light, capped shockwaves; projectile impacts (dust puff on arrival); meteor shadow order fix; projectile cap + swap-pop.
9. **Adaptive quality**: emission scale from FPS (1.0 → 0.5 when FPS < 40), pool size unchanged.

### Verification

- `npm test` green, new unit tests for: spatialMix, voice budget, event cue table, mood pick, scheduler step math, VFX culling, caps, quality scaling, shake decay and reduced-motion.
- Browser run (Chrome DevTools): no console errors; screenshots of explosions, lightning, night fire; frame time under the previous budget during a cataclysm.
- Independent code review of the branch, fix wave, then merge to `main` (Pages deploy) and check the deployed page loads.
