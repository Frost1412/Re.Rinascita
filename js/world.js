/**
 * World & Tile data structures integrating TerrainGenerator and SimulationRules.
 * Holds the 2D Tile grid, optimized active sets (burningTiles, lavaTiles),
 * dirty-tile tracking for incremental rendering, and brush sculpting tools.
 */

import { CONFIG, TileType } from './config.js';
import { TerrainGenerator } from './terrainGenerator.js?v=26.0';
import { SimulationRules } from './simulationRules.js';
import { WORLD_AGES } from './race.js';
import { nightFactorAt, isMorningSide } from './dayClock.js';
import { simRandom, activateSimRng, createSimRng, windAngleForSeed } from './simContext.js';

export const SEASON_ORDER = Object.freeze(['spring', 'summer', 'autumn', 'winter']);
export const TICKS_PER_YEAR = 120;         // 6s at 1x, 1.2s at 5x
export const TICKS_PER_SEASON = 1200;      // 10 years (60s at 1x, 12s at 5x)
export const TICKS_PER_AGE = 3600;         // 30 years (180s at 1x, 36s at 5x)
export const SEASON_ROTATION_SECONDS = 60; // Legacy export kept for compatibility

/**
 * Represents a single cell in the world grid.
 */
export class Tile {
    /**
     * @param {number} x - Grid column index
     * @param {number} y - Grid row index
     * @param {object} [props] - Optional initial properties
     */
    constructor(x, y, props = {}) {
        this.x = x;
        this.y = y;
        this.type = props.type ?? TileType.DEEP_WATER;
        this.elevation = props.elevation ?? 0; // Normalized [0..1]
        this.temperature = props.temperature ?? 0.5; // Normalized [0..1]
        this.moisture = props.moisture ?? 0.5; // Normalized [0..1]
        this.fireDuration = props.fireDuration ?? 0; // Remaining ticks on fire
        this.isBurning = props.isBurning ?? this.fireDuration > 0;
        this.vegetation = props.vegetation ?? 0; // Normalized [0..1]
        this.resource = props.resource ?? null; // 'iron' | 'gold' | 'crystal' | 'berry' | 'herb' | 'wheat' | 'fish' | 'pearl' | 'kelp' | null
        this.resourceAmount = props.resourceAmount ?? 4; // Finite harvests before node depletes
        this.season = props.season ?? 'summer'; // 'spring' | 'summer' | 'autumn' | 'winter'
        this.blood = props.blood ?? 0; // Battlefield stain intensity [0..3]
        this.cleared = Boolean(props.cleared); // Site cleared of wild foliage for fortified construction
        this.paved = props.paved ?? 0; // [0..3] 0=natural, 1=dirt/gravel, 2=race brick, 3=marble/energy road
        this.hasStilts = Boolean(props.hasStilts); // Coastal wooden/stone water pilings allowing building/walking on shallow water
        this.zoneOwner = props.zoneOwner ?? null; // Village ID or null
        this.buildingId = null; // Id of the building whose footprint covers this tile (derived, not saved)
        this.blocked = false; // Footprint tile other than the door: impassable (derived, not saved)
    }

    /** Resets all terrain, resource, combat, and urban state to a clean deep-water tile. */
    reset() {
        this.type = TileType.DEEP_WATER;
        this.elevation = 0.18;
        this.temperature = 0.5;
        this.moisture = 1;
        this.fireDuration = 0;
        this.isBurning = false;
        this.vegetation = 0;
        this.resource = null;
        this.resourceAmount = 0;
        this.blood = 0;
        this.cleared = false;
        this.paved = 0;
        this.hasStilts = false;
        this.zoneOwner = null;
        this.buildingId = null;
        this.blocked = false;
    }

    /** Returns true if this tile can be ignited by fire. */
    isFlammable() {
        return (
            this.type === TileType.FOREST ||
            this.type === TileType.GRASS ||
            (this.type !== TileType.ASH && this.type !== TileType.LAVA && this.vegetation > 0.25)
        );
    }

    /** Returns true if this tile is water. */
    isWater() {
        return this.type === TileType.DEEP_WATER || this.type === TileType.SHALLOW_WATER;
    }

    /** Returns true if this tile is solid land (including lava/ash). */
    isLand() {
        return !this.isWater();
    }
}

/**
 * Holds the 2D grid of Tile objects and delegates generation & physics rules.
 */
export class World {
    /**
     * @param {number} [width=CONFIG.WORLD_WIDTH]
     * @param {number} [height=CONFIG.WORLD_HEIGHT]
     * @param {number} [tileSize=CONFIG.TILE_SIZE]
     */
    constructor(width = CONFIG.WORLD_WIDTH, height = CONFIG.WORLD_HEIGHT, tileSize = CONFIG.TILE_SIZE) {
        this.width = width;
        this.height = height;
        this.tileSize = tileSize;
        this.seed = Math.floor(Math.random() * 999999) + 1;
        this.preset = 'continents';

        /** @type {Tile[][]} 2D array indexed as tiles[y][x] */
        this.tiles = [];

        /** @type {Set<Tile>} Tiles modified since last render sync */
        this.dirtyTiles = new Set();
        this.needsFullRedraw = true;

        /** @type {Set<Tile>} Active sets for O(active) simulation ticks */
        this.burningTiles = new Set();
        this.lavaTiles = new Set();

        /** Normalized wind direction vector influencing fire spread (re-derived from the seed in generate()) */
        this.wind = { x: 1, y: 0 };

        /** Seeded simulation RNG stream (see simContext.js); reseeded from the world seed in generate(). */
        this.rng = createSimRng(this.seed);

        /** WorldBox-style World Laws toggleable at runtime */
        this.laws = {
            diplomacy: true,
            hunger: true,
            aging: true,
            fireSpread: true,
            expansion: true,
            plagueSpread: true,
            bloodEffects: true,
            fastEvolution: false,
        };

        /** WorldBox-style rotating Historical Ages */
        this.ageIndex = 0;
        this.ageTimer = 0;

        /** Real-time 7-minute regional season rotation offset (0..3) */
        this.seasonPhase = 0;
        this.seasonTimer = 0;

        /** 2-Channel Chronicle: major history (wars, conquest, rulers, tech, bosses) + routine activity */
        this.events = [];
        this.majorEvents = [];
        this.activityEvents = [];

        this.tickCount = 0;

        this.generator = new TerrainGenerator();
        this.simulation = new SimulationRules();

        this._allocateGrid();
        this.generate(this.preset, this.seed);
    }

    get pixelWidth() {
        return this.width * this.tileSize;
    }

    get pixelHeight() {
        return this.height * this.tileSize;
    }

    /** Allocates the 2D array of Tile instances. */
    _allocateGrid() {
        this.tiles = new Array(this.height);
        for (let y = 0; y < this.height; y++) {
            const row = new Array(this.width);
            for (let x = 0; x < this.width; x++) {
                row[x] = new Tile(x, y);
            }
            this.tiles[y] = row;
        }
    }

    /** Bounds check for grid coordinates. */
    inBounds(x, y) {
        return x >= 0 && y >= 0 && x < this.width && y < this.height;
    }

    /** Safely retrieves a Tile at (x, y) or null if out of bounds. */
    getTile(x, y) {
        if (!this.inBounds(x, y)) return null;
        return this.tiles[y][x];
    }

    /** Marks a single tile dirty so the renderer updates its cached pixels. */
    markDirty(tile) {
        if (tile) {
            this.dirtyTiles.add(tile);
        }
    }

    /** Clears dirty tracking after the renderer has synced updates. */
    clearDirty() {
        this.dirtyTiles.clear();
        this.needsFullRedraw = false;
    }

    /** Ignites a tile and registers it in burningTiles. */
    igniteTile(tile, duration = 50) {
        if (!tile || tile.isWater() || tile.type === TileType.LAVA) return;
        tile.isBurning = true;
        tile.fireDuration = Math.max(tile.fireDuration, duration);
        tile.temperature = 1;
        this.burningTiles.add(tile);
        this.markDirty(tile);
    }

    /** Extinguishes fire on a tile and removes it from burningTiles. */
    extinguishTile(tile) {
        if (!tile) return;
        if (tile.isBurning || tile.fireDuration > 0) {
            tile.isBurning = false;
            tile.fireDuration = 0;
            this.burningTiles.delete(tile);
            this.markDirty(tile);
        }
    }

    /**
     * Generates a fresh procedural world using TerrainGenerator.
     * @param {string} [preset=this.preset]
     * @param {number} [seed]
     */
    generate(preset = this.preset, seed = Math.floor(Math.random() * 999999) + 1) {
        this.majorEvents = [];
        this.activityEvents = [];
        this.events = this.majorEvents;
        this.tickCount = 0;
        this.ageIndex = 0;
        this.ageTimer = 0;
        this.seasonPhase = 0;
        this.seasonTimer = 0;
        this.generator.generate(this, preset, seed);
        this.resetSimRng();
    }

    /** Clears all tiles, active sets, clocks, and chronicles back to an empty ocean world. */
    clearAll() {
        this.burningTiles.clear();
        this.lavaTiles.clear();
        this.dirtyTiles.clear();
        this.majorEvents = [];
        this.activityEvents = [];
        this.events = this.majorEvents;
        this.tickCount = 0;
        this.ageIndex = 0;
        this.ageTimer = 0;
        this.seasonPhase = 0;
        this.seasonTimer = 0;
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                this.tiles[y][x].reset();
            }
        }
        this.resetSimRng();
        this.needsFullRedraw = true;
    }

    /** Reseeds the simulation RNG and initial wind from this.seed (new world / old saves without RNG state). */
    resetSimRng() {
        this.rng = createSimRng(this.seed);
        const windAngle = windAngleForSeed(this.seed);
        this.wind = { x: Math.cos(windAngle), y: Math.sin(windAngle) };
    }

    /**
     * Applies a single brush tool action to a tile.
     * @param {number} x
     * @param {number} y
     * @param {string} toolId
     * @returns {boolean} True if tile state changed
     */
    applyToolToTile(x, y, toolId) {
        activateSimRng(this.rng);
        const tile = this.getTile(x, y);
        if (!tile) return false;

        switch (toolId) {
            case 'raise': {
                this.extinguishTile(tile);
                this.lavaTiles.delete(tile);
                tile.elevation = Math.min(1, tile.elevation + 0.09);
                const cls = this.generator.classifyBiome(tile.elevation, tile.moisture, tile.temperature, this.preset);
                tile.type = cls.type;
                tile.vegetation = cls.vegetation;
                if (tile.type === TileType.SNOW) tile.temperature = Math.min(tile.temperature, 0.15);
                break;
            }

            case 'lower': {
                this.extinguishTile(tile);
                this.lavaTiles.delete(tile);
                tile.elevation = Math.max(0, tile.elevation - 0.09);
                const cls = this.generator.classifyBiome(tile.elevation, tile.moisture, tile.temperature, this.preset);
                tile.type = cls.type;
                tile.vegetation = cls.vegetation;
                if (tile.isWater()) tile.moisture = 1;
                break;
            }

            case TileType.DEEP_WATER:
                this._setWater(tile, TileType.DEEP_WATER, 0.18);
                break;

            case TileType.SHALLOW_WATER:
                this._setWater(tile, TileType.SHALLOW_WATER, 0.31);
                break;

            case TileType.SAND:
                this.lavaTiles.delete(tile);
                this.extinguishTile(tile);
                tile.type = TileType.SAND;
                tile.elevation = 0.38;
                tile.moisture = Math.min(tile.moisture, 0.35);
                tile.vegetation = 0;
                break;

            case TileType.GRASS:
                this.lavaTiles.delete(tile);
                this.extinguishTile(tile);
                tile.type = TileType.GRASS;
                tile.elevation = Math.max(0.45, Math.min(0.62, tile.elevation));
                tile.moisture = Math.max(tile.moisture, 0.50);
                tile.vegetation = 0.45;
                break;

            case TileType.FOREST:
                this.lavaTiles.delete(tile);
                this.extinguishTile(tile);
                tile.type = TileType.FOREST;
                tile.elevation = Math.max(0.48, Math.min(0.64, tile.elevation));
                tile.moisture = Math.max(tile.moisture, 0.65);
                tile.vegetation = 0.92;
                break;

            case TileType.MOUNTAIN:
                this.lavaTiles.delete(tile);
                this.extinguishTile(tile);
                tile.type = TileType.MOUNTAIN;
                tile.elevation = 0.75;
                tile.vegetation = 0;
                break;

            case TileType.ASH:
                this.lavaTiles.delete(tile);
                this.extinguishTile(tile);
                tile.type = TileType.ASH;
                tile.vegetation = 0;
                tile.moisture = 0.1;
                break;

            case TileType.SNOW:
                this.lavaTiles.delete(tile);
                this.extinguishTile(tile);
                tile.type = TileType.SNOW;
                tile.elevation = Math.max(tile.elevation, 0.86);
                tile.temperature = 0.08;
                tile.vegetation = 0;
                break;

            case TileType.LAVA:
                this.extinguishTile(tile);
                if (tile.isWater()) {
                    // Instant reaction: Lava dropped onto water creates stone / Mountain
                    tile.type = TileType.MOUNTAIN;
                    tile.elevation = 0.72;
                    tile.temperature = 0.75;
                    tile.moisture = 0.2;
                } else {
                    tile.type = TileType.LAVA;
                    tile.temperature = 1;
                    tile.moisture = 0;
                    tile.vegetation = 0;
                    this.lavaTiles.add(tile);
                }
                break;

            case 'fire':
                if (tile.isWater() || tile.type === TileType.LAVA) return false;
                if (tile.type === TileType.SNOW) {
                    tile.type = TileType.SHALLOW_WATER;
                    tile.elevation = 0.31;
                    tile.moisture = 1;
                    tile.temperature = 0.4;
                } else {
                    this.igniteTile(tile, 45 + Math.floor(simRandom() * 35));
                }
                break;

            case 'rain':
                tile.moisture = Math.min(1, tile.moisture + 0.35);
                tile.temperature = Math.max(0.18, tile.temperature - 0.1);
                this.extinguishTile(tile);
                if (tile.type === TileType.LAVA) {
                    // Rain cools lava into Mountain / stone
                    tile.type = TileType.MOUNTAIN;
                    tile.elevation = Math.max(tile.elevation, 0.72);
                    this.lavaTiles.delete(tile);
                } else if (tile.type === TileType.ASH && tile.moisture > 0.55) {
                    tile.type = TileType.GRASS;
                    tile.vegetation = 0.2;
                } else if (tile.type === TileType.GRASS && tile.moisture > 0.78 && simRandom() < 0.14) {
                    tile.type = TileType.FOREST;
                    tile.vegetation = 0.85;
                }
                break;

            default:
                return false;
        }

        // Always sanitize mismatched resources, paving & blood when biome flips between land/water
        this.sanitizeTileForBiome(tile);
        this.markDirty(tile);
        return true;
    }

    /** Clears land-only resources/paving on water tiles and aquatic resources on land tiles. */
    sanitizeTileForBiome(tile) {
        if (!tile) return;
        const LAND_RES = ['gold', 'iron', 'crystal', 'berry', 'herb', 'wheat'];
        const WATER_RES = ['fish', 'pearl', 'kelp'];
        if (tile.isWater()) {
            if (tile.resource && LAND_RES.includes(tile.resource)) {
                tile.resource = null;
                tile.resourceAmount = 0;
            }
            tile.paved = 0;
            tile.cleared = false;
            tile.blood = 0;
            if (tile.type === TileType.DEEP_WATER) tile.hasStilts = false;
        } else {
            if (tile.resource && WATER_RES.includes(tile.resource)) {
                tile.resource = null;
                tile.resourceAmount = 0;
            }
            tile.hasStilts = false;
        }
    }

    _setWater(tile, waterType, elevation) {
        this.extinguishTile(tile);
        if (tile.type === TileType.LAVA) {
            // Water hitting Lava cools it into Mountain / stone
            tile.type = TileType.MOUNTAIN;
            tile.elevation = 0.72;
            tile.temperature = 0.65;
            this.lavaTiles.delete(tile);
            return;
        }
        tile.type = waterType;
        tile.elevation = elevation;
        tile.moisture = 1;
        tile.vegetation = 0;
    }

    /**
     * Applies a round brush with diameter in {1, 3, 5, 7} centered at (cx, cy).
     * @param {number} cx
     * @param {number} cy
     * @param {number} diameter - 1 (1x1), 3 (3x3), 5 (5x5), or 7 (7x7)
     * @param {string} toolId
     */
    applyBrush(cx, cy, diameter, toolId) {
        if (toolId === 'inspect') return 0;
        let changed = 0;
        const r = Math.floor(diameter / 2); // 0, 1, 2, 3
        const rSq = r === 0 ? 0 : (r + 0.35) * (r + 0.35);

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy <= rSq) {
                    if (this.applyToolToTile(cx + dx, cy + dy, toolId)) {
                        changed++;
                    }
                }
            }
        }
        return changed;
    }

    /** Current world age definition object. */
    get currentAge() {
        return WORLD_AGES[this.ageIndex % WORLD_AGES.length];
    }

    /** Returns the tile's live rotated season based on its starting quadrant + global seasonPhase. */
    getEffectiveSeason(tile) {
        if (!tile) return 'summer';
        const baseIdx = SEASON_ORDER.indexOf(tile.season);
        const safeBase = baseIdx >= 0 ? baseIdx : 1;
        return SEASON_ORDER[(safeBase + this.seasonPhase) % 4];
    }

    /** Advances the simulation-tick seasonal rotation clock (legacy helper kept compatible). */
    advanceSeasonClock() {
        return false;
    }

    /**
     * Harvests 1 unit from a tile's finite resource node or forest.
     * When depleted: FOREST -> GRASS (needs replanting), resource node -> null.
     * Elves pass `preserveForest = true` to avoid clear-cutting living roots.
     */
    consumeResource(tile, preserveForest = false) {
        if (!tile) return;
        if (preserveForest && tile.type === TileType.FOREST && tile.resourceAmount <= 1) {
            return;
        }
        tile.resourceAmount = Math.max(0, (tile.resourceAmount ?? 4) - 1);
        if (tile.resourceAmount <= 0) {
            if (tile.resource) {
                tile.resource = null;
                tile.resourceAmount = 0;
                this.markDirty(tile);
            } else if (tile.type === TileType.FOREST) {
                tile.type = TileType.GRASS;
                tile.vegetation = 0.25;
                tile.resourceAmount = 3;
                this.markDirty(tile);
            }
        }
    }

    /**
     * Logs a chronicle event into 2 channels:
     * - Major (80 entries): wars, peace, conquest, rebellion, coups, succession, tech, ages, bosses
     * - Activity (40 entries, deduped per year): replant, grove singing, trade, festivals
     */
    logEvent(icon, textKey, payload = '', x = null, y = null) {
        const year = Math.floor(this.tickCount / 120) + 1;
        const routineKeys = new Set(['event.replant', 'event.groveSinging', 'event.trade', 'event.festival', 'event.breeding', 'event.oreVein', 'event.ranchHarvest', 'event.huntSuccess', 'event.aidShipment', 'event.alliedBuild', 'event.raidLaunch', 'event.raidHome']);
        const entry = { year, icon, textKey, payload, x: typeof x === 'number' ? Math.round(x) : null, y: typeof y === 'number' ? Math.round(y) : null };
        if (routineKeys.has(textKey)) {
            const top = this.activityEvents[0];
            if (top && top.textKey === textKey && top.year === year && top.payload === payload) return;
            this.activityEvents.unshift(entry);
            if (this.activityEvents.length > 40) this.activityEvents.pop();
        } else {
            this.majorEvents.unshift(entry);
            if (this.majorEvents.length > 80) this.majorEvents.pop();
            this.events = this.majorEvents;
        }
        // Presentation hook (audio cues); never feeds back into the simulation.
        if (this.onEvent) {
            try {
                this.onEvent(entry);
            } catch {
                // a cue must never break a simulation tick
            }
        }
    }

    /** Smooth day/night rhythm (0 = noon, 1 = midnight) synced to simulation ticks. */
    getNightFactor() {
        return nightFactorAt(this.tickCount);
    }

    /** True from midnight to noon: the light is coming, not going. */
    isMorningSide() {
        return isMorningSide(this.tickCount);
    }

    /**
     * Advances the world simulation by one fixed tick.
     * Year, Season, and World Age all share this single simulation clock.
     */
    step() {
        activateSimRng(this.rng);
        this.tickCount++;
        this.seasonTimer++;
        if (this.seasonTimer >= TICKS_PER_SEASON) {
            this.seasonTimer = 0;
            this.seasonPhase = (this.seasonPhase + 1) % 4;
            this.needsFullRedraw = true;
            this.logEvent('season', 'event.seasonCycle', `#${this.seasonPhase + 1}`);
        }
        this.ageTimer++;
        if (this.ageTimer >= TICKS_PER_AGE) {
            this.ageTimer = 0;
            this.ageIndex = (this.ageIndex + 1) % WORLD_AGES.length;
            this.logEvent(this.currentAge.icon, 'event.age', this.currentAge.id);
        }
        this.simulation.step(this);
    }
}
