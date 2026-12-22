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

                const { type, vegetation } = this.classifyBiome(elev, moisture, temperature, preset, nx, ny);

                const tile = world.tiles[y][x];
                tile.type = type;
                tile.elevation = elev;
                tile.moisture = type === TileType.DEEP_WATER || type === TileType.SHALLOW_WATER ? 1 : moisture;
                tile.temperature = temperature;
                tile.vegetation = vegetation;
                tile.resource = (preset === 'flag_vn' && type === TileType.SAND && (x + y) % 5 === 0)
                    ? 'gold'
                    : this._pickResource(type, elev, moisture, x, y, world.seed);
                tile.resourceAmount = 4;
                tile.season = this._pickSeason(x, y, w, h, world.seed);
                tile.fireDuration = 0;
                tile.isBurning = false;
                tile.blood = 0;
                tile.cleared = false;
                tile.paved = 0;
                tile.hasStilts = false;
                tile.zoneOwner = null;
                tile.buildingId = null;
                tile.blocked = false;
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
        // Marine & freshwater resources for lakes, coastlines & fishing huts!
        if (type === TileType.SHALLOW_WATER) {
            if (r > 0.93) return 'pearl';
            if (r > 0.84) return 'fish';
            if (r > 0.78) return 'kelp';
            return null;
        }
        if (type === TileType.DEEP_WATER && elevation > 0.22) {
            if (r > 0.95) return 'pearl';
            if (r > 0.89) return 'fish';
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

            case 'dragon':
            case 'heart':
            case 'star':
            case 'flag_vn':
            case 'flag_it':
            case 'skull':
            case 'crown':
            case 'crescent':
            case 'butterfly':
            case 'turtle':
            case 'sword':
            case 'cat': {
                const mask = shapeMask(preset, nx * 2 - 1, ny * 2 - 1);
                if (mask <= 0) {
                    elevation = 0.14 + detail * 0.11;
                } else {
                    elevation = 0.36 + Math.min(1, mask) * 0.44 + (base - 0.5) * 0.16 + (detail - 0.5) * 0.08;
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
    classifyBiome(elevation, moisture, temperature, preset = 'continents', nx = 0.5, ny = 0.5) {
        if (elevation < 0.27) {
            return { type: TileType.DEEP_WATER, vegetation: 0 };
        }
        if (elevation < 0.34) {
            return { type: TileType.SHALLOW_WATER, vegetation: 0 };
        }
        // Signature flag biome artistry for Vietnam & Italy tricolor continents
        if (preset === 'flag_vn' && elevation >= 0.36) {
            const star = star5Dist(nx * 2 - 1, ny * 2 - 1, 0.34);
            if (star > 0) return { type: TileType.SAND, vegetation: 0.05 };
            return { type: TileType.ASH, vegetation: 0 };
        }
        if (preset === 'flag_it' && elevation >= 0.36) {
            if (nx < 0.38) return { type: TileType.FOREST, vegetation: 0.9 };
            if (nx < 0.62) return { type: TileType.SNOW, vegetation: 0 };
            return { type: TileType.ASH, vegetation: 0 };
        }
        if (preset === 'dragon' && elevation > 0.72) {
            const dHeart = Math.hypot((nx * 2 - 1) - 0.15, (ny * 2 - 1) + 0.08);
            if (dHeart < 0.12) return { type: TileType.LAVA, vegetation: 0 };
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

/** Smooth 5-pointed star inside factor (>0 = inside). */
function star5Dist(px, py, radius = 0.62) {
    const a = Math.atan2(py, px) + Math.PI * 0.5;
    const r = Math.hypot(px, py);
    const wave = Math.cos(a * 5);
    const rim = radius * (0.64 + 0.36 * wave);
    return (rim - r) / Math.max(0.05, rim);
}

/** Analytical ellipse inside factor (>0 = inside). */
function ell(px, py, cx, cy, rx, ry) {
    const d = Math.hypot((px - cx) / rx, (py - cy) / ry);
    return 1 - d;
}

/** Capsule segment inside factor (>0 = inside). */
function cap(px, py, ax, ay, bx, by, r) {
    const vx = bx - ax, vy = by - ay;
    const t = clamp01(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1));
    return 1 - Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) / r;
}

/** Returns >0 inside the requested iconic continent silhouette (px, py in [-1..1]). */
function shapeMask(preset, px, py) {
    switch (preset) {
        case 'heart': {
            const x = px * 1.15;
            const y = -py * 1.15 + 0.1;
            const v = Math.pow(x * x + y * y - 0.52, 3) - x * x * y * y * y * 1.8;
            return v < 0 ? Math.min(1, -v * 5) : 0;
        }
        case 'star': {
            const s = star5Dist(px, py, 0.82);
            return s > 0 ? clamp01(s * 1.5) : 0;
        }
        case 'flag_vn':
        case 'flag_it': {
            const inside = Math.abs(px) < 0.78 && Math.abs(py) < 0.52;
            if (!inside) return 0;
            const edge = Math.min(0.78 - Math.abs(px), 0.52 - Math.abs(py));
            return clamp01(edge * 3.2);
        }
        case 'crescent': {
            const outer = ell(px, py, -0.05, 0, 0.72, 0.72);
            const cut = ell(px, py, 0.24, -0.08, 0.58, 0.58);
            const m = Math.min(outer, -cut);
            return m > 0 ? clamp01(m * 2.4) : 0;
        }
        case 'crown': {
            const base = (Math.abs(px) < 0.68 && py > 0.05 && py < 0.52) ? (0.52 - Math.abs(py - 0.28) * 1.5) : 0;
            const pL = cap(px, py, -0.62, 0.25, -0.68, -0.36, 0.17);
            const pC = cap(px, py, 0, 0.25, 0, -0.58, 0.2);
            const pR = cap(px, py, 0.62, 0.25, 0.68, -0.36, 0.17);
            const m = Math.max(base, pL, pC, pR);
            return m > 0 ? clamp01(m * 1.4) : 0;
        }
        case 'skull': {
            const cranium = ell(px, py, 0, -0.16, 0.54, 0.52);
            const jaw = (Math.abs(px) < 0.34 && py > 0.12 && py < 0.62) ? 0.65 : 0;
            const eyeL = ell(px, py, -0.22, -0.1, 0.15, 0.14);
            const eyeR = ell(px, py, 0.22, -0.1, 0.15, 0.14);
            const nose = ell(px, py, 0, 0.14, 0.08, 0.1);
            let m = Math.max(cranium, jaw);
            if (eyeL > 0 || eyeR > 0 || nose > 0) return 0;
            return m > 0 ? clamp01(m * 1.35) : 0;
        }
        case 'butterfly': {
            const body = cap(px, py, 0, -0.36, 0, 0.42, 0.11);
            const ax = Math.abs(px);
            const wingTop = ell(ax, py, 0.42, -0.2, 0.44, 0.34);
            const wingBot = ell(ax, py, 0.32, 0.28, 0.32, 0.26);
            const m = Math.max(body, wingTop, wingBot);
            return m > 0 ? clamp01(m * 1.3) : 0;
        }
        case 'turtle': {
            const shell = ell(px, py, 0, 0.02, 0.5, 0.44);
            const head = ell(px, py, 0, -0.56, 0.18, 0.22);
            const tail = cap(px, py, 0, 0.42, 0, 0.68, 0.1);
            const f1 = cap(px, py, -0.36, -0.24, -0.72, -0.44, 0.14);
            const f2 = cap(px, py, 0.36, -0.24, 0.72, -0.44, 0.14);
            const f3 = cap(px, py, -0.34, 0.28, -0.64, 0.54, 0.13);
            const f4 = cap(px, py, 0.34, 0.28, 0.64, 0.54, 0.13);
            const m = Math.max(shell, head, tail, f1, f2, f3, f4);
            return m > 0 ? clamp01(m * 1.35) : 0;
        }
        case 'sword': {
            const blade = (Math.abs(px) < 0.12 && py > -0.82 && py < 0.28) ? (1 - Math.abs(px) / 0.16) : 0;
            const tip = (py <= -0.65 && py > -0.92 && Math.abs(px) < (py + 0.92) * 0.48) ? 0.75 : 0;
            const guard = cap(px, py, -0.46, 0.28, 0.46, 0.28, 0.1);
            const hilt = cap(px, py, 0, 0.28, 0, 0.68, 0.09);
            const pommel = ell(px, py, 0, 0.74, 0.13, 0.12);
            const m = Math.max(blade, tip, guard, hilt, pommel);
            return m > 0 ? clamp01(m * 1.35) : 0;
        }
        case 'cat': {
            const face = ell(px, py, 0, 0.14, 0.56, 0.46);
            const earL = cap(px, py, -0.44, -0.05, -0.46, -0.58, 0.18);
            const earR = cap(px, py, 0.44, -0.05, 0.46, -0.58, 0.18);
            const innerEarL = ell(px, py, -0.34, -0.36, 0.07, 0.1);
            const innerEarR = ell(px, py, 0.34, -0.36, 0.07, 0.1);
            const m = Math.max(face, earL, earR);
            if (innerEarL > 0 || innerEarR > 0) return 0.15;
            return m > 0 ? clamp01(m * 1.3) : 0;
        }
        case 'dragon': {
            const body = ell(px, py, 0.05, 0.06, 0.36, 0.28);
            const neck = cap(px, py, 0.24, -0.08, 0.44, -0.46, 0.16);
            const head = ell(px, py, 0.56, -0.5, 0.22, 0.14);
            const wingL = ell(px, py, -0.26, -0.36, 0.42, 0.24);
            const wingR = cap(px, py, -0.1, -0.18, -0.68, -0.62, 0.16);
            const tail1 = cap(px, py, -0.24, 0.22, -0.66, 0.52, 0.13);
            const tail2 = cap(px, py, -0.66, 0.52, -0.24, 0.72, 0.1);
            const m = Math.max(body, neck, head, wingL, wingR, tail1, tail2);
            return m > 0 ? clamp01(m * 1.35) : 0;
        }
        default:
            return 0;
    }
}
