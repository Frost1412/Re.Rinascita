# Music system

The background score is composed and played live: no audio files. It follows what the player is looking at (time of day, season, sea, war, fights, plague, festivals, cataclysms), the era and race of the realm in view, and it marks big world events with short stingers.

## Modules

| File | Role | Runs in |
|---|---|---|
| `js/musicSynth.js` | Instrument samples rendered once with sample-level DSP (Karplus-Strong plucks, additive winds, saw ensembles, formant choir, FM e-piano, modal mallets / bells / timpani, synthetic drums). Generators yield every 1024 samples. | browser + Node |
| `js/musicComposer.js` | Pure, seeded planner: scenes, era palettes, race flavours, progressions, phrases, grooves, stingers, scene selection with hysteresis. No Web Audio. | browser + Node |
| `js/musicState.js` | `MusicStateTracker`: samples the world around the view about 4 times a second into the signals the selector reads. Read-only. | browser + Node |
| `js/audioMusic.js` | `MusicDirector`: sample bank (idle-time rendering), lookahead scheduler, two crossfading decks, music bus (compressor, generated hall reverb, Haas width), SFX ducking, stingers. | browser |
| `tools/music-lab.html` | Dev page: force scene / era / race / intensity, simulate game signals, fire stingers, audition instruments, watch the bank. Not linked from the game. | browser |
| `tools/renderMusic.mjs` | Offline render of scenes, stingers and a scene tour to WAV (`tools/out/music/`, gitignored). | Node |

## Flow

1. `engine.js` calls `MusicStateTracker.update(world, ai, viewBounds, opts)` every 0.25 s and `audio.updateMusic(dt, state)` every frame. Cataclysmic god powers record `cataclysmAt`; `main.js` sets `engine.isTitleActive` so the title has its own theme.
2. `World.logEvent` reaches `AudioEngine.onWorldEvent`, which forwards to `MusicDirector.onWorldEvent`. Events near the view raise decaying pulses (festival, mourning, war, cataclysm), and mapped events fire stingers (new era or age, war, peace, coronation, conquest, disaster, founding, a great ruler's funeral). Code can also call `audio.musicStinger(kind)`.
   - **Near:** an event with a tile counts when the tile is within 1.6 half-views of the camera. Many events are logged without a tile (festivals, weddings, coups, successions, peace and war between realms). They count when their text names a village or realm near the view (`state.nearNames`, from the tracker) or carries a god power's `(x,y)`. Only new ages and disasters are heard everywhere.
   - **Pulses do not add up:** an event raises its signal to at least its amount, then it decays (half-life 30 s). A festival (0.75) or a great ruler's funeral (0.7) in view starts its scene alone. Routine life, such as weddings every few seconds in a big town (0.04), successions (0.15) and a minor ruler's death (0.25), only tints the signal.
   - **Stingers are rare:** at least 45 s apart (a stronger one may cut in and fades the weaker one out) and 90 s for the same kind. A stinger plays only once its tune's instrument is rendered and the music bus is audible.
   - **One tune per moment:** fanfare SFX in a fixed key (`FANFARE_SFX` in `audio.js`: era, tech, coronation, peace, funeral, founding, war horn) and stingers go through a tune arbiter. If the stinger comes first, a fanfare within 300 ms is dropped. If the fanfare comes first in the same call stack (the sim plays it and logs the event together, before it has made a sound), it is stopped and the stinger plays, because the stinger is in the score's key and ducks it. If the fanfare is already audible (more than 40 ms old), the stinger is skipped. A bus at zero volume never takes the moment.
3. `SceneSelector` turns the signals into one of 11 scenes: `title, dawn, day, night, winter, sea, festival, tension, battle, mourning, cataclysm`. Each scene has on/off thresholds, a confirm time and a minimum hold. `battle`, `cataclysm` and `title` are urgent. A flickering signal never confirms.
4. The scheduler plans one bar at a time, 0.3 s ahead (1.6 s while the tab is hidden). A calm scene change plays one fill bar with a tempo glide and a reversed-cymbal swell, then crossfades the decks over 3 s. An urgent scene cuts in on the next beat with a 1.4 s fade and a timpani or taiko hit, and the old bar's notes that have not started yet are cancelled. Day, dawn and night are different: they share one song, and the band is re-orchestrated at a section line, at most every 45 s (`Composer.setScene`).
5. Samples render in `requestIdleCallback` slices of at most 3.5 ms. The palette of the next song is requested first. Then every instrument the era and race may pick (`arrangeCandidates`) and the stinger instruments are requested, for the palette in use and for the game's palette behind the title, again whenever either changes. Until the first pad and bass are ready (at most 1.5 s), the scheduler waits. A calm scene change keeps the old scene for up to 3 more bars until the new band's pad, bass and lead are rendered.

## Composition

- **Songs** pick a mode from the scene and race (for example, elves get lydian days, orcs phrygian or harmonic-minor battles), a key, a tempo, a meter and an arrangement from the era palette. A song runs a form such as `intro A B breakdown A2 outro` or `intro A B A2 bridge B2 outro`. Calm songs end with a breathing pause of near-silence before the next song.
- **Sections** choose a progression from the mode's bank of major and minor triads, with optional sevenths. Key changes: a B2 in an epic or dance song often lifts the key a whole tone (+2 semitones), and a bridge may move to the subdominant key (+5). Section ends are cadences on I.
- **Phrases** are 8 bars in AABA, ABAC, AABC or ABAB form. Motifs combine rhythm cells with stepwise contours. Strong beats are snapped to the chord tone nearest the previous note. The calm scenes and the title open on one shared tune (`THEME`). Consecutive phrases are never identical, and a repeat gets a variation. A countermelody moves against the melody.
- **Layers**: pad, second pad, drone, bass (root, root-fifth, walking, eighth-note pulse, gallop, pedal or arpeggiated), arpeggio, lead, counter, drums (folk, dance, march, hush, tide, pulse, battle and doom grooves with fills), timpani and fx. Intensity 0–3 adds layers, and a section's plan sets its intensity. Game state can bias it: a big fight pushes it up, and pausing caps it at 1.
- **Eras** gate instruments (`ERA_ALLOWED`): T1 has flutes, ocarina, kalimba, marimba, plucked bass, choir, taiko and frame drums; T2 adds harp and bells; T3 adds lute, dulcimer, strings, brass, tabor, cymbal, timpani and anvil; T4 adds celesta and snare; T5 adds e-piano and a kick / hat kit; T6 adds synth pad, lead and bass. Each era's palette (`ERA_PALETTES`) picks the typical band from what it allows. Races change preferred leads, drum kits, register, tempo and modes.
- Every note in the score is in the song's key. The only chromatic note is the Picardy third in the conquest stinger, which is marked `chroma`.

## Mixing

All samples are loudness-matched (their RMS is normalised to `LOUD_TARGET`) before the per-layer gains in `LAYER_MIX`. Wide layers use a Haas delay. Each layer has a reverb send into a generated 2.8 s stereo hall. The music bus has a gentle compressor (-14 dB, 2:1) and no make-up gain of its own, because the browser's compressor adds some. A passive analyser on the SFX bus ducks the score to 0.62 when the SFX are loud. Stingers play on their own bus and duck the score to 0.28 while they sound. Voices sounding together are capped at 72, and the low-priority layers are dropped first.

## Checking it

- `npm test` runs `tests/musicComposer.mjs`, which covers every scene × era × race for 64 bars, key and range checks, era gating, onset caps, phrase structure, voice leading, determinism, variety, intensity, the selector's hysteresis, stingers, sample renders (finite, peak, edges, loop seams, tuning), the state tracker (near names, bosses), event placement, and the director on a fake AudioContext: bars, a calm change with its fill bar, an urgent cut on the beat, a quick double cut, the stinger gates, a stronger stinger cutting a weaker one, and the tune arbiter in both orders. `tests/audioUpgrade.mjs` checks the arbiter on the SFX side.
- `node tools/renderMusic.mjs` writes WAVs of each scene at T1, T3 and T5, the four races at T3, T6, the stingers, and a scene tour with transitions and stingers. Options: `--out=dir --seconds=30 --scenes=day,battle --eras=2,6 --seed=7 --only=scenes|races|stingers|journey`.
- Serve the repo as for the game (`python -m http.server 8080`), open `/tools/music-lab.html` and press Start audio.

Audio code uses `Math.random` and never writes to simulation state.
