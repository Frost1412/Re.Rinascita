# Audio overhaul

## Sound effects: procedural sample bank (2026-12-20)

Branch `hieuthunhat/av-sfx`. Replaces the oscillator-sweep SFX of `js/audio.js` (see the audit in
`docs/sfx-vfx-upgrade.md`) with sounds designed and rendered sample by sample in JavaScript, cached
as `AudioBuffer`s and played through the existing bus, spatial pan, reverb send and voice budget.
Still no audio assets: every sample is computed from code at runtime.

### Files

| File | Role |
|---|---|
| `js/audioDsp.js` | Pure DSP library, no Web Audio, runs in Node and workers. Envelopes and breakpoint curves, polyBLEP oscillators, FM, white/pink/brown noise, RBJ biquads (time-varying cutoff), one-pole, comb/allpass, Freeverb-style reverb, echo, Karplus-Strong string, modal resonator banks (bar, marimba, membrane, timpani, church and hand bells, plate, disc, wood, stone), glottal source plus formant filter bank with vowel morphing, waveshaping, granular scatter, DC blocker, fades, K-weighted loudness, normalisation, resampling, WAV encoder, FFT and spectrum metrics. Randomness only through an injected seeded RNG (`mulberry32`). |
| `js/sfxBank.js` | Recipes: 86 cues, 2 to 6 variants each (304 buffers, 296 of them warmed at start). Each cue is layered (transient + body + tail). `renderCue(id, variant, { sr, seed })` is deterministic. Exports `CUE_IDS`, `SFX_CUES` (category, variants, length, rate, loudness, mix gain, pitch spread), `CATEGORIES`, `WARM_ORDER`, `previewWet`. |
| `js/sfxWorker.js` | Module worker that renders cues off the main thread and transfers the samples. |
| `js/sfxCache.js` | `SfxCache`: warm-up (worker; without module workers, idle-time slices sized to the gaps between frames), `AudioBuffer` store, round-robin pick that never repeats the last variant, urgent requests for cues played before they are ready, stats. |
| `js/audio.js` | `AudioEngine` keeps every public method and signature. Each `play*` is now one line that maps to a cue and a route in `SFX_ROUTE` (rate-limit gap, priority, reverb send, UI flag). `_sfx()` checks readiness, spends a voice, picks a variant and starts an `AudioBufferSourceNode` with a small random playback-rate change. Music, ambience beds, `EVENT_CUES` and `onWorldEvent` are unchanged. |
| `tools/renderSfx.mjs` | `node tools/renderSfx.mjs [outDir] [--only=prefix] [--sr=N] [--no-wet]` writes every variant as WAV (default `out/sfx/`, git-ignored) plus a wet stereo preview per cue, and prints render time, length, peak, loudness and in-game level per cue. |
| `tools/sfx-lab.html` | Dev page, not linked from the game. Serve the repo root, open `/tools/sfx-lab.html`: every cue with a button per variant, an "engine" button (round-robin and pitch variation through `AudioEngine`), WAV download, waveform and level readout, and a spatial pad that plays the selected cue at a point relative to the listener (pan, distance fade, off-screen culling). |
| `tests/sfxBank.mjs` | Objective quality checks (below). Registered in `tests/runTests.mjs`. |

### Sound design, by family

- **Metal** (sword, anvil, bells, coins, cymbal crash): modal banks with inharmonic ratios, bell partial doublets that beat, a short noise scrape or chime spray on top.
- **Wood and stone** (chop, mine, build, construct, collapse, golem): modal knocks plus filtered noise; collapses and explosions throw granular debris with a falling density curve.
- **Strings and air** (bow, whooshes): Karplus-Strong twang and band-passed noise swept by a filter contour; the bow cue also carries the arrow thud, because callers place it at the target.
- **Booms** (cannon, explosions in three sizes picked by `scale`, lightning, quake, nova): pitched thump with a downward sweep, pink-noise blast, a mid-band crunch so laptop speakers still hear it, rumble tail; lightning adds a crack and several thunder rolls.
- **Water and fire** (rain, splash, acid, fire, crackle): Minnaert bubbles, drip scatter, hiss, crackle grains.
- **Voices** (all creatures, crowd, refused): a glottal source through formant filters with vowel glides, vibrato and breath; larger creatures use lower pitch, formant shift and growl modulation. Birds and crickets are FM chirps and pulse trains.
- **Civilisation** (fanfares, war horn and drums, peace, festival, wedding, funeral, tech, era, season): brass from detuned saws with a brightness envelope, lip scoop and delayed vibrato; timpani and drums from membrane modes; flute and choir voices; church and hand bells.

### Levels and variation

`CATEGORIES` in `js/sfxBank.js` sets, per category, the buffer's loudness target (`loud`, K-weighted
loudest 100 ms, peak at most -1 dBFS), the playback gain the engine applies (`mix`), and the pitch
spread. `loud + mix` is what the player hears. It was matched to the old oscillator cues measured
through the same voice chain (headless Chrome, offline render), so the SFX bus sits where the music and
ambience mix expects it: about 0 to +2 dB per category, with impacts the loudest and ambience the
quietest. Buffers stay hot so WAV previews and the lab are easy to hear.

Variation comes from three places: rendered variants (different random layers, pitch, timing and
vowels), a round-robin pick that never plays the same variant twice in a row, and a random
playback rate of ±1 to 6 % (none for UI and fanfares).

### Warm-up, cost and memory (measured)

- Buffers are mono, rendered at 32 kHz (24 kHz for low-content cues such as booms, drones and big
  creatures); the context resamples. 33.1 MB of Float32 samples for all 304 buffers; the 296
  warmed at start take 31.4 MB (waves and wind, which no game code calls, render on first use).
- Node, whole bank: 2.0 to 4.5 s of single-thread CPU depending on machine load; the slowest cue
  (`era`, a 3.3 s fanfare) takes about 140 ms per variant.
- Headless Chrome: after `unlock()`, the worker renders everything in about 3.4 to 3.7 s. Main-thread
  cost: `sfx.start` under 1 ms, then one `createBuffer` + copy per buffer, at most 0.3 to 1.8 ms each
  and 10 to 14 ms in total. Heartbeat gaps and long tasks during warm-up matched a build without the
  bank.
- A cue asked for before it is ready is skipped once and requested urgently. Without module workers
  the cache renders in idle time; cues too big for the gaps between frames wait for a fully idle
  period or render on first use (one main-thread hitch of up to about 150 ms for the longest
  fanfares, on that path only).

### Tests (`tests/sfxBank.mjs`)

DSP units (seeded RNG, filter responses, polyBLEP aliasing, Karplus-Strong pitch, modal t60, formant
vowels, envelopes, normalisation, click detector). Bank: every `play*` method plays a cue and every
warm cue is reachable; every variant is finite, peaks at or below -1 dBFS, starts and ends at
silence, has no DC and no large sample steps; no clicks in tonal and voiced cues; loudness within
each category band; spectral checks (booms below 200 Hz with some mid content, bells and fanfares
tonal, UI clear of bass, creatures in the voice band, crickets and birds high); variants differ;
renders are deterministic per seed; render time and memory budget. Cache: round-robin without
repeats, worker requests, fallback to idle rendering. Engine: category mix gain, pitch spread, UI
never pitch-shifted, culling, mute, rate limits.

### Adding a cue

1. Add `cue('name', 'category', variants, maxSeconds, (R) => { ... })` in `js/sfxBank.js`, built from
   the instruments there (`R.rng` is the seeded RNG, `R.v` the variant index).
2. Add a route in `SFX_ROUTE` (`js/audio.js`) and a `play*` method that calls `this._sfx('name')`.
3. Listen in the lab or render it with `tools/renderSfx.mjs --only=name`; `npm test` checks the rest.

Audio code never touches simulation state and uses `Math.random` only at playback; rendering uses
its own seeded RNG, so simulation determinism and saves are unaffected.
