/**
 * Procedural terrain generator using pure-JS layered Octave Value Noise (fBm).
 * Supports four distinct world presets:
 * - continents
 * - archipelago
 * - pangaea
 * - desert (Desert World)
 */

import { TileType } from './config.js';
import { fbm2D } from './noise.js';

export class TerrainGenerator {
    /**
     * Generates terrain into an existing World grid.
     * @param {import('./world.js').World} world
     * @param {string} [preset='continents']
     * @param {number} [seed]
     */
    generate(world, preset = 'continents', seed = Math.floor(Math.random() * 999999) + 1) {
        const w = world.width;
        const h = world.height;
        const cx = w * 0.5;
        const cy = h * 0.5;
        const maxDist = Math.hypot(cx, cy);

        world.seed = seed >>> 0;
        world.preset = preset;
        world.burningTiles.clear();
        world.lavaTiles.clear();
        world.tickCount = 0;

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const nx = x / w;
                const ny = y / h;
                const distNorm = Math.hypot(x - cx, y - cy) / maxDist;

                // Sample base layered octave noise
                const elev = this._sampleElevation(nx, ny, distNorm, preset, world.seed);
                const moistureBase = fbm2D(nx * 4.5, ny * 4.5, world.seed + 3031, 4, 0.55, 2.0);
                const latitude = 1 - Math.abs(ny - 0.5) * 2; // Warmer near equator
                const tempNoise = fbm2D(nx * 3.8, ny * 3.8, world.seed + 6067, 3, 0.5, 2.0);

                let moisture = moistureBase;
                let temperature = latitude * 0.55 + tempNoise * 0.45 - Math.max(0, elev - 0.62) * 1.15;

                if (preset === 'desert') {
                    moisture = moistureBase * 0.52;
                    temperature = Math.min(1, temperature + 0.28);
                } else if (preset === 'archipelago') {
                    moisture = Math.min(1, moistureBase + 0.16);
                    temperature = Math.min(1, temperature + 0.08);
                }

                moisture = clamp01(moisture);
                temperature = clamp01(temperature);

                const { type, vegetation } = this.classifyBiome(elev, moisture, temperature, preset);

                const tile = world.tiles[y][x];
                tile.type = type;
                tile.elevation = elev;
                tile.moisture = type === TileType.DEEP_WATER || type === TileType.SHALLOW_WATER ? 1 : moisture;
                tile.temperature = temperature;
                tile.vegetation = vegetation;
                tile.resource = this._pickResource(type, elev, moisture, x, y, world.seed);
                tile.season = this._pickSeason(x, y, w, h, world.seed);
                tile.fireDuration = 0;
                tile.isBurning = false;
                tile.zoneOwner = null;
            }
        }

        world.dirtyTiles.clear();
        world.needsFullRedraw = true;
    }

    /**
     * Assigns 4 eternal fantasy seasons organically across the continent's quadrants:
     * - Top-Left: Summer (warm sunlit meadows)
     * - Top-Right: Autumn (crimson & golden amber maples)
     * - Bottom-Left: Spring (cherry blossoms & vibrant flowers)
     * - Bottom-Right: Winter (frosty snow-dusted groves)
     */
    _pickSeason(x, y, w, h, seed) {
        const nx = x / w;
        const ny = y / h;
        // Organic sinusoidal border warp so seasonal transitions look hand-drawn, never boxy
        const warpX = fbm2D(nx * 3.5, ny * 3.5, seed + 4099, 3, 0.5, 2.0) * 0.24 - 0.12;
        const warpY = fbm2D(nx * 3.5, ny * 3.5, seed + 5113, 3, 0.5, 2.0) * 0.24 - 0.12;
        const isEast = nx + warpX >= 0.5;
        const isSouth = ny + warpY >= 0.5;

        if (!isSouth && !isEast) return 'summer'; // Top-Left
        if (!isSouth && isEast) return 'autumn';  // Top-Right
        if (isSouth && !isEast) return 'spring';  // Bottom-Left
        return 'winter';                          // Bottom-Right
    }

    /** Deterministically places diverse gatherable natural resource nodes by biome. */
    _pickResource(type, elevation, moisture, x, y, seed) {
        const r = Math.abs(Math.sin(x * 127.1 + y * 311.7 + seed * 0.013) * 43758.5453) % 1;
        if (type === TileType.MOUNTAIN) {
            if (r > 0.94) return 'crystal';
            if (r > 0.87) return 'gold';
            if (r > 0.77) return 'iron';
            return null;
        }
        if (type === TileType.SNOW) {
            if (r > 0.93) return 'crystal';
            if (r > 0.88) return 'iron';
            return null;
        }
        if (type === TileType.FOREST) {
            if (r > 0.91) return 'herb';
            if (r > 0.82) return 'berry';
            return null;
        }
        if (type === TileType.GRASS) {
            if (r > 0.94 && moisture > 0.45) return 'wheat';
            if (r > 0.91) return 'berry';
            return null;
        }
        return null;
    }

    /**
     * Shapes layered fBm elevation based on the chosen world preset.
     */
    _sampleElevation(nx, ny, distNorm, preset, seed) {
        const base = fbm2D(nx * 4.6, ny * 4.6, seed, 5, 0.52, 2.05);
        const detail = fbm2D(nx * 13.5, ny * 13.5, seed + 777, 3, 0.45, 2.1);
        const ridge = 1 - Math.abs(fbm2D(nx * 6.0, ny * 6.0, seed + 1999, 4, 0.5, 2.0) * 2 - 1);

        let elevation = base * 0.78 + detail * 0.22;

        switch (preset) {
            case 'archipelago': {
                const islands = fbm2D(nx * 7.8, ny * 7.8, seed + 441, 4, 0.52, 2.15);
                const edgeFade = Math.max(0, 1 - Math.pow(distNorm * 1.15, 2.6));
                elevation = (islands * 0.72 + detail * 0.28) * (0.25 + edgeFade * 0.85) - 0.06;
                break;
            }

            case 'pangaea': {
                const mask = Math.max(0, 1 - Math.pow(distNorm * 1.28, 2.45));
                const blended = base * 0.65 + ridge * 0.2 + detail * 0.15;
                elevation = blended * (0.22 + mask * 1.05);
                break;
            }

            case 'desert': {
                const oasisNoise = fbm2D(nx * 8.2, ny * 8.2, seed + 8821, 3, 0.5, 2.0);
                const edgeFade = Math.max(0, 1 - Math.pow(distNorm * 1.12, 3.2));
                elevation = (base * 0.68 + ridge * 0.14 + detail * 0.18) * (0.38 + edgeFade * 0.82);
                // Carve occasional shallow desert oases inland
                if (oasisNoise < 0.24 && distNorm < 0.58) {
                    elevation = Math.min(elevation, 0.31);
                }
                break;
            }

            case 'continents':
            default: {
                const continental = fbm2D(nx * 2.9, ny * 2.9, seed + 123, 4, 0.5, 2.0);
                const edgeFade = Math.max(0, 1 - Math.pow(distNorm * 1.08, 3.1));
                elevation = (continental * 0.58 + base * 0.24 + ridge * 0.08 + detail * 0.10) * (0.2 + edgeFade * 1.02);
                break;
            }
        }

        return clamp01(elevation);
    }

    /**
     * Classifies a tile into its biome based on elevation, moisture, temperature, and preset.
     */
    classifyBiome(elevation, moisture, temperature, preset = 'continents') {
        if (elevation < 0.27) {
            return { type: TileType.DEEP_WATER, vegetation: 0 };
        }
        if (elevation < 0.34) {
            return { type: TileType.SHALLOW_WATER, vegetation: 0 };
        }
        if (elevation < 0.40) {
            return {
                type: TileType.SAND,
                vegetation: moisture > 0.72 && preset !== 'desert' ? 0.08 : 0,
            };
        }

        // Desert preset replaces most plains with golden sand unless near an oasis/high moisture
        if (preset === 'desert') {
            if (elevation < 0.66) {
                if (moisture > 0.44) {
                    return { type: TileType.GRASS, vegetation: 0.35 + moisture * 0.3 };
                }
                if (moisture > 0.39) {
                    return { type: TileType.FOREST, vegetation: 0.68 };
                }
                return { type: TileType.SAND, vegetation: 0.02 };
            }
            if (elevation < 0.84) {
                return { type: TileType.MOUNTAIN, vegetation: 0 };
            }
            return { type: TileType.SNOW, vegetation: 0 };
        }

        if (elevation < 0.68) {
            if (moisture > 0.51 && temperature > 0.26) {
                return { type: TileType.FOREST, vegetation: clamp01(0.65 + moisture * 0.35) };
            }
            return { type: TileType.GRASS, vegetation: clamp01(0.2 + moisture * 0.45) };
        }
        if (elevation < 0.81) {
            return { type: TileType.MOUNTAIN, vegetation: 0 };
        }
        return { type: TileType.SNOW, vegetation: 0 };
    }
}

function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}
