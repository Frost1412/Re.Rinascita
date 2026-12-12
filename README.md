# WorldBox Mini — Pixel-Art God Simulator

A lightweight, zero-dependency, client-side **HTML5 2D Canvas** God Simulator inspired by WorldBox. Built in vanilla ES6+ JavaScript, HTML5, and CSS — ready to run statically on **GitHub Pages**.

## Features
- **Procedural World Generation:** Pure-JS layered octave value noise (`fbm2D`) with 4 presets: **Continents**, **Archipelago**, **Pangaea**, and **Desert World**.
- **Cellular Automata & Physics:** Vegetation spread, wind-biased fire propagation (turning burned tiles into **Ash / Wasteland**), **Lava vs Water** cooling into stone/mountains, snow melting, and coastal moisture diffusion.
- **Races, Villages & AI:**
  - Civilized races: **Humans**, **Elves**, **Dwarves**, **Orcs**
  - Animals & Monsters: **Sheep**, **Wolves**, **Demons** (fire-immune), **Zombies** (infection spread)
  - Villages auto-found with Town Halls, claim `zoneOwner` borders, gather resources (`wood`, `stone`, `food`), build **Houses**, **Farms**, **Mines**, and **Watchtowers**, and engage in **Peace / War** diplomacy.
- **God Powers & VFX:** **Divine Rain**, **Lightning Strike**, **Meteor** (with ember trail & crater), **Earthquake**, **TNT / Bomb**, **Acid Rain**, **Plague / Infection**, **Divine Heal**, **Eraser**, and all entity spawners — paired with an object-pooled particle engine and screenshake.
- **Retro Pixel-Art UI:** Categorized bottom toolbar tabs, `1×1` / `3×3` / `5×5` / `7×7` round brushes, **Entity / Village / Tile Inspector**, world stats (`Year`, `Pop` total + per-race, `Villages`, `Fires`), and **Save / Load (`localStorage`) + Export / Import (`.json`)**.

## Controls
| Action | Input |
| :--- | :--- |
| Apply active tool / paint | Left-click or drag |
| Pan camera | Right-click drag, Middle-click drag, `Space` + Left-click drag, or `WASD` / Arrow keys |
| Zoom camera | Mouse wheel or two-finger pinch |
| Pause / Resume | `P` |
| Simulation speed (`1x` / `2x` / `5x`) | `1` / `2` / `3` |
| Toggle coordinate grid | `G` |
| Fit camera to world | `R` |
| Switch to Inspect tool | `I` |

## Performance Optimizations
- **Offscreen Terrain Buffer + Dirty-Tile Sync:** Only changed tiles (and adjacent shoreline borders) re-bake to the cached pixel-art buffer.
- **Frustum Culling & Batched Shadow Pass:** Off-screen buildings and entities are skipped; visible entity shadows draw in one batched `fillStyle` pass.
- **Spatial Hash Grid (`8×8` tile buckets):** Near-O(1) radius lookups for combat targets, predators, infection spread, and inspection.
- **Staggered AI Buckets:** Full FSM updates run on 20% of entities per tick (`5× dt`), slashing CPU overhead by ~80% while keeping movement smooth.
- **Object Pooling:** `ParticleSystem` pre-allocates and recycles 600 particle slots in-place with swap-and-pop removal for bolts/shockwaves/meteors.

### Running the Benchmark
Open your browser DevTools console and run:
```js
window.worldBoxMini.runBenchmark(200, 100);
```

## Local Development
Because the project uses native ES modules (`<script type="module">`), serve it over HTTP rather than opening `index.html` via `file://`:
```bash
python -m http.server 8080
```
Then visit `http://localhost:8080`.

## Deploying to GitHub Pages
1. Push this repository to GitHub with `main` as the default branch.
2. Go to **Settings → Pages → Build and deployment**.
3. Set **Source** to **GitHub Actions**.
4. The included [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) automatically deploys the static site on every push to `main`.
