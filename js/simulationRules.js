/**
 * Cellular Automata & Natural Simulation Rules for WorldBox Mini.
 * Optimized to update active sets (burningTiles, lavaTiles) and bounded
 * stochastic spatial samples each tick so large grids stay smooth at 60fps.
 *
 * Rules:
 * 1. Vegetation Spread: Grass spreads to fertile moist sand/ash; mature grass grows Forest.
 * 2. Fire Propagation: isBurning spreads to adjacent flammable tiles with wind bias; turns into Ash.
 * 3. Lava vs Water: Lava touching water cools into Mountain/stone; lava melts Ice/Snow into water.
 * 4. Water Flow / Moisture: Moisture propagates outward from water bodies and slowly dries away from water.
 */

import { TileType } from './config.js';

const ORTHO_DIRS = Object.freeze([
    { dx: 1, dy: 0 },
    { dx: -1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 0, dy: -1 },
]);

export class SimulationRules {
    /**
     * Advances natural physics & ecosystem rules by one simulation tick.
     * @param {import('./world.js').World} world
     */
    step(world) {
        this._updateWind(world);
        this._updateFirePropagation(world);
        this._updateLavaReactions(world);
        this._updateMoistureAndVegetation(world);
    }

    /** Slowly drifts the global wind vector for natural fire propagation. */
    _updateWind(world) {
        if (world.tickCount % 160 === 0) {
            const angle = (Math.random() * Math.PI * 2);
            world.wind.x = Math.cos(angle);
            world.wind.y = Math.sin(angle);
        }
    }

    /**
     * Fire propagation (using active burningTiles set for O(active) cost).
     * Spreads to adjacent flammable tiles biased by wind and turns burned tiles into Ash / Wasteland.
     */
    _updateFirePropagation(world) {
        if (world.burningTiles.size === 0) return;

        const snapshot = Array.from(world.burningTiles);
        const wx = world.wind.x;
        const wy = world.wind.y;
        const fireMult = world.currentAge?.fireMult ?? 1.0;

        for (let i = 0; i < snapshot.length; i++) {
            const tile = snapshot[i];
            if (!tile.isBurning) {
                world.burningTiles.delete(tile);
                continue;
            }

            tile.fireDuration--;
            tile.temperature = Math.min(1, tile.temperature + 0.02);
            tile.moisture = Math.max(0, tile.moisture - 0.015);

            // Attempt to spread to orthogonal flammable neighbors biased by wind (respects World Law)
            if (world.laws.fireSpread && tile.fireDuration > 8 && Math.random() < 0.08 * fireMult) {
                const dir = ORTHO_DIRS[Math.floor(Math.random() * 4)];
                const neighbor = world.getTile(tile.x + dir.dx, tile.y + dir.dy);

                if (neighbor && !neighbor.isBurning) {
                    // Water extinguishes edge flame slightly
                    if (neighbor.isWater()) {
                        tile.fireDuration = Math.max(0, tile.fireDuration - 6);
                        continue;
                    }
                    // Snow melts near intense fire
                    if (neighbor.type === TileType.SNOW && Math.random() < 0.14) {
                        neighbor.type = TileType.MOUNTAIN;
                        neighbor.temperature = 0.45;
                        world.markDirty(neighbor);
                        continue;
                    }

                    if (neighbor.isFlammable()) {
                        // Dot product with wind boosts downwind spread
                        const windDot = dir.dx * wx + dir.dy * wy;
                        const windFactor = 1 + Math.max(-0.45, windDot * 0.85);
                        const baseChance = neighbor.type === TileType.FOREST ? 0.62 : 0.34;
                        const moistureResist = 1.2 - neighbor.moisture * 0.65;

                        if (Math.random() < baseChance * windFactor * moistureResist) {
                            world.igniteTile(neighbor, 42 + Math.floor(Math.random() * 34));
                        }
                    }
                }
            }

            // Burnout => convert to Ash / Wasteland
            if (tile.fireDuration <= 0) {
                tile.fireDuration = 0;
                tile.isBurning = false;
                world.burningTiles.delete(tile);

                tile.type = TileType.ASH;
                tile.vegetation = 0;
                tile.moisture = Math.max(0, tile.moisture - 0.25);
                tile.temperature = Math.max(0.55, tile.temperature - 0.2);
                world.markDirty(tile);
            }
        }
    }

    /**
     * Lava physics (using active lavaTiles set).
     * - Lava touching Water cools into Mountain / stone.
     * - Lava touching Ice/Snow melts it into Shallow Water (which then cools lava).
     * - Lava ignites adjacent flammable tiles and scorches nearby sand/ash.
     */
    _updateLavaReactions(world) {
        if (world.lavaTiles.size === 0) return;

        const snapshot = Array.from(world.lavaTiles);
        for (let i = 0; i < snapshot.length; i++) {
            const tile = snapshot[i];
            if (tile.type !== TileType.LAVA) {
                world.lavaTiles.delete(tile);
                continue;
            }

            let touchedWater = false;

            for (let d = 0; d < 4; d++) {
                const neighbor = world.getTile(tile.x + ORTHO_DIRS[d].dx, tile.y + ORTHO_DIRS[d].dy);
                if (!neighbor) continue;

                // Lava vs Water => Stone / Mountain reaction
                if (neighbor.isWater()) {
                    touchedWater = true;
                    if (Math.random() < 0.16) {
                        neighbor.type = TileType.MOUNTAIN;
                        neighbor.elevation = Math.max(neighbor.elevation, 0.72);
                        neighbor.temperature = 0.7;
                        neighbor.moisture = 0.25;
                        world.markDirty(neighbor);
                    }
                    continue;
                }

                // Lava melts Ice / Snow into Shallow Water
                if (neighbor.type === TileType.SNOW && Math.random() < 0.18) {
                    neighbor.type = TileType.SHALLOW_WATER;
                    neighbor.elevation = 0.31;
                    neighbor.moisture = 1.0;
                    neighbor.temperature = 0.4;
                    world.markDirty(neighbor);
                    touchedWater = true;
                    continue;
                }

                // Heat radiates to ignite nearby forest/grass
                if (neighbor.isFlammable() && !neighbor.isBurning && Math.random() < 0.035) {
                    world.igniteTile(neighbor, 50 + Math.floor(Math.random() * 25));
                }
            }

            // Cooling reaction turns the lava tile itself into Mountain/stone when quenched by water
            if (touchedWater && Math.random() < 0.28) {
                tile.type = TileType.MOUNTAIN;
                tile.elevation = Math.max(tile.elevation, 0.73);
                tile.temperature = 0.65;
                world.lavaTiles.delete(tile);
                world.markDirty(tile);
            }
        }
    }

    /**
     * Bounded stochastic spatial updates for:
     * - Basic water flow / moisture propagation near water bodies
     * - Erosion/reclamation of Ash near moisture
     * - Vegetation spread (Grass -> Sand/Ash, Forest -> mature Grass)
     */
    _updateMoistureAndVegetation(world) {
        const samples = 64; // Tuned for silky 60fps even at 5x speed

        for (let i = 0; i < samples; i++) {
            const x = Math.floor(Math.random() * world.width);
            const y = Math.floor(Math.random() * world.height);
            const tile = world.tiles[y][x];

            if (tile.isWater()) {
                // Propagate moisture outward to adjacent land tiles
                const dir = ORTHO_DIRS[Math.floor(Math.random() * 4)];
                const neighbor = world.getTile(x + dir.dx, y + dir.dy);
                if (neighbor && !neighbor.isWater() && neighbor.type !== TileType.LAVA) {
                    neighbor.moisture = Math.min(1, neighbor.moisture + 0.08);
                    // Water cools lava directly on contact
                    if (neighbor.type === TileType.LAVA) {
                        neighbor.type = TileType.MOUNTAIN;
                        world.lavaTiles.delete(neighbor);
                        world.markDirty(neighbor);
                    } else if (neighbor.isBurning && Math.random() < 0.25) {
                        world.extinguishTile(neighbor);
                    }
                }
                continue;
            }

            if (tile.type === TileType.LAVA || tile.isBurning) continue;

            // Gather neighbor moisture & vegetation signals
            let maxNeighborMoisture = 0;
            let hasAdjacentGrass = false;
            let hasAdjacentForest = false;
            let hasAdjacentWater = false;

            for (let d = 0; d < 4; d++) {
                const n = world.getTile(x + ORTHO_DIRS[d].dx, y + ORTHO_DIRS[d].dy);
                if (!n) continue;
                if (n.moisture > maxNeighborMoisture) maxNeighborMoisture = n.moisture;
                if (n.isWater()) hasAdjacentWater = true;
                if (n.type === TileType.GRASS) hasAdjacentGrass = true;
                if (n.type === TileType.FOREST) {
                    hasAdjacentForest = true;
                    hasAdjacentGrass = true;
                }
            }

            // Diffuse moisture smoothly from wetter neighbors, or dry slightly in hot arid spots
            const targetMoisture = hasAdjacentWater ? 0.92 : maxNeighborMoisture * 0.88;
            if (tile.moisture < targetMoisture) {
                tile.moisture = Math.min(1, tile.moisture + 0.03);
            } else if (tile.temperature > 0.65) {
                tile.moisture = Math.max(0, tile.moisture - 0.008);
            }

            // Ash / Wasteland slowly recovers near moisture & grass
            if (tile.type === TileType.ASH) {
                if ((tile.moisture > 0.45 && hasAdjacentGrass) || tile.moisture > 0.72) {
                    if (Math.random() < 0.22) {
                        tile.type = TileType.GRASS;
                        tile.vegetation = 0.18;
                        world.markDirty(tile);
                    }
                }
                continue;
            }

            // Grass spreads onto fertile moist Sand adjacent to Grass/Forest
            if (tile.type === TileType.SAND && tile.moisture > 0.56 && hasAdjacentGrass && tile.temperature > 0.22) {
                if (Math.random() < 0.16) {
                    tile.type = TileType.GRASS;
                    tile.vegetation = 0.22;
                    world.markDirty(tile);
                }
                continue;
            }

            // Grass matures and grows into Forest (NEVER regrow inside cleared urban cores, paved roads or claimed city plots!)
            if (tile.type === TileType.GRASS) {
                if (tile.moisture > 0.48 && tile.temperature > 0.24) {
                    tile.vegetation = Math.min(1, tile.vegetation + 0.035);
                    if (!tile.cleared && !tile.paved && tile.zoneOwner === null && tile.vegetation > 0.88 && (hasAdjacentForest || Math.random() < 0.12)) {
                        tile.type = TileType.FOREST;
                        tile.vegetation = 0.92;
                        world.markDirty(tile);
                    }
                } else if (tile.moisture < 0.22 && tile.temperature > 0.72) {
                    // Severe drought thins grass
                    tile.vegetation = Math.max(0, tile.vegetation - 0.03);
                    if (tile.vegetation <= 0.02 && Math.random() < 0.1) {
                        tile.type = TileType.SAND;
                        world.markDirty(tile);
                    }
                }
            }
        }
    }
}
