/**
 * Signature Storybook Pixel-Art Renderer for RE.Rinascita.
 * Inspired by WorldBox's crisp sunlit pixel readability, elevated with our own
 * warm illustrated palette, 2.5D cliff strata, organic groves, coastal palms,
 * coral/starfish beaches, wildflowers, mushrooms, gliding birds & night fireflies.
 */

import { PALETTE, TileType, ZONE_COLORS } from './config.js';
import { SeededRandom } from './noise.js';
import { BuildingType, getFootprint } from './building.js';
import { RaceId, HABITAT, raceBodyRadius } from './race.js';
import { EntityState } from './entity.js';
import { rlBadgeFor } from './rlBrain.js';
import { worldAtlas, drawAtlasSprite } from './art/spriteAtlas.js';
import { NatureSpriteCache, NATURE_ID, seasonIndex } from './art/sprites/nature.js';
import { BuildingSprites } from './render/buildingSprites.js';
import { RoadLayer, roadTileCanvas, roadStyle } from './render/roads.js';

/** Terrain cache chunk size in tiles (16 tiles = 256 px canvases). */
const TERRAIN_CHUNK_TILES = 16;
import { WorldPass, footprintSortY } from './render/worldPass.js';
import { PeopleRenderer } from './render/characterSprites.js';
import { CreatureSprites, vesselHalfLength } from './render/creatureSprites.js';

/** Below this effective zoom, creature / vessel sprites (32px art at 0.5) use the half-size LOD. */
const CREATURE_LOD_ZOOM = 1;

const WILDFLOWER_COLORS = ['#ffe066', '#fff8e1', '#ff99ac', '#a8dadc', '#f4a261'];

export class Renderer {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {import('./world.js').World} world
     * @param {import('./camera.js').Camera} camera
     */
    constructor(canvas, world, camera) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d', { alpha: false });
        this.world = world;
        this.camera = camera;

        this.showGrid = false;
        this.showZones = true;
        this.dpr = 1;

        // Soft drifting cloud shadows
        this.clouds = [
            { x: 140, y: 180, w: 230, h: 96, speed: 12 },
            { x: 740, y: 460, w: 280, h: 118, speed: 9 },
            { x: 1320, y: 260, w: 200, h: 84, speed: 14 },
            { x: 460, y: 1180, w: 300, h: 126, speed: 8 },
            { x: 1160, y: 1380, w: 240, h: 98, speed: 11 },
        ];

        // Tiny ambient gliding seagulls / birds
        this.birds = Array.from({ length: 14 }, (_, i) => ({
            x: (i * 173) % world.pixelWidth,
            y: (i * 251) % world.pixelHeight,
            vx: 14 + (i % 5) * 4,
            vy: ((i % 3) - 1) * 4,
            phase: i * 1.1,
        }));

        // Ambient fireflies / butterflies / seasonal petals & snowflakes
        this.motes = Array.from({ length: 84 }, (_, i) => ({
            x: SeededRandom.hash2D(i, 3, 19) * world.pixelWidth,
            y: SeededRandom.hash2D(i, 9, 41) * world.pixelHeight,
            phase: i * 0.7,
            kind: i % 5 === 0 ? 'butterfly' : 'mote',
        }));

        // Offscreen cached terrain, re-baked incrementally on dirty tiles. Split into chunks so a
        // changed tile only invalidates its own small canvas: with one map-sized buffer, every
        // frame that touched a tile made the browser re-copy/re-upload the whole 1920² bitmap.
        this._initTerrainChunks();

        // Sprite pipeline + y-sorted world pass (trees, buildings, vessels, entities)
        this.atlas = worldAtlas;
        this.natureSprites = new NatureSpriteCache(this.atlas);
        this.pass = new WorldPass();
        this._buildingTiles = new Set();
        this._entRecs = [];
        this._entCount = 0;
        this.people = new PeopleRenderer(); // civilised people: procedural layered sprites
        this.buildingSprites = new BuildingSprites(this.atlas); // procedural per-race building sprites
        this.roads = new RoadLayer(world); // village roads as paved tiles, cached per village
        this.KIND_VESSEL = this.pass.register('vessel', (ctx, s) => this._drawVessel(ctx, s));
        this.KIND_ENTITY = this.pass.register('entity', (ctx, rec) => this._drawEntityBody(ctx, rec));
        this.creatures = new CreatureSprites(this.atlas);
    }

    getNightFactor(elapsedTime) {
        const cycle = (elapsedTime * 0.055) % (Math.PI * 2);
        const raw = (Math.sin(cycle - Math.PI * 0.5) + 1) * 0.5;
        return Math.max(0, Math.min(1, (raw - 0.58) / 0.42));
    }

    resize(cssWidth, cssHeight) {
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = Math.max(1, Math.floor(cssWidth * this.dpr));
        this.canvas.height = Math.max(1, Math.floor(cssHeight * this.dpr));
        this.canvas.style.width = `${cssWidth}px`;
        this.canvas.style.height = `${cssHeight}px`;
        this.ctx.imageSmoothingEnabled = false;
        this.camera.setViewport(cssWidth, cssHeight);
    }

    _initTerrainChunks() {
        const w = this.world;
        const ts = w.tileSize;
        const C = TERRAIN_CHUNK_TILES;
        this.chunkCols = Math.ceil(w.width / C);
        this.chunkRows = Math.ceil(w.height / C);
        this.terrainChunks = [];
        for (let cy = 0; cy < this.chunkRows; cy++) {
            for (let cx = 0; cx < this.chunkCols; cx++) {
                const tx0 = cx * C, ty0 = cy * C;
                const canvas = document.createElement('canvas');
                canvas.width = Math.min(C, w.width - tx0) * ts;
                canvas.height = Math.min(C, w.height - ty0) * ts;
                const ctx = canvas.getContext('2d', { alpha: false });
                if (ctx) {
                    ctx.imageSmoothingEnabled = false;
                    // World-pixel coordinates: tile painters draw at absolute positions.
                    ctx.setTransform(1, 0, 0, 1, -tx0 * ts, -ty0 * ts);
                }
                this.terrainChunks.push({ canvas, ctx, px: tx0 * ts, py: ty0 * ts });
            }
        }
    }

    _chunkAt(tx, ty) {
        const C = TERRAIN_CHUNK_TILES;
        return this.terrainChunks[Math.floor(ty / C) * this.chunkCols + Math.floor(tx / C)];
    }

    /** Draws the visible terrain chunks (world-space transform already applied). */
    _drawTerrainChunks(ctx) {
        const b = this.camera.getVisibleBounds();
        const span = TERRAIN_CHUNK_TILES * this.world.tileSize;
        const c0 = Math.max(0, Math.floor(b.left / span)), c1 = Math.min(this.chunkCols - 1, Math.floor(b.right / span));
        const r0 = Math.max(0, Math.floor(b.top / span)), r1 = Math.min(this.chunkRows - 1, Math.floor(b.bottom / span));
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const ch = this.terrainChunks[r * this.chunkCols + c];
                ctx.drawImage(ch.canvas, ch.px, ch.py);
            }
        }
    }

    _syncTerrainBuffer() {
        const w = this.world;

        if (w.needsFullRedraw) {
            for (let y = 0; y < w.height; y++) {
                for (let x = 0; x < w.width; x++) {
                    this._drawBaseTile(w.tiles[y][x]);
                }
            }
            w.clearDirty();
            this.roads.clear();
            return;
        }

        if (w.dirtyTiles.size > 0) {
            for (const tile of w.dirtyTiles) {
                this._drawBaseTile(tile);
                this.roads.markTile(tile.x, tile.y);
                const n = w.getTile(tile.x, tile.y - 1);
                const s = w.getTile(tile.x, tile.y + 1);
                const l = w.getTile(tile.x - 1, tile.y);
                const r = w.getTile(tile.x + 1, tile.y);
                if (n && !w.dirtyTiles.has(n)) this._drawBaseTile(n);
                if (s && !w.dirtyTiles.has(s)) this._drawBaseTile(s);
                if (l && !w.dirtyTiles.has(l)) this._drawBaseTile(l);
                if (r && !w.dirtyTiles.has(r)) this._drawBaseTile(r);
            }
            w.clearDirty();
        }
    }

    /**
     * Richly shaded, sunlit storybook pixel-art terrain base with:
     * - Smooth multi-band depth gradients
     * - Layered coastal surf & wet-sand rims
     * - Warm meadow sweeps, mossy clearings & wildflower patches
     * - Stratified mountain cliffs with vertical rock faces & ore veins
     */
    _drawBaseTile(tile) {
        const ctx = this._chunkAt(tile.x, tile.y)?.ctx;
        if (!ctx) return;
        const ts = this.world.tileSize;
        const px = tile.x * ts;
        const py = tile.y * ts;
        const h1 = SeededRandom.hash2D(tile.x, tile.y, 17);
        const h2 = SeededRandom.hash2D(tile.x, tile.y, 91);
        const h3 = SeededRandom.hash2D(tile.x, tile.y, 211);
        const h4 = SeededRandom.hash2D(tile.x, tile.y, 389);

        const up = this.world.getTile(tile.x, tile.y - 1);
        const down = this.world.getTile(tile.x, tile.y + 1);
        const left = this.world.getTile(tile.x - 1, tile.y);
        const right = this.world.getTile(tile.x + 1, tile.y);

        // Low-frequency smooth patch noise for sweeping natural variation
        const patch = Math.sin(tile.x * 0.24 + tile.y * 0.19) * Math.cos(tile.y * 0.28 - tile.x * 0.11);

        switch (tile.type) {
            case TileType.DEEP_WATER: {
                // Crisp stepped Renaissance lapis-blue ocean bathymetry (WorldBox-inspired clarity)
                ctx.fillStyle = tile.elevation < 0.15 ? '#0f3057' : tile.elevation < 0.22 ? '#164478' : '#1f5a99';
                ctx.fillRect(px, py, ts, ts);
                // Subtle sunlit underwater caustics near shallow drop-off
                if (tile.elevation > 0.23 && h1 > 0.58) {
                    ctx.fillStyle = 'rgba(92, 188, 232, 0.26)';
                    ctx.fillRect(px + 2, py + Math.floor(h2 * 10), 8, 2);
                } else if (h1 > 0.87) {
                    ctx.fillStyle = 'rgba(165, 224, 250, 0.20)';
                    ctx.fillRect(px + 2, py + 7, 7, 2);
                }
                break;
            }

            case TileType.SHALLOW_WATER: {
                // Vivid sunlit turquoise coastal shelf
                ctx.fillStyle = tile.elevation < 0.295 ? '#2694c9' : '#3cb9ec';
                ctx.fillRect(px, py, ts, ts);
                // Subtle underwater kelp / coral shadow blotches
                if (h2 > 0.82 && tile.elevation < 0.31) {
                    ctx.fillStyle = 'rgba(16, 102, 128, 0.32)';
                    ctx.fillRect(px + 3, py + 5, 5, 5);
                    ctx.fillRect(px + 6, py + 3, 4, 4);
                } else if (h3 > 0.86) {
                    // Sparkling sunlit shallow glint
                    ctx.fillStyle = 'rgba(210, 246, 255, 0.32)';
                    ctx.fillRect(px + 4, py + 6, 5, 2);
                }
                // Crisp dual-layer coastal surf foam
                const foamOuter = '#b8ecff';
                const foamInner = '#f4fcff';
                if (up && up.isLand()) {
                    ctx.fillStyle = foamOuter;
                    ctx.fillRect(px, py, ts, 3);
                    ctx.fillStyle = foamInner;
                    ctx.fillRect(px, py, ts, 2);
                }
                if (down && down.isLand()) {
                    ctx.fillStyle = foamOuter;
                    ctx.fillRect(px, py + ts - 3, ts, 3);
                    ctx.fillStyle = foamInner;
                    ctx.fillRect(px, py + ts - 1, ts, 1);
                }
                if (left && left.isLand()) {
                    ctx.fillStyle = foamOuter;
                    ctx.fillRect(px, py, 3, ts);
                    ctx.fillStyle = foamInner;
                    ctx.fillRect(px, py, 2, ts);
                }
                if (right && right.isLand()) {
                    ctx.fillStyle = foamOuter;
                    ctx.fillRect(px + ts - 3, py, 3, ts);
                    ctx.fillStyle = foamInner;
                    ctx.fillRect(px + ts - 1, py, 1, ts);
                }
                break;
            }

            case TileType.SAND: {
                // Warm sunlit beach with gentle golden sweeps
                ctx.fillStyle = patch > 0.25 ? '#f2d985' : h1 > 0.55 ? '#eccb6e' : '#e3be5c';
                ctx.fillRect(px, py, ts, ts);
                // Wet sand edge touching water
                ctx.fillStyle = '#c49642';
                if (up && up.isWater()) ctx.fillRect(px, py, ts, 2);
                if (down && down.isWater()) ctx.fillRect(px, py + ts - 3, ts, 3);
                if (left && left.isWater()) ctx.fillRect(px, py, 2, ts);
                if (right && right.isWater()) ctx.fillRect(px + ts - 2, py, 2, ts);
                // Starfish, coral shell, or dune pebble accents
                if (h4 > 0.96) {
                    ctx.fillStyle = '#ff6b6b'; // tiny pink starfish
                    ctx.fillRect(px + 6, py + 7, 3, 2);
                    ctx.fillRect(px + 7, py + 6, 1, 4);
                } else if (h3 > 0.91) {
                    ctx.fillStyle = '#fff5db'; // pale seashell
                    ctx.fillRect(px + 5, py + 9, 3, 2);
                } else if (h2 > 0.85) {
                    ctx.fillStyle = '#b98d3c';
                    ctx.fillRect(px + Math.floor(h1 * 11), py + Math.floor(h2 * 11), 2, 2);
                }
                break;
            }

            case TileType.GRASS: {
                // Regional rotating Season meadow palettes
                const sn = this.world.getEffectiveSeason(tile);
                if (sn === 'autumn') {
                    ctx.fillStyle = patch > 0.25 ? '#9eb04d' : patch > -0.25 ? '#8aa145' : '#768c3e';
                } else if (sn === 'winter') {
                    ctx.fillStyle = patch > 0.3 ? '#d8e6ef' : patch > -0.15 ? '#c4d9e6' : '#adc6d6';
                } else if (sn === 'spring') {
                    ctx.fillStyle = patch > 0.3 ? '#6ed488' : patch > -0.15 ? '#58c27b' : '#48ad6f';
                } else {
                    // Summer (Top-Left start): radiant golden-emerald sunlit grass
                    ctx.fillStyle = patch > 0.3 ? '#68c46a' : patch > -0.15 ? '#54b365' : '#449e60';
                }
                ctx.fillRect(px, py, ts, ts);

                // Subtle sunlit highlight edge where grass faces water/sand on top/left
                ctx.fillStyle = '#7ad482';
                if (up && (up.type === TileType.SAND || up.isWater())) ctx.fillRect(px, py, ts, 2);
                if (left && (left.type === TileType.SAND || left.isWater())) ctx.fillRect(px, py, 1, ts);

                // Ground shadow lip overhanging sand/water below/right
                ctx.fillStyle = '#286644';
                if (down && (down.type === TileType.SAND || down.isWater())) ctx.fillRect(px, py + ts - 3, ts, 3);
                if (right && (right.type === TileType.SAND || right.isWater())) ctx.fillRect(px + ts - 2, py, 2, ts);

                // Rich meadow details: multi-layer wildflowers, clover, fallen leaves, snowdrifts & stones
                if (h4 > 0.85) {
                    const fc = WILDFLOWER_COLORS[Math.floor(h1 * WILDFLOWER_COLORS.length)];
                    const fx = px + 3 + Math.floor(h2 * 8);
                    const fy = py + 3 + Math.floor(h3 * 8);
                    if (sn === 'winter') {
                        // Crisp wind-swept snowdrift mound
                        ctx.fillStyle = '#9bb8cb';
                        ctx.fillRect(fx - 1, fy + 2, 5, 2);
                        ctx.fillStyle = '#f5fafe';
                        ctx.fillRect(fx - 1, fy, 4, 2);
                    } else if (sn === 'autumn') {
                        // Scattered amber & crimson fallen leaves
                        ctx.fillStyle = h1 > 0.5 ? '#d96b27' : '#e9b44c';
                        ctx.fillRect(fx, fy, 2, 1);
                        ctx.fillRect(fx + 3, fy + 2, 2, 1);
                        ctx.fillStyle = '#a42423';
                        ctx.fillRect(fx - 1, fy + 3, 2, 1);
                    } else {
                        // 3-layer flower cluster: leaf shadow + stem + petals + bright center
                        ctx.fillStyle = '#25613a';
                        ctx.fillRect(fx - 1, fy + 2, 4, 2);
                        ctx.fillStyle = fc;
                        ctx.fillRect(fx, fy, 3, 2);
                        ctx.fillRect(fx + 1, fy - 1, 1, 3);
                        ctx.fillStyle = '#fff9db';
                        ctx.fillRect(fx + 1, fy, 1, 1);
                        if (h1 > 0.52) {
                            ctx.fillStyle = WILDFLOWER_COLORS[(Math.floor(h3 * 5) + 1) % WILDFLOWER_COLORS.length];
                            ctx.fillRect(fx + 4, fy + 2, 2, 2);
                        }
                    }
                } else if (h3 > 0.78 && tile.vegetation > 0.28) {
                    // Lush swaying grass blades & clover tufts
                    ctx.fillStyle = sn === 'winter' ? '#b9d1e0' : sn === 'autumn' ? '#b89f4b' : '#7cd98e';
                    const gx = px + 3 + Math.floor(h1 * 8);
                    const gy = py + 5 + Math.floor(h2 * 6);
                    ctx.fillRect(gx, gy, 1, 4);
                    ctx.fillRect(gx + 2, gy + 1, 1, 3);
                    ctx.fillRect(gx + 4, gy - 1, 1, 4);
                    if (sn !== 'winter' && h2 > 0.55) {
                        ctx.fillStyle = sn === 'autumn' ? '#8f7531' : '#358c55';
                        ctx.fillRect(gx + 1, gy + 3, 3, 1);
                    }
                } else if (h2 > 0.935) {
                    // Small sunlit mossy meadow stone
                    ctx.fillStyle = '#3f474f';
                    ctx.fillRect(px + 5, py + 8, 5, 3);
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px + 6, py + 7, 3, 2);
                    ctx.fillStyle = sn === 'winter' ? '#f0f7fc' : '#52b788';
                    ctx.fillRect(px + 5, py + 7, 2, 1);
                }
                break;
            }

            case TileType.FOREST: {
                // Regional rotating Season mossy woodland floor
                const sn = this.world.getEffectiveSeason(tile);
                if (sn === 'autumn') {
                    ctx.fillStyle = patch > 0.15 ? '#6e5c32' : '#5c4a28';
                } else if (sn === 'winter') {
                    ctx.fillStyle = patch > 0.15 ? '#7c99aa' : '#688596';
                } else if (sn === 'spring') {
                    ctx.fillStyle = patch > 0.15 ? '#3b8c60' : '#317a53';
                } else {
                    ctx.fillStyle = patch > 0.15 ? '#2f7a52' : '#266846';
                }
                ctx.fillRect(px, py, ts, ts);
                if (h1 > 0.65) {
                    ctx.fillStyle = '#3d8f61';
                    ctx.fillRect(px + 2, py + 3, 8, 6);
                }
                // Tiny forest floor ferns & red-capped toadstools
                if (h4 > 0.92) {
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 6, py + 10, 2, 2);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 5, py + 8, 4, 2);
                } else if (h3 > 0.86) {
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(px + 4, py + 9, 4, 2);
                    ctx.fillRect(px + 5, py + 7, 2, 2);
                }
                ctx.fillStyle = '#1b4a33';
                if (down && (down.type === TileType.SAND || down.isWater())) ctx.fillRect(px, py + ts - 3, ts, 3);
                break;
            }

            case TileType.MOUNTAIN: {
                // Slate-blue rocky mountain plateau with crisp vertical strata cliffs
                ctx.fillStyle = tile.elevation > 0.76 ? '#86909c' : tile.elevation > 0.72 ? '#737d88' : '#636c77';
                ctx.fillRect(px, py, ts, ts);

                // Sunlit NW plateau rim
                ctx.fillStyle = '#b4bdc7';
                if (up && up.elevation < 0.68) ctx.fillRect(px, py, ts, 3);
                if (left && left.elevation < 0.68) ctx.fillRect(px, py, 2, ts);

                // Dramatic stratified cliff face on southern/eastern drop-offs
                if (down && down.elevation < 0.68) {
                    ctx.fillStyle = '#474f58';
                    ctx.fillRect(px, py + ts - 6, ts, 6);
                    ctx.fillStyle = '#31373d';
                    ctx.fillRect(px, py + ts - 2, ts, 2);
                    // Vertical cliff highlight grooves
                    ctx.fillStyle = '#5c6570';
                    ctx.fillRect(px + 3, py + ts - 6, 2, 4);
                    ctx.fillRect(px + 10, py + ts - 6, 2, 4);
                }
                if (right && right.elevation < 0.68) {
                    ctx.fillStyle = '#3c434a';
                    ctx.fillRect(px + ts - 3, py, 3, ts);
                }

                // Natural ridge lines, gold/iron/crystal ore veins & boulders
                if (h4 > 0.93) {
                    ctx.fillStyle = '#ffd166'; // Gold vein glint
                    ctx.fillRect(px + 5, py + 6, 3, 2);
                    ctx.fillRect(px + 7, py + 8, 2, 2);
                } else if (h3 > 0.94) {
                    ctx.fillStyle = '#72efdd'; // Crystal vein glint
                    ctx.fillRect(px + 6, py + 5, 2, 4);
                    ctx.fillRect(px + 8, py + 7, 2, 2);
                } else if (h1 > 0.78) {
                    ctx.fillStyle = '#505861';
                    ctx.fillRect(px + 3, py + 6, 7, 2);
                    ctx.fillStyle = '#9aa3ad';
                    ctx.fillRect(px + 3, py + 5, 6, 1);
                }
                break;
            }

            case TileType.SNOW: {
                // Crisp glacial snow & ice with soft blue drift shadows
                ctx.fillStyle = patch > 0.2 ? '#f4f8fc' : '#e6eff7';
                ctx.fillRect(px, py, ts, ts);
                ctx.fillStyle = '#b4cfe3';
                if (down && down.elevation < 0.81) ctx.fillRect(px, py + ts - 4, ts, 4);
                if (right && right.elevation < 0.81) ctx.fillRect(px + ts - 2, py, 2, ts);
                if (h3 > 0.86) {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(px + 3, py + 3, 6, 3);
                } else if (h2 > 0.91) {
                    ctx.fillStyle = '#90c2e7'; // icy glint
                    ctx.fillRect(px + 8, py + 8, 3, 2);
                }
                break;
            }

            case TileType.LAVA: {
                ctx.fillStyle = '#541205';
                ctx.fillRect(px, py, ts, ts);
                ctx.fillStyle = '#c93806';
                ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
                ctx.fillStyle = '#ff7b00';
                ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
                if (h1 > 0.45) {
                    ctx.fillStyle = '#ffe066';
                    ctx.fillRect(px + 4, py + 5, 6, 4);
                }
                break;
            }

            case TileType.ASH: {
                ctx.fillStyle = patch > 0.2 ? '#4d4647' : '#3d3738';
                ctx.fillRect(px, py, ts, ts);
                // Charred rock crack
                if (h2 > 0.78) {
                    ctx.fillStyle = '#241f20';
                    ctx.fillRect(px + 3, py + 6, 7, 2);
                    ctx.fillRect(px + 7, py + 8, 2, 4);
                }
                // Tiny smoldering ember
                if (h4 > 0.88) {
                    ctx.fillStyle = '#f45b20';
                    ctx.fillRect(px + Math.floor(h1 * 10) + 2, py + 6, 2, 2);
                }
                break;
            }
        }

        // Soft noise-dithered edge blending between neighboring seasonal realms (eliminates hard square seams!)
        if (tile.type === TileType.GRASS || tile.type === TileType.FOREST) {
            const mySn = this.world.getEffectiveSeason(tile);
            const snColor = (s) =>
                s === 'autumn' ? '#8aa145' :
                s === 'winter' ? '#c4d9e6' :
                s === 'spring' ? '#58c27b' : '#54b365';
            const blendEdge = (nbr, side) => {
                if (!nbr || (nbr.type !== TileType.GRASS && nbr.type !== TileType.FOREST)) return;
                const nSn = this.world.getEffectiveSeason(nbr);
                if (nSn === mySn) return;
                ctx.fillStyle = snColor(nSn);
                for (let k = 0; k < ts; k += 4) {
                    const jit = SeededRandom.hash2D(tile.x + k, tile.y + k, 419) > 0.45 ? 2 : 0;
                    if (side === 'u') ctx.fillRect(px + k, py, 2, 2 + jit);
                    else if (side === 'd') ctx.fillRect(px + k, py + ts - 2 - jit, 2, 2 + jit);
                    else if (side === 'l') ctx.fillRect(px, py + k, 2 + jit, 2);
                    else if (side === 'r') ctx.fillRect(px + ts - 2 - jit, py + k, 2 + jit, 2);
                }
            };
            blendEdge(up, 'u');
            blendEdge(down, 'd');
            blendEdge(left, 'l');
            blendEdge(right, 'r');
        }

        // Paved tiles (sim-built boulevards, mountain passes): auto-connecting road tiles, surface by
        // paving tier (1 dirt, 2 cobblestone, 3 flagstone) — the same tiles as the village road layer
        if (tile.paved > 0 && tile.isLand()) {
            const pv = (t) => Boolean(t && t.paved > 0 && t.isLand());
            const mask = (pv(up) ? 1 : 0) | (pv(right) ? 2 : 0) | (pv(down) ? 4 : 0) | (pv(left) ? 8 : 0);
            ctx.drawImage(roadTileCanvas(roadStyle(tile.paved), 'human', mask), px, py);
        }

        // Universal 2.5D Diorama Bevels (WorldBox-inspired south-face overhangs + top-left sunlit rim)
        if (tile.isLand()) {
            // Subtle sunlit highlight along top/left edges facing lower terrain or water
            if ((up && up.isWater()) || (up && up.elevation + 0.08 < tile.elevation)) {
                ctx.fillStyle = 'rgba(255, 248, 220, 0.22)';
                ctx.fillRect(px, py, ts, 1);
            }
            if ((left && left.isWater()) || (left && left.elevation + 0.08 < tile.elevation)) {
                ctx.fillStyle = 'rgba(255, 248, 220, 0.14)';
                ctx.fillRect(px, py, 1, ts);
            }
            // Crisp 2-3px south-face drop-edge overhang
            if (down && down.isWater()) {
                ctx.fillStyle = tile.type === TileType.SAND ? '#9e7430' : tile.type === TileType.SNOW ? '#7c96ad' : '#3a4a2c';
                ctx.fillRect(px, py + ts - 3, ts, 3);
                ctx.fillStyle = 'rgba(15, 18, 24, 0.26)';
                ctx.fillRect(px, py + ts - 1, ts, 1);
            } else if (down && tile.type !== TileType.SAND && down.type === TileType.SAND) {
                ctx.fillStyle = 'rgba(32, 48, 22, 0.42)';
                ctx.fillRect(px, py + ts - 2, ts, 2);
            } else if (down && tile.type === TileType.SNOW && down.type !== TileType.SNOW) {
                ctx.fillStyle = 'rgba(102, 128, 152, 0.62)';
                ctx.fillRect(px, py + ts - 2, ts, 2);
            } else if (right && right.isWater()) {
                ctx.fillStyle = 'rgba(20, 24, 30, 0.24)';
                ctx.fillRect(px + ts - 2, py, 2, ts);
            }
        }

        // Coastal wooden/stone water pilings (stilts) supporting structures over shallow water
        if (tile.hasStilts && tile.type === TileType.SHALLOW_WATER) {
            ctx.fillStyle = '#3b2416';
            ctx.fillRect(px + 2, py + 10, 2, 5);
            ctx.fillRect(px + 12, py + 10, 2, 5);
            ctx.fillStyle = '#8d5524';
            ctx.fillRect(px, py + 4, ts, 7);
            ctx.fillStyle = '#b07d4f';
            ctx.fillRect(px + 1, py + 5, ts - 2, 2);
            ctx.fillRect(px + 1, py + 8, ts - 2, 2);
        }

        // Diverse multi-layer outlined resource clusters (guarded against biome mismatch)
        const _isLandRes = tile.resource === 'gold' || tile.resource === 'iron' || tile.resource === 'crystal' || tile.resource === 'berry' || tile.resource === 'herb' || tile.resource === 'wheat';
        const _isWaterRes = tile.resource === 'fish' || tile.resource === 'pearl' || tile.resource === 'kelp';
        if (tile.resource && !tile.isBurning && !(_isLandRes && tile.isWater()) && !(_isWaterRes && tile.isLand())) {
            switch (tile.resource) {
                case 'fish':
                    ctx.fillStyle = 'rgba(220, 248, 255, 0.55)';
                    ctx.fillRect(px + 3, py + 8, 9, 4);
                    ctx.fillStyle = '#48cae4';
                    ctx.fillRect(px + 4, py + 7, 5, 3);
                    ctx.fillStyle = '#023e8a';
                    ctx.fillRect(px + 9, py + 8, 2, 2);
                    break;
                case 'pearl':
                    ctx.fillStyle = '#2b2d42';
                    ctx.fillRect(px + 4, py + 7, 8, 5);
                    ctx.fillStyle = '#ff99ac';
                    ctx.fillRect(px + 5, py + 8, 6, 3);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(px + 7, py + 8, 2, 2);
                    break;
                case 'kelp':
                    ctx.fillStyle = '#1b4332';
                    ctx.fillRect(px + 5, py + 4, 2, 9);
                    ctx.fillRect(px + 9, py + 6, 2, 7);
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(px + 4, py + 5, 2, 4);
                    ctx.fillRect(px + 10, py + 7, 2, 4);
                    break;
                case 'gold':
                    ctx.fillStyle = '#332009'; // hue-shifted sel-out
                    ctx.fillRect(px + 3, py + 6, 10, 7);
                    ctx.fillStyle = '#5c4b32';
                    ctx.fillRect(px + 4, py + 7, 8, 5);
                    ctx.fillStyle = '#e9b42c';
                    ctx.fillRect(px + 4, py + 7, 4, 3);
                    ctx.fillRect(px + 8, py + 9, 4, 3);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 5, py + 7, 3, 2);
                    ctx.fillRect(px + 9, py + 9, 2, 2);
                    ctx.fillStyle = '#fff9db'; // glint
                    ctx.fillRect(px + 5, py + 7, 1, 1);
                    ctx.fillRect(px + 9, py + 9, 1, 1);
                    break;
                case 'iron':
                    ctx.fillStyle = '#1a2230';
                    ctx.fillRect(px + 3, py + 6, 10, 7);
                    ctx.fillStyle = '#5a6573';
                    ctx.fillRect(px + 4, py + 7, 8, 5);
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px + 5, py + 7, 6, 3);
                    ctx.fillStyle = '#f1f5f9';
                    ctx.fillRect(px + 5, py + 7, 2, 2);
                    break;
                case 'crystal':
                    ctx.fillStyle = '#0c3040';
                    ctx.fillRect(px + 3, py + 6, 10, 8);
                    ctx.fillRect(px + 5, py + 2, 6, 11);
                    ctx.fillStyle = '#0077b6';
                    ctx.fillRect(px + 4, py + 7, 3, 6);
                    ctx.fillRect(px + 9, py + 8, 3, 5);
                    ctx.fillStyle = '#48bfe3';
                    ctx.fillRect(px + 6, py + 3, 4, 9);
                    ctx.fillStyle = '#e0fbff'; // gleaming crystal facet
                    ctx.fillRect(px + 7, py + 4, 2, 4);
                    break;
                case 'berry':
                    ctx.fillStyle = '#102a1d';
                    ctx.fillRect(px + 3, py + 6, 10, 8);
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(px + 4, py + 7, 8, 6);
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(px + 4, py + 7, 6, 3);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 5, py + 8, 2, 2);
                    ctx.fillRect(px + 9, py + 9, 2, 2);
                    ctx.fillStyle = '#ffccd5';
                    ctx.fillRect(px + 5, py + 8, 1, 1);
                    break;
                case 'herb':
                    ctx.fillStyle = '#102a1d';
                    ctx.fillRect(px + 4, py + 5, 8, 8);
                    ctx.fillStyle = '#2d9b72';
                    ctx.fillRect(px + 5, py + 7, 6, 5);
                    ctx.fillStyle = '#80ed99';
                    ctx.fillRect(px + 5, py + 6, 6, 2);
                    ctx.fillRect(px + 7, py + 4, 2, 5);
                    ctx.fillStyle = '#e8fff1';
                    ctx.fillRect(px + 7, py + 4, 1, 2);
                    break;
                case 'wheat':
                    ctx.fillStyle = '#6b4810';
                    ctx.fillRect(px + 2, py + 6, 12, 7);
                    ctx.fillStyle = '#c89b3c';
                    ctx.fillRect(px + 3, py + 7, 10, 5);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 4, py + 5, 2, 5);
                    ctx.fillRect(px + 7, py + 4, 2, 6);
                    ctx.fillRect(px + 10, py + 5, 2, 5);
                    break;
            }
        }

        // Village territory soft tint overlay
        if (this.showZones && tile.zoneOwner !== null) {
            const color = ZONE_COLORS[tile.zoneOwner % ZONE_COLORS.length];
            ctx.fillStyle = color;
            ctx.fillRect(px, py, ts, ts);
        }
    }

    render(elapsedTime, uiState, ai = null, vfx = null) {
        this.aiRef = ai;
        this._syncTerrainBuffer();

        const ctx = this.ctx;
        const cam = this.camera;
        const ts = this.world.tileSize;
        const nightFactor = this.getNightFactor(elapsedTime);

        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = '#0f2838';
        ctx.fillRect(0, 0, cam.viewWidth, cam.viewHeight);

        ctx.save();
        const sx = vfx ? vfx.shakeX : 0;
        const sy = vfx ? vfx.shakeY : 0;
        ctx.translate(cam.viewWidth * 0.5 + sx, cam.viewHeight * 0.5 + sy);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.x, -cam.y);

        // 1. Rich offscreen terrain base
        this._drawTerrainChunks(ctx);

        // 2. Animated water waves, lava glow & fire flames
        this._drawAnimatedOverlays(ctx, elapsedTime);

        // 3. Ground layer: village borders, roads (under everything that stands up)
        if (ai) {
            if (this.showZones) {
                this._drawVillageBorders(ctx, ai);
            }
            this.roads.draw(ctx, ai.villages, cam.getVisibleBounds(), ts);
        }

        // 4. World pass: trees/props, buildings, vessels & entities, y-sorted by bottom edge
        const pass = this.pass;
        pass.begin();
        this._indexBuildingTiles(ai);
        this._collectNature(pass, ctx, elapsedTime);
        if (ai) {
            this._collectBuildings(pass, ai, elapsedTime, nightFactor);
            this._collectVessels(pass, ai, elapsedTime);
            this._collectEntities(pass, ai, elapsedTime, uiState);
            this.creatures.collectCorpses(pass, elapsedTime, ts, this._spriteLod(), cam.getVisibleBounds());
        } else {
            this._entCount = 0;
        }
        pass.flush(ctx);
        if (ai) {
            this._drawCaptureRings(ctx, ai);
            this._drawEntityOverlays(ctx);
            if (this.showZones) this._drawVillageLabels(ctx, ai);
        }

        // 5. Drifting cloud shadows & tiny ambient gliding birds
        this._drawCloudShadows(ctx, elapsedTime);
        this._drawBirds(ctx, elapsedTime);

        // 6. Glowing night fireflies / sunlit pollen motes
        this._drawMotes(ctx, elapsedTime, nightFactor);

        // 7. VFX particles, lightning bolts, meteors & shockwaves
        if (vfx) {
            vfx.render(ctx);
        }

        // 8. Optional coordinate grid
        if (this.showGrid && cam.zoom >= 0.65) {
            this._drawGrid(ctx);
        }

        // 9. Hover brush cursor preview (hidden in free-pan hand mode)
        if (uiState.activeTool !== 'pan' && uiState.hoverTile && this.world.inBounds(uiState.hoverTile.x, uiState.hoverTile.y)) {
            this._drawBrushCursor(ctx, uiState.hoverTile.x, uiState.hoverTile.y, uiState.brushSize, uiState.activeTool, ts);
        }

        ctx.restore();

        // 10. Subtle World Age + Day/Night atmospheric lighting
        const ageTint = this.world.currentAge?.tint;
        if (ageTint) {
            ctx.fillStyle = ageTint;
            ctx.fillRect(0, 0, cam.viewWidth, cam.viewHeight);
        }
        if (nightFactor > 0.02) {
            ctx.fillStyle = `rgba(12, 24, 52, ${(nightFactor * 0.24).toFixed(3)})`;
            ctx.fillRect(0, 0, cam.viewWidth, cam.viewHeight);
        }
    }

    /**
     * Collects the handcrafted pixel landmarks across ALL biomes into the world pass
     * (atlas sprites from js/art/sprites/nature.js, pixel-exact ports of the old fillRect props):
     * - Forest: Pine, Broad Oak, Cypress, seasonal Cherry / Maple / Snow Pine, Berry Bushes, logs
     * - Sand: Coastal Palm Trees & Saguaro cacti
     * - Grass: Reeds, Willows, flowering Shrubs & ancient ruin pillars
     * - Mountain: Sculpted rocky Peak Spires with snow dust; Snow: ice spires
     * - Ash: Charred dead tree stumps
     * Flat ground details (fallen logs, lily pads, fish) are drawn immediately, under the pass.
     */
    _collectNature(pass, ctx, elapsedTime = 0) {
        const ts = this.world.tileSize;
        const world = this.world;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts) - 1);
        const endX = Math.min(world.width - 1, Math.ceil(bounds.right / ts) + 1);
        const startY = Math.max(0, Math.floor(bounds.top / ts) - 1);
        const endY = Math.min(world.height - 1, Math.ceil(bounds.bottom / ts) + 1);
        const windBase = elapsedTime * 1.9;
        const cache = this.natureSprites;
        const N = NATURE_ID;
        // 16px sprites: switch to the half-scale LOD once a sprite pixel is under half a screen pixel
        const lod = this.camera.zoom < 0.5;
        const bset = this._buildingTiles;
        const W = world.width;
        const area = W * world.height;

        for (let y = startY; y <= endY; y++) {
            const row = world.tiles[y];
            for (let x = startX; x <= endX; x++) {
                const tile = row[x];
                if (tile.isBurning) continue;
                // Keep village tiles clean of wild overgrowth so buildings stay crisp & readable
                if (tile.zoneOwner !== null && tile.type !== TileType.MOUNTAIN && tile.type !== TileType.SNOW) {
                    if (bset.has(tile.zoneOwner * area + y * W + x)) continue;
                }

                const h = SeededRandom.hash2D(x, y, 509);
                const type = tile.type;
                if (type === TileType.FOREST) {
                    if (h < 0.36) continue; // Airy mossy clearings
                } else if (type === TileType.GRASS) {
                    if (h <= 0.82) continue;
                } else if (type === TileType.SHALLOW_WATER) {
                    if (h <= 0.935 && h >= 0.045) continue;
                } else if (type === TileType.SAND) {
                    if (h <= 0.92 && h >= 0.045) continue;
                } else if (type === TileType.SNOW) {
                    if (h <= 0.94) continue;
                } else if (type === TileType.MOUNTAIN) {
                    if (h <= 0.87) continue;
                } else if (type === TileType.ASH) {
                    if (h <= 0.9) continue;
                } else {
                    continue;
                }

                const h2 = SeededRandom.hash2D(x, y, 719);
                const cx = x * ts + 8 + Math.round((h2 - 0.5) * 6);
                const cy = y * ts + 10;
                // Depth key: the tile's centre row (an entity standing on this tile, at its centre,
                // draws in front of the prop; one standing behind it is covered by the canopy)
                const baseY = y * ts + 8;
                // Gentle wind sway on canopy (trunk stays anchored!)
                const sway = Math.round(Math.sin(windBase + x * 0.45 + y * 0.3) * 0.9);

                if (type === TileType.FOREST) {
                    const sn = world.getEffectiveSeason(tile);
                    if (h < 0.43) {
                        // Mossy fallen log (flat)
                        drawAtlasSprite(ctx, cache.get(N.log, seasonIndex(sn), 0, lod), cx, cy);
                    } else if (h < 0.51) {
                        pass.addSprite(cache.get(N.bush, seasonIndex(sn), 0, lod), cx, cy, baseY);
                    } else if (sn === 'spring' && h < 0.76) {
                        // Eternal Spring: swaying Pink Cherry Blossom grove!
                        pass.addSprite(cache.get(N.cherry, h > 0.63 ? 1 : 0, sway, lod), cx, cy, baseY);
                    } else if (sn === 'autumn' && h < 0.85) {
                        // Eternal Autumn: swaying Crimson, Burnt Orange & Golden Amber maples!
                        pass.addSprite(cache.get(N.maple, h > 0.72 ? 2 : h > 0.61 ? 1 : 0, sway, lod), cx, cy, baseY);
                    } else if (sn === 'winter') {
                        pass.addSprite(cache.get(N.snowPine, 0, 0, lod), cx, cy, baseY);
                    } else if (h < 0.65) {
                        pass.addSprite(cache.get(N.cypress, 0, 0, lod), cx, cy, baseY);
                    } else if (h < 0.85) {
                        pass.addSprite(cache.get(N.pine, 0, 0, lod), cx, cy, baseY);
                    } else {
                        pass.addSprite(cache.get(N.oak, 0, 0, lod), cx, cy, baseY);
                    }
                } else if (type === TileType.GRASS) {
                    const nearWater =
                        world.getTile(x, y - 1)?.isWater() ||
                        world.getTile(x, y + 1)?.isWater() ||
                        world.getTile(x - 1, y)?.isWater() ||
                        world.getTile(x + 1, y)?.isWater();
                    if (nearWater && h > 0.82 && h <= 0.91) {
                        pass.addSprite(cache.get(N.reeds, 0, sway, lod), cx, cy, baseY);
                    } else if (nearWater && h > 0.965) {
                        pass.addSprite(cache.get(N.willow, 0, sway, lod), cx, cy, baseY);
                    } else if (h > 0.945 && h <= 0.985) {
                        pass.addSprite(cache.get(N.shrub, h2 > 0.5 ? 1 : 0, 0, lod), cx, cy, baseY);
                    } else if (h > 0.992) {
                        // Ancient moss-covered stone pillar / ruin (environmental storytelling)
                        pass.addSprite(cache.get(N.ruinPillar, 0, 0, lod), cx, cy, baseY);
                    }
                } else if (type === TileType.SHALLOW_WATER) {
                    if (h > 0.935) {
                        // Floating lily pad with occasional pink lotus blossom (flat)
                        const bobY = Math.round(Math.sin(windBase * 0.9 + x + y) * 0.7);
                        drawAtlasSprite(ctx, cache.get(N.lily, h2 > 0.65 ? 1 : 0, 0, lod), cx, cy + bobY);
                    } else {
                        // Subtle swimming underwater fish silhouette (procedural, flat)
                        const fx = cx + Math.round(Math.sin(elapsedTime * 1.6 + x * 1.3 + y) * 4);
                        const fy = cy + Math.round(Math.cos(elapsedTime * 1.1 + y * 1.5) * 2);
                        ctx.fillStyle = 'rgba(12, 54, 78, 0.36)';
                        ctx.fillRect(fx - 2, fy, 4, 2);
                        ctx.fillRect(fx + (Math.cos(elapsedTime * 1.6 + x * 1.3 + y) >= 0 ? -4 : 2), fy, 2, 1);
                    }
                } else if (type === TileType.SAND) {
                    // Iconic coastal palm trees near shore & desert cacti further inland!
                    if (h > 0.92 && tile.elevation > 0.36) {
                        pass.addSprite(cache.get(N.palm, 0, sway, lod), cx, cy, baseY);
                    } else if (h < 0.045 && tile.elevation > 0.42) {
                        pass.addSprite(cache.get(N.cactus, 0, 0, lod), cx, cy, baseY);
                    }
                } else if (type === TileType.SNOW) {
                    pass.addSprite(cache.get(N.iceSpire, 0, 0, lod), cx, cy, baseY);
                } else if (type === TileType.MOUNTAIN) {
                    pass.addSprite(cache.get(N.peak, 0, 0, lod), cx, cy, baseY);
                } else if (type === TileType.ASH) {
                    pass.addSprite(cache.get(N.ashStump, 0, 0, lod), cx, cy, baseY);
                }
            }
        }
    }

    _drawCloudShadows(ctx, elapsedTime) {
        const w = this.world.pixelWidth;
        for (let i = 0; i < this.clouds.length; i++) {
            const c = this.clouds[i];
            const x = Math.floor(((c.x + elapsedTime * c.speed) % (w + c.w)) - c.w);
            // Soft layered organic cloud silhouette (no harsh rectangle edges)
            ctx.fillStyle = 'rgba(8, 22, 34, 0.055)';
            ctx.beginPath();
            ctx.ellipse(x + c.w * 0.5, c.y + c.h * 0.5, c.w * 0.52, c.h * 0.5, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(8, 22, 34, 0.065)';
            ctx.beginPath();
            ctx.ellipse(x + c.w * 0.34, c.y + c.h * 0.44, c.w * 0.3, c.h * 0.34, 0, 0, Math.PI * 2);
            ctx.ellipse(x + c.w * 0.64, c.y + c.h * 0.54, c.w * 0.28, c.h * 0.32, 0, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    _drawBirds(ctx, elapsedTime) {
        const w = this.world.pixelWidth;
        const h = this.world.pixelHeight;
        for (let i = 0; i < this.birds.length; i++) {
            const b = this.birds[i];
            const bx = (b.x + elapsedTime * b.vx) % w;
            const by = (b.y + elapsedTime * b.vy + h) % h;
            const flap = Math.sin(elapsedTime * 7 + b.phase) > 0 ? 1 : 0;

            // Tiny soft shadow below bird
            ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
            ctx.fillRect(bx, by + 12, 3, 2);

            // Crisp flapping pixel seagull
            ctx.fillStyle = '#f8f9fa';
            ctx.fillRect(bx, by + flap, 2, 1);
            ctx.fillRect(bx + 2, by, 1, 1);
            ctx.fillRect(bx + 3, by + flap, 2, 1);
        }
    }

    _drawMotes(ctx, elapsedTime, nightFactor) {
        const isNight = nightFactor > 0.25;
        const ts = this.world.tileSize;
        const bfColors = ['#ffe066', '#ff99ac', '#72efdd', '#ffd166'];
        for (let i = 0; i < this.motes.length; i++) {
            const m = this.motes[i];
            const pulse = Math.sin(elapsedTime * 2.2 + m.phase);
            const mx = m.x + Math.sin(elapsedTime * 0.65 + m.phase) * 18;
            const my = m.y + Math.cos(elapsedTime * 0.55 + m.phase) * 12;
            const tile = this.world.getTile(Math.floor(mx / ts), Math.floor(my / ts));
            const sn = this.world.getEffectiveSeason(tile);

            // Fluttering meadow butterflies in daytime spring/summer
            if (m.kind === 'butterfly' && !isNight && tile && (tile.type === TileType.GRASS || tile.type === TileType.FOREST) && (sn === 'spring' || sn === 'summer')) {
                const flap = Math.sin(elapsedTime * 14 + m.phase) > 0 ? 1 : 0;
                ctx.fillStyle = bfColors[i % bfColors.length];
                ctx.fillRect(mx - 1, my, 1, 1 + flap);
                ctx.fillRect(mx + 1, my, 1, 1 + flap);
                ctx.fillStyle = '#1f2421';
                ctx.fillRect(mx, my, 1, 1);
                continue;
            }

            if (pulse < 0.05) continue;
            if (isNight) {
                ctx.fillStyle = 'rgba(255, 240, 120, 0.85)';
            } else if (sn === 'spring') {
                ctx.fillStyle = 'rgba(255, 179, 198, 0.85)'; // drifting pink petals
            } else if (sn === 'autumn') {
                ctx.fillStyle = 'rgba(247, 127, 0, 0.82)'; // falling amber leaves
            } else if (sn === 'winter') {
                ctx.fillStyle = 'rgba(240, 248, 255, 0.92)'; // snowflakes
            } else {
                ctx.fillStyle = 'rgba(255, 250, 210, 0.45)'; // golden summer pollen
            }
            ctx.fillRect(mx, my, isNight || sn === 'winter' ? 2 : 1.5, isNight || sn === 'winter' ? 2 : 1.5);
        }
    }

    _drawAnimatedOverlays(ctx, elapsedTime) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts));
        const endX = Math.min(this.world.width - 1, Math.ceil(bounds.right / ts));
        const startY = Math.max(0, Math.floor(bounds.top / ts));
        const endY = Math.min(this.world.height - 1, Math.ceil(bounds.bottom / ts));

        const shimmerStep = Math.floor(elapsedTime * 2.2);
        ctx.fillStyle = 'rgba(220, 248, 255, 0.34)';
        for (let y = startY; y <= endY; y++) {
            for (let x = startX; x <= endX; x++) {
                const tile = this.world.tiles[y][x];
                if (tile.blood > 0 && this.world.laws.bloodEffects) {
                    ctx.fillStyle = tile.blood >= 3 ? 'rgba(110, 12, 22, 0.72)' : tile.blood === 2 ? 'rgba(145, 20, 30, 0.56)' : 'rgba(165, 28, 38, 0.38)';
                    ctx.fillRect(x * ts + 4, y * ts + 8, 4 + tile.blood * 2, 2 + (tile.blood >= 2 ? 2 : 0));
                    ctx.fillStyle = 'rgba(220, 248, 255, 0.34)';
                }
                if (tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER) {
                    if ((x * 7 + y * 13 + shimmerStep) % 19 === 0) {
                        ctx.fillStyle = 'rgba(220, 248, 255, 0.38)';
                        ctx.fillRect(x * ts + 3, y * ts + 6, 5, 2);
                    }
                    // Breathing animated coastal surf wave lapping against land
                    if (tile.type === TileType.SHALLOW_WATER) {
                        const waveShift = Math.round((Math.sin(elapsedTime * 2.6 + x * 0.7 + y * 0.5) + 1) * 1.4);
                        ctx.fillStyle = 'rgba(232, 249, 255, 0.52)';
                        if (this.world.getTile(x, y - 1)?.isLand()) ctx.fillRect(x * ts + 1, y * ts + waveShift, ts - 2, 1);
                        if (this.world.getTile(x, y + 1)?.isLand()) ctx.fillRect(x * ts + 1, y * ts + ts - 1 - waveShift, ts - 2, 1);
                        if (this.world.getTile(x - 1, y)?.isLand()) ctx.fillRect(x * ts + waveShift, y * ts + 1, 1, ts - 2);
                        if (this.world.getTile(x + 1, y)?.isLand()) ctx.fillRect(x * ts + ts - 1 - waveShift, y * ts + 1, 1, ts - 2);
                    }
                } else if (tile.type === TileType.ASH && (x * 11 + y * 5) % 9 === 0) {
                    // Subtle drifting wisp of smoke off charred ash ground
                    const rise = (elapsedTime * 8 + x * 3 + y * 7) % 12;
                    ctx.fillStyle = `rgba(180, 180, 190, ${(0.22 * (1 - rise / 12)).toFixed(2)})`;
                    ctx.fillRect(x * ts + 7 + Math.round(Math.sin(rise * 0.6)), y * ts + 8 - rise, 2, 2);
                }
            }
        }

        if (this.world.lavaTiles.size > 0) {
            const pulse = Math.floor(elapsedTime * 5);
            const glowAlpha = (0.14 + 0.08 * Math.sin(elapsedTime * 3.2)).toFixed(2);
            for (const tile of this.world.lavaTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                const px = tile.x * ts;
                const py = tile.y * ts;
                // Warm thermal halo pulsing onto adjacent edges
                ctx.fillStyle = `rgba(255, 110, 20, ${glowAlpha})`;
                ctx.fillRect(px - 2, py - 2, ts + 4, ts + 4);
                const offset = (tile.x * 5 + tile.y * 7 + pulse) % 4;
                ctx.fillStyle = offset < 2 ? '#fff3b0' : '#ff9f1c';
                ctx.fillRect(px + 3 + offset, py + 5 + (offset % 2) * 3, 4, 3);
                // Occasional rising glowing ember bubble
                if ((tile.x * 3 + tile.y * 11) % 3 === 0) {
                    const lift = (elapsedTime * 10 + tile.x * 5 + tile.y) % 10;
                    ctx.fillStyle = `rgba(255, 224, 102, ${(0.85 * (1 - lift / 10)).toFixed(2)})`;
                    ctx.fillRect(px + 6 + Math.round(Math.sin(lift)), py + 6 - lift, 2, 2);
                }
            }
        }

        if (this.world.burningTiles.size > 0) {
            const flicker = Math.floor(elapsedTime * 12);
            for (const tile of this.world.burningTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                const px = tile.x * ts;
                const py = tile.y * ts;
                const j = ((tile.x * 3 + tile.y * 5 + flicker) % 3) - 1;

                ctx.fillStyle = PALETTE.SCORCHED;
                ctx.fillRect(px + 2, py + 10, 12, 5);
                ctx.fillStyle = PALETTE.FIRE_OUTER;
                ctx.fillRect(px + 3, py + 4 + j, 10, 9 - j);
                ctx.fillStyle = PALETTE.FIRE_MID;
                ctx.fillRect(px + 5, py + 5 + j, 6, 7 - j);
                ctx.fillStyle = PALETTE.FIRE_CORE;
                ctx.fillRect(px + 6, py + 8, 4, 4);
            }
        }
    }

    _drawVillageBorders(ctx, ai) {
        const ts = this.world.tileSize;
        const lineW = Math.max(1.8 / this.camera.zoom, 1.5);
        const b = this.camera.getVisibleBounds();
        const cache = this._borderCache || (this._borderCache = new Map());
        const frame = (this._borderFrame = (this._borderFrame || 0) + 1);

        ctx.globalAlpha = 0.85;
        ctx.lineWidth = lineW;
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            let c = cache.get(v.id);
            // A village's outline depends only on its own tile set. Rebuild when the set changes
            // size, plus a staggered refresh (~1-2 s) for edits that keep the count.
            if (!c || c.size !== v.tiles.size || frame - c.frame > 60 + (v.id % 61)) {
                c = this._buildVillageBorder(v, ts);
                c.frame = frame;
                cache.set(v.id, c);
            }
            if (!c.n || c.x1 < b.left || c.x0 > b.right || c.y1 < b.top || c.y0 > b.bottom) continue;
            ctx.strokeStyle = v.color;
            if (c.path) {
                ctx.stroke(c.path);
            } else {
                const seg = c.seg;
                ctx.beginPath();
                for (let k = 0; k < c.n * 4; k += 4) {
                    ctx.moveTo(seg[k], seg[k + 1]);
                    ctx.lineTo(seg[k + 2], seg[k + 3]);
                }
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;
        if ((frame & 255) === 0) {
            const alive = new Set(ai.villages.map((v) => v.id));
            for (const id of cache.keys()) if (!alive.has(id)) cache.delete(id);
        }
    }

    /** Outline segments (and a Path2D when available) of a village's territory, in world pixels. */
    _buildVillageBorder(v, ts) {
        const segs = [];
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const own = (x, y) => this.world.getTile(x, y)?.zoneOwner === v.id;
        for (const key of v.tiles) {
            const c = key.indexOf(',');
            const tx = +key.slice(0, c), ty = +key.slice(c + 1);
            const px = tx * ts, py = ty * ts;
            let edge = false;
            if (!own(tx, ty - 1)) { segs.push(px, py, px + ts, py); edge = true; }
            if (!own(tx, ty + 1)) { segs.push(px, py + ts, px + ts, py + ts); edge = true; }
            if (!own(tx - 1, ty)) { segs.push(px, py, px, py + ts); edge = true; }
            if (!own(tx + 1, ty)) { segs.push(px + ts, py, px + ts, py + ts); edge = true; }
            if (edge) {
                if (px < x0) x0 = px; if (py < y0) y0 = py;
                if (px + ts > x1) x1 = px + ts; if (py + ts > y1) y1 = py + ts;
            }
        }
        const seg = new Float32Array(segs);
        const n = seg.length / 4;
        let path = null;
        if (n && typeof Path2D !== 'undefined') {
            path = new Path2D();
            for (let k = 0; k < seg.length; k += 4) {
                path.moveTo(seg[k], seg[k + 1]);
                path.lineTo(seg[k + 2], seg[k + 3]);
            }
        }
        return { size: v.tiles.size, seg, n, path, x0: x0 - 4, y0: y0 - 4, x1: x1 + 4, y1: y1 + 4, frame: 0 };
    }

    /** Village name / population labels, drawn after the world pass so props never cover them. */
    _drawVillageLabels(ctx, ai) {
        if (this.camera.zoom < 0.42) return;
        const ts = this.world.tileSize;
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            ctx.globalAlpha = 0.96;
            ctx.font = '700 11px "Be Vietnam Pro", ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'center';
            const label = `${v.name} (${v.population})`;
            const ly = v.centerY * ts - 16;
            const lx = (v.centerX + 0.5) * ts;
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(8, 16, 24, 0.68)';
            ctx.fillRect(lx - tw * 0.5 - 5, ly - 10, tw + 10, 14);
            ctx.lineJoin = 'round';
            ctx.lineWidth = 2.2;
            ctx.strokeStyle = 'rgba(0,0,0,0.85)';
            ctx.strokeText(label, lx, ly);
            ctx.fillStyle = v.isAtWar() ? '#ff7b7b' : '#fff3b0';
            ctx.fillText(label, lx, ly);
        }
        ctx.globalAlpha = 1;
    }

    /** Building tiles per owning village, so props are skipped there in O(1) (was O(villages*buildings) per tile). */
    _indexBuildingTiles(ai) {
        const set = this._buildingTiles;
        set.clear();
        if (!ai) return;
        const W = this.world.width;
        const area = W * this.world.height;
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            for (let j = 0; j < v.buildings.length; j++) {
                const b = v.buildings[j];
                const f = getFootprint(b);
                for (let dy = 0; dy < f.h; dy++) {
                    for (let dx = 0; dx < f.w; dx++) set.add(v.id * area + (b.y + dy) * W + b.x + dx);
                }
            }
        }
    }

    /**
     * Queues every visible building into the world pass as one atlas sprite (js/render/buildingSprites.js):
     * anchored at the footprint origin, sorted by the footprint's front edge.
     */
    _collectBuildings(pass, ai, elapsedTime, nightFactor) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const sprites = this.buildingSprites;
        sprites.beginFrame(elapsedTime, nightFactor > 0.2, this._spriteLod());
        const world = this.world;
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            for (let j = 0; j < v.buildings.length; j++) {
                const b = v.buildings[j];
                const f = getFootprint(b);
                const px = b.x * ts;
                const py = b.y * ts;
                // Cull on the footprint plus the tallest sprites' reach above it (towers: 3 tiles)
                if (px + f.w * ts < bounds.left || px > bounds.right || py + f.h * ts < bounds.top || py - 3 * ts > bounds.bottom) continue;
                const e = sprites.entry(b, v, world);
                if (e) pass.addSprite(e, px, py, footprintSortY(b.y, ts, f.h));
            }
        }
    }

    /** Siege capture progress ring around a town hall being captured (above the world pass). */
    _drawCaptureRings(ctx, ai) {
        const ts = this.world.tileSize;
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            if (!((v.captureProgress || 0) > 1)) continue;
            const hall = v.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
            if (!hall) continue;
            const f = getFootprint(hall);
            const cx = (hall.x + f.w / 2) * ts;
            const cy = (hall.y + f.h / 2) * ts;
            const r = Math.max(f.w, f.h) * ts * 0.5 + 5;
            const pct = Math.min(1, v.captureProgress / 100);
            ctx.beginPath();
            ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
            ctx.strokeStyle = '#ff595e';
            ctx.lineWidth = 2.4;
            ctx.stroke();
            ctx.fillStyle = 'rgba(0,0,0,0.65)';
            ctx.fillRect(cx - 10, cy - r - 8, 20, 4);
            ctx.fillStyle = '#ff595e';
            ctx.fillRect(cx - 9, cy - r - 7, Math.round(18 * pct), 2);
        }
    }

    _collectVessels(pass, ai, elapsedTime = 0) {
        if (!ai?.vessels || ai.vessels.length === 0) return;
        this._vesselTime = elapsedTime;
        this._vesselAi = ai;
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        for (const s of ai.vessels) {
            const vx = s.x * ts;
            const vy = s.y * ts;
            const half = vesselHalfLength(s) + 8;
            if (vx + half < bounds.left || vx - half > bounds.right || vy - 8 > bounds.bottom || vy + half * 1.2 < bounds.top) continue;
            // Sort by the waterline (hull bottom)
            pass.add(this.KIND_VESSEL, Math.round(vy) + (s.isLarge ? 7 : 4), s);
        }
    }

    /** Effective zoom below which 32px-art sprites switch to their half-size LOD. */
    _spriteLod() {
        return this.camera.zoom * (this.dpr || 1) < CREATURE_LOD_ZOOM;
    }

    /** One vessel (atlas sprite: hull class, race colours, kingdom flag, deck crew); called by the world pass. */
    _drawVessel(ctx, s) {
        const ts = this.world.tileSize;
        const elapsedTime = this._vesselTime;
        const bob = Math.sin(elapsedTime * 3.8 + s.id * 1.7) * 1.0;
        const sx = Math.round(s.x * ts);
        const sy = Math.round(s.y * ts + bob);
        const f = s.facing >= 0 ? 1 : -1;
        const half = vesselHalfLength(s);
        // Wake foam behind the stern while under way
        if (s.state === 'outbound' || s.state === 'returning') {
            ctx.fillStyle = 'rgba(224, 247, 250, 0.52)';
            ctx.fillRect(sx - f * (half + 3) - (f < 0 ? 0 : 6), sy + 1, 6, 1);
            ctx.fillRect(sx - f * (half + 9) - (f < 0 ? 0 : 5), sy + 2, 5, 1);
            if (s.isLarge) ctx.fillRect(sx - f * (half + 6) - (f < 0 ? 0 : 4), sy - 1, 4, 1);
        }
        const village = s.villageId != null ? this._vesselAi?.getVillage?.(s.villageId) : null;
        const ent = this.creatures.vesselEntry(s, village?.color ?? null, elapsedTime, this._spriteLod());
        if (ent) drawAtlasSprite(ctx, ent, sx, sy);
        // Crisp boarding progress badge (e.g. 7/10) while moored awaiting the crew
        if (s.isLarge && s.state === 'boarding') {
            ctx.fillStyle = 'rgba(15, 20, 28, 0.88)';
            ctx.fillRect(sx - 14, sy - 40, 28, 10);
            ctx.fillStyle = s.readyToSail() ? '#80ed99' : '#ffd166';
            ctx.font = 'bold 8px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`${s.passengers.length}/${s.minCrew}`, sx, sy - 32);
            ctx.textAlign = 'left';
        }
    }

    /**
     * Updates smooth visual positions, culls, and queues every visible entity into the world pass.
     * Name tags, HP bars and intent icons are drawn afterwards by _drawEntityOverlays (always on top).
     */
    _collectEntities(pass, ai, elapsedTime = 0, uiState = {}) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const recs = this._entRecs;
        let n = 0;
        this._entAi = ai;
        this._entTime = elapsedTime;
        this._entHovered = uiState?.hoveredEntity ?? null;
        this._entFocused = uiState?.followTarget ? uiState?.inspectedEntity ?? null : null;

        const nowTs = elapsedTime;
        const frameDt = Math.min(0.05, Math.max(0.008, this._lastInterpTime !== undefined ? (nowTs - this._lastInterpTime) : 0.016));
        this._lastInterpTime = nowTs;
        const blend = 1 - Math.exp(-frameDt * 12);
        const people = this.people;
        people.beginFrame(this, pass, recs, this._entCount, elapsedTime);
        for (let i = 0; i < ai.entities.length; i++) {
            const e = ai.entities[i];
            if (e.onVesselId != null) continue; // Physically aboard a ship! (handles both null & undefined safely)
            if (e.visualX === undefined) { e.visualX = e.x; e.visualY = e.y; }
            const dx = e.x - e.visualX;
            const dy = e.y - e.visualY;
            if (Math.abs(dx) > 2.2 || Math.abs(dy) > 2.2) {
                e.visualX = e.x;
                e.visualY = e.y;
            } else {
                e.visualX += dx * blend;
                e.visualY += dy * blend;
            }
            const wx = e.visualX * ts;
            const wy = e.visualY * ts;
            if (wx < bounds.left - ts || wx > bounds.right + ts || wy < bounds.top - ts || wy > bounds.bottom + ts) {
                continue;
            }
            const civilized = e.raceDef?.isCivilized;
            if (civilized && !e.isAlive()) {
                people.noteDeath(e, elapsedTime);
                continue;
            }
            let rec = recs[n];
            if (!rec) rec = recs[n] = { e: null, wx: 0, wy: 0, bob: 0, lift: 0, pentry: null };
            rec.e = e;
            n++;
            if (civilized) {
                if (people.collect(this, pass, rec, ai, elapsedTime, this._entHovered, this._entFocused)) continue;
            } else {
                rec.lift = 0;
            }
            // Depth key: the feet (ties with a prop / building on the same tile resolve in front of it)
            pass.add(this.KIND_ENTITY, Math.round(wy), rec);
        }
        for (let i = n; i < this._entCount; i++) recs[i].e = null;
        this._entCount = n;
        people.atlas.flushUploads();
    }

    /** One entity (contact shadow, sprite and attached effects); called by the world pass in depth order. */
    _drawEntityBody(ctx, rec) {
        const e = rec.e;
        if (e.raceDef?.isCivilized) {
            this.people.drawBody(this, ctx, rec);
            return;
        }
        const ai = this._entAi;
        const elapsedTime = this._entTime;
        const hovered = this._entHovered;
        const focused = this._entFocused;
        const ts = this.world.tileSize;
        const creatureSprite = !e.raceDef?.isCivilized && CreatureSprites.has(e.race);
        if (!creatureSprite) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
            ctx.fillRect(e.visualX * ts - 4, e.visualY * ts + 2, 8, 2);
        }
        const wx = Math.round(e.visualX * ts);
        const wy = Math.round(e.visualY * ts);
        const isMoving = e.path && e.path.length > 0;
        const frame8 = Math.floor(elapsedTime * (isMoving ? 14 : 4.5) + e.id) % 8;
        const bob = isMoving
            ? (frame8 === 1 || frame8 === 2 || frame8 === 5 || frame8 === 6 ? -1 : 0)
            : (frame8 === 1 || frame8 === 2 ? -1 : 0);
        const step = isMoving ? (frame8 < 4 ? (frame8 === 0 ? 2 : 1) : (frame8 === 4 ? -2 : -1)) : 0;
        const fighting = e.state === EntityState.DEFEND;
        const lunge = fighting && Math.sin(elapsedTime * 15 + e.id) > 0.25 ? 2 : 0;
        const swingPhase = Math.sin(elapsedTime * 11 + e.id);
        const swingUp = swingPhase > 0;
        const onTile = this.world.getTile(Math.floor(e.x), Math.floor(e.y));
        const onBridge = Boolean(onTile && onTile.hasStilts);
        // From race habitat data: flyers never swim, giants (Kraken, Crabzilla) wade, people sail when
        // their village has boats; everything else in the water swims.
        const onOpenWater = Boolean(onTile && onTile.isWater() && !onBridge);
        const hab = e.habitat;
        const sailsBoat = hab === HABITAT.LAND && e.canSail(ai) === true;
        const isSwimming = onOpenWater && hab !== HABITAT.FLYING && !sailsBoat && raceBodyRadius(e.race) < 1;
        const isSailing = !creatureSprite && onOpenWater && sailsBoat;
        rec.wx = wx;
        rec.wy = wy;
        rec.bob = bob;

        // Subtle footstep dust puff when briskly moving on dry land
        if (isMoving && !isSailing && !isSwimming && frame8 === 0 && onTile && (onTile.type === TileType.SAND || onTile.type === TileType.GRASS)) {
            ctx.fillStyle = onTile.type === TileType.SAND ? 'rgba(240, 218, 152, 0.55)' : 'rgba(220, 232, 215, 0.42)';
            ctx.fillRect(wx - e.facing * 4, wy + 2, 2, 2);
        }

        // Crisp combat slash arc when actively swinging weapon
        if (fighting && swingPhase > 0.45 && !isSailing) {
            ctx.fillStyle = e.role === 'leader' || e.getGearTier(ai) === 'gold' ? 'rgba(255, 232, 130, 0.85)' : 'rgba(240, 248, 255, 0.82)';
            const sx = wx + e.facing * 6;
            ctx.fillRect(sx, wy - 7 + bob, 2, 4);
            ctx.fillRect(sx + e.facing * 1, wy - 5 + bob, 2, 4);
        }

        // Scout explorer visual kit: leather backpack + floating spyglass / glowing report scroll!
        if (e.role === 'scout' && !isSailing) {
            ctx.fillStyle = '#6f4e37';
            ctx.fillRect(wx - e.facing * 4, wy - 5 + bob, 2, 4);
            ctx.fillStyle = '#d4a373';
            ctx.fillRect(wx - e.facing * 4, wy - 4 + bob, 1, 2);
            if (this.camera.zoom >= 1.2) {
                if (e.scoutPhase === 'return' || e.memory?.intent === 'report') {
                    // Glowing report scroll carried back to the King
                    ctx.fillStyle = '#fff3b0';
                    ctx.fillRect(wx - 2, wy - 14 + bob, 5, 4);
                    ctx.fillStyle = '#c9a227';
                    ctx.fillRect(wx - 2, wy - 14 + bob, 5, 1);
                    ctx.fillRect(wx - 1, wy - 12 + bob, 3, 1);
                } else if (e.scoutPhase === 'explore') {
                    // Golden spyglass icon
                    ctx.fillStyle = '#f0c96c';
                    ctx.fillRect(wx - 2, wy - 13 + bob, 5, 2);
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(wx + 2, wy - 13 + bob, 1, 2);
                }
            }
        }

        // Hover / Locked Focus highlight box behind sprite
        const isHovered = hovered && e.id === hovered.id;
        const isFocused = focused && e.id === focused.id;
        if (isHovered || isFocused) {
            const cbox = creatureSprite ? this.creatures.box(e.race) : null;
            const pad = cbox ? cbox.pad : e.race === RaceId.CRABZILLA ? 42 : e.race === RaceId.KRAKEN ? 34 : (e.race === RaceId.DRAGON || e.race === RaceId.HYDRA || e.race === RaceId.FROSTWYRM) ? 26 : e.race === RaceId.GOLEM ? 16 : 7;
            const top = cbox ? cbox.top : e.race === RaceId.CRABZILLA ? 34 : e.race === RaceId.KRAKEN ? 28 : (e.race === RaceId.DRAGON || e.race === RaceId.HYDRA || e.race === RaceId.FROSTWYRM) ? 24 : 11;
            const pulse = Math.sin(elapsedTime * 7) > 0;
            ctx.fillStyle = isFocused ? 'rgba(114, 239, 221, 0.16)' : 'rgba(255, 209, 102, 0.16)';
            ctx.fillRect(wx - pad, wy - top, pad * 2, top + 6);
            // Crisp pixel corner brackets
            ctx.fillStyle = isFocused ? (pulse ? '#72efdd' : '#ffd166') : (pulse ? '#ffffff' : '#ffd166');
            // Top-left
            ctx.fillRect(wx - pad, wy - top, 4, 1);
            ctx.fillRect(wx - pad, wy - top, 1, 4);
            // Top-right
            ctx.fillRect(wx + pad - 4, wy - top, 4, 1);
            ctx.fillRect(wx + pad - 1, wy - top, 1, 4);
            // Bottom-left
            ctx.fillRect(wx - pad, wy + 5, 4, 1);
            ctx.fillRect(wx - pad, wy + 2, 1, 4);
            // Bottom-right
            ctx.fillRect(wx + pad - 4, wy + 5, 4, 1);
            ctx.fillRect(wx + pad - 1, wy + 2, 1, 4);
        }

        // Visual water traversal: upgraded wooden sailing boat + wake foam OR swimming ripples
        if (isSailing) {
            const village = e.villageId !== null ? ai.getVillage(e.villageId) : null;
            const flagColor = village?.color ?? '#ffd166';
            const sailSwell = Math.sin(elapsedTime * 4 + e.id) > 0 ? 1 : 0;
            // Trailing white V-shaped wake foam behind boat
            ctx.fillStyle = 'rgba(232, 249, 255, 0.55)';
            ctx.fillRect(wx - 9 - sailSwell, wy + 3 + bob, 3, 1);
            ctx.fillRect(wx + 6 + sailSwell, wy + 3 + bob, 3, 1);
            ctx.fillRect(wx - 7, wy + 5 + bob, 14, 1);
            // Boat hull
            ctx.fillStyle = '#3b2416';
            ctx.fillRect(wx - 7, wy + bob, 14, 5);
            ctx.fillStyle = '#8d5524';
            ctx.fillRect(wx - 6, wy + 1 + bob, 12, 3);
            ctx.fillStyle = '#b07d4f';
            ctx.fillRect(wx - 5, wy + 1 + bob, 10, 1);
            // Mast + billowing sail + kingdom pennant
            ctx.fillStyle = '#4a3222';
            ctx.fillRect(wx - 1, wy - 10 + bob, 1, 11);
            ctx.fillStyle = '#f8f9fa';
            ctx.fillRect(wx, wy - 9 + bob, 4 + sailSwell, 6);
            ctx.fillStyle = '#dee2e6';
            ctx.fillRect(wx + 3 + sailSwell, wy - 8 + bob, 1, 4);
            ctx.fillStyle = flagColor;
            ctx.fillRect(wx - 4, wy - 10 + bob, 3, 2);
        } else if (isSwimming) {
            const rip = Math.sin(elapsedTime * 6 + e.id) > 0 ? 1 : 0;
            ctx.fillStyle = 'rgba(220, 248, 255, 0.85)';
            ctx.fillRect(wx - 6 - rip, wy + 1, 12 + rip * 2, 1);
            ctx.fillStyle = 'rgba(148, 220, 245, 0.6)';
            ctx.fillRect(wx - 4, wy + 3, 8, 1);
            if (rip) {
                ctx.fillStyle = '#e8f9ff';
                ctx.fillRect(wx - 7, wy - 1, 1, 1);
                ctx.fillRect(wx + 6, wy - 1, 1, 1);
            }
        }

        if (e.isFavorite) {
            ctx.fillStyle = '#ffd166';
            ctx.fillRect(wx - 1, wy - 13, 3, 3);
            ctx.fillStyle = '#fff8dc';
            ctx.fillRect(wx, wy - 12, 1, 1);
        }
        // Mythic bosses are sculpted natively at high pixel density (crisp edges, zero blurry box scaling!)
        const mythicScale =
            e.race === RaceId.CRABZILLA ? 1.65 :
            e.race === RaceId.KRAKEN ? 1.65 :
            (e.race === RaceId.DRAGON || e.race === RaceId.HYDRA || e.race === RaceId.FROSTWYRM) ? 1.48 :
            (e.race === RaceId.PHOENIX || e.race === RaceId.TURTLE) ? 1.32 :
            (e.race === RaceId.GOLEM || e.race === RaceId.GRIFFIN || e.race === RaceId.ENT || e.race === RaceId.YETI) ? 1.25 :
            e.isChild?.() ? 0.72 : 1.0;

        if (creatureSprite && this.creatures.draw(ctx, e, wx, wy, elapsedTime, this._spriteLod(), fighting)) {
            // Creature atlas sprite (js/art/sprites/creatures.js): facing, gait, attack, hit flash
        } else if (mythicScale !== 1.0) {
            ctx.save();
            ctx.translate(wx, wy);
            ctx.scale(mythicScale, mythicScale);
            this._drawSingleEntitySprite(ctx, e, 0, 0, bob, step, fighting, ai, lunge, elapsedTime);
            ctx.restore();
        } else {
            this._drawSingleEntitySprite(ctx, e, wx, wy, bob, step, fighting, ai, lunge, elapsedTime);
        }

        // Dynamic NPC activity animations (chopping trees, mining, harvesting, building, fighting, sleeping!)
        if (e.state === EntityState.GATHER && !isSailing) {
            if (onTile?.type === TileType.FOREST) {
                // Lumberjack axe chop + flying wood chips
                ctx.fillStyle = '#8d5524';
                ctx.fillRect(wx + 3, wy - (swingUp ? 7 : 3) + bob, 1, 4);
                ctx.fillStyle = '#dee2e6';
                ctx.fillRect(wx + 4, wy - (swingUp ? 7 : 2) + bob, 2, 2);
                if (!swingUp) {
                    ctx.fillStyle = '#b07d4f';
                    ctx.fillRect(wx + 6, wy - 4 + bob, 1, 1);
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(wx + 7, wy - 2 + bob, 1, 1);
                }
            } else if (onTile?.type === TileType.MOUNTAIN || onTile?.resource === 'iron' || onTile?.resource === 'gold' || onTile?.resource === 'crystal') {
                // Miner pickaxe swing + bright stone/ore sparks
                ctx.fillStyle = '#7f5539';
                ctx.fillRect(wx + 3, wy - (swingUp ? 8 : 3) + bob, 1, 5);
                ctx.fillStyle = '#adb5bd';
                ctx.fillRect(wx + 2, wy - (swingUp ? 8 : 2) + bob, 4, 1);
                if (!swingUp) {
                    ctx.fillStyle = '#ffe066';
                    ctx.fillRect(wx + 6, wy - 3 + bob, 2, 1);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(wx + 7, wy - 5 + bob, 1, 1);
                }
            } else {
                // Farm / herb harvesting sickle + golden wheat flecks
                ctx.fillStyle = '#dee2e6';
                ctx.fillRect(wx + 3, wy - (swingUp ? 4 : 1) + bob, 2, 2);
                if (!swingUp) {
                    ctx.fillStyle = '#e9c46a';
                    ctx.fillRect(wx + 5, wy - 2 + bob, 2, 1);
                }
            }
        } else if (e.state === EntityState.BUILD && !isSailing) {
            // Carpenter hammer pounding + construction dust puffs
            ctx.fillStyle = '#7f5539';
            ctx.fillRect(wx + 3, wy - (swingUp ? 7 : 3) + bob, 1, 4);
            ctx.fillStyle = '#ced4da';
            ctx.fillRect(wx + 3, wy - (swingUp ? 8 : 2) + bob, 3, 2);
            if (!swingUp) {
                ctx.fillStyle = 'rgba(255, 243, 176, 0.9)';
                ctx.fillRect(wx + 5, wy - 1 + bob, 2, 2);
                ctx.fillStyle = 'rgba(235, 235, 235, 0.7)';
                ctx.fillRect(wx + 7, wy - 3 + bob, 1, 1);
            }
        } else if (fighting && !isSailing) {
            // Combat slash flash & red tension marker above fighters
            if (lunge > 0) {
                ctx.fillStyle = 'rgba(255, 248, 210, 0.92)';
                ctx.fillRect(wx + 4, wy - 7 + bob, 3, 2);
                ctx.fillRect(wx + 5, wy - 5 + bob, 2, 2);
            }
            ctx.fillStyle = '#e63946';
            ctx.fillRect(wx - 1, wy - 12 + bob, 1, 3);
            ctx.fillRect(wx + 1, wy - 12 + bob, 1, 3);
        } else if (e.state === EntityState.REST) {
            // Gentle floating pixel 'z' sleep bubble
            const zOff = Math.floor((elapsedTime * 5 + e.id) % 6);
            ctx.fillStyle = 'rgba(220, 240, 255, 0.85)';
            ctx.fillRect(wx + 3, wy - 9 - zOff, 2, 1);
            ctx.fillRect(wx + 4, wy - 8 - zOff, 1, 1);
            ctx.fillRect(wx + 3, wy - 7 - zOff, 2, 1);
        }

        if (e.infected) {
            ctx.fillStyle = '#9b5de5';
            ctx.fillRect(wx - 1, wy - 13 + bob, 3, 2);
        }
        if ((e.poisonTimer ?? 0) > 0) {
            ctx.fillStyle = '#80ed99';
            ctx.fillRect(wx - 3, wy - 10 + bob, 2, 2);
        }
        if ((e.frozenTimer ?? 0) > 0) {
            ctx.fillStyle = 'rgba(144, 224, 239, 0.55)';
            ctx.fillRect(wx - 4, wy - 9 + bob, 8, 11);
        }
        if (e.traits && e.traits.includes('blessed')) {
            ctx.fillStyle = 'rgba(255, 224, 102, 0.4)';
            ctx.fillRect(wx - 3, wy - 12 + bob, 6, 1);
        }
        if (e.isBannerBearer && e.villageId !== null) {
            const bv = ai.getVillage(e.villageId);
            const bw = Math.sin(elapsedTime * 7 + e.id) > 0 ? 1 : 0;
            ctx.fillStyle = '#e9ecef';
            ctx.fillRect(wx + 4, wy - 15 + bob, 1, 14);
            ctx.fillStyle = bv?.color ?? '#ffd166';
            ctx.fillRect(wx + 5, wy - 15 + bob + bw, 5, 3);
        }
    }

    /** Intent icons, name tags and HP bars for the entities drawn this frame (above the world pass). */
    _drawEntityOverlays(ctx) {
        const hovered = this._entHovered;
        const focused = this._entFocused;
        const recs = this._entRecs;
        for (let i = 0; i < this._entCount; i++) {
            const { e, wx, wy: footY, bob } = recs[i];
            const wy = footY - (recs[i].lift || 0); // people sprites are taller than the legacy 16px ones
            const isHovered = hovered && e.id === hovered.id;
            const isFocused = focused && e.id === focused.id;
            // Crisp readable Micro-Intent Icons when zoomed close (>= 1.3x)
            if (this.camera.zoom >= 1.3 && e.raceDef?.isCivilized && e.memory?.intent && !isHovered && !isFocused) {
                const it = e.memory.intent;
                if (it === 'herd') {
                    ctx.fillStyle = '#ff9f1c';
                    ctx.fillRect(wx - 2, wy - 14 + bob, 4, 2);
                } else if (it === 'sing') {
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(wx - 1, wy - 14 + bob, 3, 3);
                } else if (e.state === EntityState.BUILD) {
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(wx - 2, wy - 14 + bob, 4, 2);
                    ctx.fillStyle = '#8d5524';
                    ctx.fillRect(wx, wy - 12 + bob, 1, 2);
                } else if (e.state === EntityState.GATHER) {
                    ctx.fillStyle = '#e9ecef';
                    ctx.fillRect(wx - 1, wy - 13 + bob, 3, 1);
                }
            }

            // Floating compact name tag on hover or camera lock
            if (isHovered || isFocused) {
                ctx.font = '700 9px "Be Vietnam Pro", ui-sans-serif, system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.lineJoin = 'round';
                ctx.lineWidth = 2.4;
                ctx.strokeStyle = 'rgba(0,0,0,0.86)';
                const tag = isFocused ? `⌖ ${e.name}` : e.name;
                ctx.strokeText(tag, wx, wy - 15 + bob);
                ctx.fillStyle = isFocused ? '#72efdd' : '#ffd166';
                ctx.fillText(tag, wx, wy - 15 + bob);
            }

            // revo_v29 insight badges: 💡 a death just taught the village, ✦ chasing a personal dream
            const badge = e.rl && this.camera.zoom >= 0.9 ? rlBadgeFor(e) : null;
            if (badge) {
                ctx.font = '9px ui-sans-serif, system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
                ctx.textAlign = 'center';
                const by = wy - (isHovered || isFocused ? 25 : 16) + bob;
                if (badge === 'lesson') {
                    ctx.fillText('💡', wx, by);
                } else {
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
                    ctx.strokeText('✦', wx, by);
                    ctx.fillStyle = '#c77dff';
                    ctx.fillText('✦', wx, by);
                }
            }

            if (e.hp < e.maxHp) {
                const ratio = Math.max(0, e.hp / e.maxHp);
                ctx.fillStyle = '#0d0d0d';
                ctx.fillRect(wx - 5, wy - (e.role === 'leader' ? 14 : 11) + bob, 10, 3);
                ctx.fillStyle = ratio > 0.5 ? '#52b788' : ratio > 0.25 ? '#f4a261' : '#e63946';
                ctx.fillRect(wx - 4, wy - (e.role === 'leader' ? 13 : 10) + bob, Math.ceil(8 * ratio), 1);
            }
        }
    }

    /**
     * Renders a crisp enlarged pixel-art portrait of an entity into a small UI avatar canvas (48x48).
     */
    renderEntityAvatar(avatarCanvas, e, ai) {
        if (!avatarCanvas || !e) return;
        const actx = avatarCanvas.getContext('2d');
        const w = avatarCanvas.width;
        const h = avatarCanvas.height;
        actx.imageSmoothingEnabled = false;
        actx.clearRect(0, 0, w, h);

        // Subtle atmospheric backdrop matching role or infection
        if (e.infected) {
            actx.fillStyle = '#241333';
        } else if (e.role === 'leader') {
            actx.fillStyle = '#331d14';
        } else if (e.role === 'soldier') {
            actx.fillStyle = '#1b2430';
        } else {
            actx.fillStyle = '#182421';
        }
        actx.fillRect(0, 0, w, h);

        // Soft radial highlight behind the portrait
        actx.fillStyle = e.role === 'leader' ? 'rgba(255, 209, 102, 0.16)' : 'rgba(255, 255, 255, 0.06)';
        actx.fillRect(6, 6, w - 12, h - 12);

        if (!e.raceDef?.isCivilized && this.creatures.drawAvatar(actx, e, w, h)) return;

        // Pixelated scale factor (smaller bosses zoomed slightly out so they fit cleanly)
        const scale = e.race === RaceId.CRABZILLA ? 1.15 : e.race === RaceId.DRAGON ? 1.85 : e.race === RaceId.GOLEM ? 2.3 : 3.2;
        actx.save();
        actx.translate(Math.round(w / 2), Math.round(h / 2 + (e.race === RaceId.CRABZILLA ? 6 : e.race === RaceId.CRAB ? 4 : 9)));
        actx.scale(scale, scale);
        if (e.raceDef?.isCivilized) {
            actx.restore();
            this.people.drawAvatar(actx, e, ai, w, h);
            return;
        }
        this._drawSingleEntitySprite(actx, e, 0, 0, 0, 0, e.state === EntityState.DEFEND, ai, 0, performance.now() / 1000, true);
        actx.restore();
    }

    /**
     * Legacy fillRect sprite for creatures without an atlas recipe (fallback of the creature sprites
     * and avatars). Civilised people are drawn by js/render/characterSprites.js.
     */
    _drawSingleEntitySprite(ctx, e, wx, wy, bob, step, fighting, ai, lunge, elapsedTime = 0, forceRight = false) {
        const facing = forceRight ? 1 : (e.facing ?? 1);

        ctx.save();
        ctx.translate(wx, wy);
        if (facing < 0) ctx.scale(-1, 1);
        wx = 0;
        wy = 0;

        switch (e.race) {
            case RaceId.SHEEP:
                ctx.fillStyle = '#222222';
                ctx.fillRect(wx - 4, wy - 3 + bob, 8, 6);
                ctx.fillStyle = '#f8f9fa';
                ctx.fillRect(wx - 3, wy - 2 + bob, 6, 4);
                ctx.fillStyle = '#495057';
                ctx.fillRect(wx + 2, wy - 2 + bob, 2, 2);
                break;

            case RaceId.WOLF:
                ctx.fillStyle = '#1a1d20';
                ctx.fillRect(wx - 4, wy - 4 + bob, 9, 6);
                ctx.fillStyle = '#adb5bd';
                ctx.fillRect(wx - 3, wy - 2 + bob, 7, 3);
                ctx.fillStyle = '#495057';
                ctx.fillRect(wx + 2, wy - 3 + bob, 2, 2);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx + 3, wy - 2 + bob, 1, 1);
                break;

            case RaceId.DEMON:
                ctx.fillStyle = '#1a0606';
                ctx.fillRect(wx - 4, wy - 9 + bob, 8, 12);
                ctx.fillStyle = '#e63946';
                ctx.fillRect(wx - 3, wy - 6 + bob, 6, 8);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 4, wy - 9 + bob, 2, 3);
                ctx.fillRect(wx + 2, wy - 9 + bob, 2, 3);
                ctx.fillStyle = '#fff3b0';
                ctx.fillRect(wx - 2, wy - 5 + bob, 1, 1);
                ctx.fillRect(wx + 1, wy - 5 + bob, 1, 1);
                break;

            case RaceId.ZOMBIE:
                ctx.fillStyle = '#141a14';
                ctx.fillRect(wx - 3, wy - 7 + bob, 6, 10);
                ctx.fillStyle = '#386641';
                ctx.fillRect(wx - 2, wy - 2 + bob, 4, 4);
                ctx.fillStyle = '#6a994e';
                ctx.fillRect(wx - 2, wy - 6 + bob, 4, 4);
                ctx.fillRect(wx + 2, wy - 2 + bob, 2, 1);
                break;

            case RaceId.CHICKEN:
                ctx.fillStyle = '#18120e';
                ctx.fillRect(wx - 3, wy - 4 + bob, 6, 6);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 2, wy - 3 + bob, 4, 4);
                ctx.fillStyle = '#e63946';
                ctx.fillRect(wx - 1, wy - 4 + bob, 2, 1);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx + 2, wy - 2 + bob, 2, 1);
                break;

            case RaceId.BEAR:
                ctx.fillStyle = '#18120e';
                ctx.fillRect(wx - 5, wy - 6 + bob, 10, 9);
                ctx.fillStyle = '#6f4e37';
                ctx.fillRect(wx - 4, wy - 5 + bob, 8, 7);
                ctx.fillRect(wx - 4, wy - 6 + bob, 2, 2);
                ctx.fillRect(wx + 2, wy - 6 + bob, 2, 2);
                ctx.fillStyle = '#b08968';
                ctx.fillRect(wx - 1, wy - 3 + bob, 3, 2);
                break;

            case RaceId.CRAB:
                ctx.fillStyle = '#4a0d12';
                ctx.fillRect(wx - 4, wy - 2 + bob, 8, 4);
                ctx.fillStyle = '#ff595e';
                ctx.fillRect(wx - 3, wy - 1 + bob, 6, 2);
                ctx.fillRect(wx - 4, wy - 3 + bob, 2, 2);
                ctx.fillRect(wx + 2, wy - 3 + bob, 2, 2);
                break;

            case RaceId.SKELETON:
                ctx.fillStyle = '#18120e';
                ctx.fillRect(wx - 3, wy - 7 + bob, 6, 10);
                ctx.fillStyle = '#e9ecef';
                ctx.fillRect(wx - 2, wy - 6 + bob, 4, 3);
                ctx.fillRect(wx - 1, wy - 2 + bob, 2, 4);
                ctx.fillStyle = '#18120e';
                ctx.fillRect(wx - 1, wy - 5 + bob, 1, 1);
                ctx.fillRect(wx + 1, wy - 5 + bob, 1, 1);
                break;

            case RaceId.DRAGON: {
                const wing = Math.round(Math.sin(elapsedTime * 9 + e.id) * 3);
                const tail = Math.round(Math.sin(elapsedTime * 6 + e.id) * 2);
                ctx.fillStyle = 'rgba(15, 10, 12, 0.36)';
                ctx.fillRect(wx - 11, wy + 5, 22, 4);
                for (const s of [-1, 1]) {
                    const bx = s < 0 ? -1 : 1;
                    ctx.fillStyle = '#2b050a';
                    ctx.fillRect(wx + bx * 4 - (s < 0 ? 12 : 0), wy - 11 + wing, 12, 3);
                    ctx.fillRect(wx + bx * 5 - (s < 0 ? 13 : 0), wy - 8 + wing, 13, 4);
                    ctx.fillRect(wx + bx * 7 - (s < 0 ? 9 : 0), wy - 4 + wing, 9, 3);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(wx + bx * 5 - (s < 0 ? 10 : 0), wy - 10 + wing, 10, 2);
                    ctx.fillRect(wx + bx * 6 - (s < 0 ? 11 : 0), wy - 7 + wing, 11, 3);
                    ctx.fillStyle = '#d62828';
                    ctx.fillRect(wx + bx * 6 - (s < 0 ? 8 : 0), wy - 9 + wing, 8, 2);
                    ctx.fillStyle = '#ff9f1c';
                    ctx.fillRect(wx + bx * 9 - (s < 0 ? 3 : 0), wy - 11 + wing, 3, 1);
                    ctx.fillStyle = '#4a0408';
                    ctx.fillRect(wx + bx * 10, wy - 9 + wing, 1, 6);
                    ctx.fillRect(wx + bx * 13, wy - 7 + wing, 1, 4);
                }
                ctx.fillStyle = '#3b070e';
                ctx.fillRect(wx - 2 + tail, wy + 1 + bob, 4, 4);
                ctx.fillRect(wx - 1 + tail * 2, wy + 4 + bob, 3, 3);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx + tail * 2, wy + 6 + bob, 2, 2);
                ctx.fillStyle = '#2b050a';
                ctx.fillRect(wx - 6, wy - 10 + bob, 12, 12);
                ctx.fillRect(wx - 4, wy - 14 + bob, 8, 5);
                ctx.fillStyle = '#b5171e';
                ctx.fillRect(wx - 5, wy - 9 + bob, 10, 10);
                ctx.fillStyle = '#e63946';
                ctx.fillRect(wx - 4, wy - 9 + bob, 6, 7);
                ctx.fillStyle = '#f4a261';
                ctx.fillRect(wx - 2, wy - 5 + bob, 4, 6);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 2, wy - 3 + bob, 4, 1);
                ctx.fillRect(wx - 2, wy - 1 + bob, 4, 1);
                ctx.fillStyle = '#b5171e';
                ctx.fillRect(wx - 3, wy - 13 + bob, 6, 4);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 5, wy - 15 + bob, 2, 3);
                ctx.fillRect(wx + 3, wy - 15 + bob, 2, 3);
                ctx.fillStyle = '#fff3b0';
                ctx.fillRect(wx - 2, wy - 12 + bob, 1, 1);
                ctx.fillRect(wx + 1, wy - 12 + bob, 1, 1);
                ctx.fillStyle = '#ff6d00';
                ctx.fillRect(wx - 1, wy - 10 + bob, 2, 1);
                break;
            }

            case RaceId.GOLEM: {
                const glow = Math.sin(elapsedTime * 5 + e.id) > 0 ? '#72efdd' : '#48bfe3';
                ctx.fillStyle = 'rgba(15, 18, 22, 0.38)';
                ctx.fillRect(wx - 10, wy + 4, 20, 4);
                ctx.fillStyle = '#1b2024';
                ctx.fillRect(wx - 11, wy - 8 + step, 5, 11);
                ctx.fillRect(wx + 6, wy - 8 - step, 5, 11);
                ctx.fillStyle = '#5c6770';
                ctx.fillRect(wx - 10, wy - 7 + step, 3, 9);
                ctx.fillRect(wx + 7, wy - 7 - step, 3, 9);
                ctx.fillStyle = '#1b2024';
                ctx.fillRect(wx - 7, wy - 14 + bob, 14, 16);
                ctx.fillStyle = '#6c757d';
                ctx.fillRect(wx - 6, wy - 13 + bob, 12, 14);
                ctx.fillStyle = '#8d99ae';
                ctx.fillRect(wx - 6, wy - 13 + bob, 8, 5);
                ctx.fillStyle = '#2d6a4f';
                ctx.fillRect(wx - 7, wy - 13 + bob, 5, 3);
                ctx.fillStyle = '#52b788';
                ctx.fillRect(wx - 6, wy - 14 + bob, 4, 2);
                ctx.fillStyle = '#ffe066';
                ctx.fillRect(wx - 4, wy - 14 + bob, 1, 1);
                ctx.fillStyle = glow;
                ctx.fillRect(wx - 3, wy - 10 + bob, 2, 1);
                ctx.fillRect(wx + 1, wy - 10 + bob, 2, 1);
                ctx.fillRect(wx - 2, wy - 6 + bob, 4, 4);
                ctx.fillStyle = '#e8f9ff';
                ctx.fillRect(wx - 1, wy - 5 + bob, 2, 2);
                ctx.fillStyle = '#495057';
                ctx.fillRect(wx - 5, wy + 1 + step, 4, 4);
                ctx.fillRect(wx + 1, wy + 1 - step, 4, 4);
                break;
            }

            case RaceId.CRABZILLA: {
                const clawSnap = Math.round(Math.sin(elapsedTime * 5 + e.id) * 1.5);
                const pulse = Math.sin(elapsedTime * 6 + e.id) > 0;
                const magma = pulse ? '#ffd166' : '#ff6d00';
                ctx.fillStyle = 'rgba(18, 6, 8, 0.44)';
                ctx.fillRect(wx - 18, wy + 7, 36, 4);
                ctx.fillRect(wx - 14, wy + 10, 28, 2);
                for (let li = 0; li < 3; li++) {
                    const phase = li % 2 === 0 ? step : -step;
                    const ly = wy + 1 + li * 2;
                    for (const s of [-1, 1]) {
                        const sx = wx + s * (10 + li * 2);
                        ctx.fillStyle = '#330306';
                        ctx.fillRect(sx - (s < 0 ? 5 : 0), ly - 1 + phase, 5, 2);
                        ctx.fillRect(sx + s * 4 - (s < 0 ? 2 : 0), ly + 1 + phase, 3, 5);
                        ctx.fillStyle = '#800f1b';
                        ctx.fillRect(sx - (s < 0 ? 4 : 0), ly + phase, 4, 1);
                        ctx.fillStyle = '#c1121f';
                        ctx.fillRect(sx + s * 4 - (s < 0 ? 1 : 0), ly + 1 + phase, 1, 4);
                    }
                }
                for (const s of [-1, 1]) {
                    const open = s < 0 ? clawSnap : -clawSnap;
                    const cx = wx + s * 15;
                    const cy = wy - 10 + bob + open * 0.5;
                    ctx.fillStyle = '#330306';
                    ctx.fillRect(wx + s * 10 - (s < 0 ? 4 : 0), wy - 4 + bob, 5, 4);
                    ctx.fillStyle = '#a4161a';
                    ctx.fillRect(wx + s * 10 - (s < 0 ? 3 : 0), wy - 3 + bob, 4, 2);
                    ctx.fillStyle = '#2b0205';
                    ctx.fillRect(cx - (s < 0 ? 9 : -1), cy - 6, 8, 12);
                    ctx.fillRect(cx - (s < 0 ? 11 : -2), cy - 4, 9, 8);
                    ctx.fillStyle = '#ba181b';
                    ctx.fillRect(cx - (s < 0 ? 8 : -2), cy - 5, 6, 10);
                    ctx.fillStyle = '#e5383b';
                    ctx.fillRect(cx - (s < 0 ? 9 : -2), cy - 4, 4, 4);
                    ctx.fillStyle = '#1b0204';
                    ctx.fillRect(cx - (s < 0 ? 6 : 0), cy - 1 + (s < 0 ? -1 : 1), 6, 2);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(cx - (s < 0 ? 5 : -1), cy - 2, 1, 1);
                    ctx.fillRect(cx - (s < 0 ? 3 : -3), cy + 1, 1, 1);
                    ctx.fillStyle = '#ff758f';
                    ctx.fillRect(cx - (s < 0 ? 7 : -3), cy - 5, 2, 1);
                }
                ctx.fillStyle = '#240204';
                ctx.fillRect(wx - 9, wy - 14 + bob, 18, 3);
                ctx.fillRect(wx - 12, wy - 11 + bob, 24, 14);
                ctx.fillRect(wx - 10, wy + 2 + bob, 20, 4);
                ctx.fillStyle = '#780000';
                ctx.fillRect(wx - 11, wy - 10 + bob, 22, 12);
                ctx.fillRect(wx - 8, wy - 13 + bob, 16, 3);
                ctx.fillStyle = '#c1121f';
                ctx.fillRect(wx - 9, wy - 11 + bob, 18, 10);
                ctx.fillStyle = '#e63946';
                ctx.fillRect(wx - 8, wy - 11 + bob, 12, 5);
                ctx.fillStyle = '#ff758f';
                ctx.fillRect(wx - 6, wy - 11 + bob, 6, 2);
                ctx.fillStyle = '#f4a261';
                ctx.fillRect(wx - 5, wy - 15 + bob, 2, 2);
                ctx.fillRect(wx - 1, wy - 16 + bob, 2, 3);
                ctx.fillRect(wx + 3, wy - 15 + bob, 2, 2);
                ctx.fillStyle = magma;
                ctx.fillRect(wx - 7, wy - 6 + bob, 3, 1);
                ctx.fillRect(wx - 5, wy - 5 + bob, 2, 2);
                ctx.fillRect(wx + 3, wy - 7 + bob, 2, 2);
                ctx.fillRect(wx + 5, wy - 6 + bob, 3, 1);
                ctx.fillStyle = '#330306';
                ctx.fillRect(wx - 6, wy - 4 + bob, 4, 4);
                ctx.fillRect(wx + 2, wy - 4 + bob, 4, 4);
                ctx.fillStyle = '#ffe066';
                ctx.fillRect(wx - 5, wy - 3 + bob, 3, 2);
                ctx.fillRect(wx + 2, wy - 3 + bob, 3, 2);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 4, wy - 3 + bob, 1, 1);
                ctx.fillRect(wx + 3, wy - 3 + bob, 1, 1);
                ctx.fillStyle = '#240204';
                ctx.fillRect(wx - 4, wy + 1 + bob, 8, 2);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 3, wy + 1 + bob, 1, 1);
                ctx.fillRect(wx, wy + 1 + bob, 1, 1);
                ctx.fillRect(wx + 2, wy + 1 + bob, 1, 1);
                break;
            }

            case RaceId.DEER:
                // 3-layer shaded Woodland Stag with branched antlers & white back spots
                ctx.fillStyle = '#2d1a10'; // sel-out
                ctx.fillRect(wx - 5, wy - 5 + bob, 10, 6);
                ctx.fillRect(wx + 1, wy - 8 + bob, 5, 5);
                ctx.fillRect(wx - 4, wy + 1 + step, 2, 2);
                ctx.fillRect(wx + 1, wy + 1 - step, 2, 2);
                ctx.fillStyle = '#9c6644'; // shadow base
                ctx.fillRect(wx - 4, wy - 4 + bob, 8, 4);
                ctx.fillStyle = '#b8824d'; // lit NW coat
                ctx.fillRect(wx - 4, wy - 4 + bob, 6, 3);
                ctx.fillRect(wx + 2, wy - 7 + bob, 3, 4);
                ctx.fillStyle = '#edd0a3'; // highlight spots
                ctx.fillRect(wx - 3, wy - 3 + bob, 1, 1);
                ctx.fillRect(wx - 1, wy - 3 + bob, 1, 1);
                // Branched antlers
                ctx.fillStyle = '#6b4423';
                ctx.fillRect(wx + 2, wy - 10 + bob, 1, 3);
                ctx.fillRect(wx + 4, wy - 10 + bob, 1, 3);
                ctx.fillStyle = '#e9c46a';
                ctx.fillRect(wx + 1, wy - 10 + bob, 1, 1);
                ctx.fillRect(wx + 5, wy - 11 + bob, 1, 1);
                ctx.fillStyle = '#1b1613';
                ctx.fillRect(wx + 4, wy - 6 + bob, 1, 1);
                break;

            case RaceId.BOAR:
                ctx.fillStyle = '#24120d';
                ctx.fillRect(wx - 5, wy - 4 + bob, 11, 7);
                ctx.fillRect(wx - 4, wy + 2 + step, 2, 2);
                ctx.fillRect(wx + 2, wy + 2 - step, 2, 2);
                ctx.fillStyle = '#5c3420';
                ctx.fillRect(wx - 4, wy - 3 + bob, 9, 5);
                ctx.fillStyle = '#7f4f32'; // lit NW back
                ctx.fillRect(wx - 4, wy - 3 + bob, 7, 3);
                ctx.fillStyle = '#3b2416'; // spiky dorsal bristles
                ctx.fillRect(wx - 2, wy - 5 + bob, 5, 1);
                ctx.fillStyle = '#fff8eb'; // bright tusks
                ctx.fillRect(wx + 4, wy - 1 + bob, 2, 2);
                ctx.fillStyle = '#18120e';
                ctx.fillRect(wx + 3, wy - 2 + bob, 1, 1);
                break;

            case RaceId.FOX: {
                const tailWag = Math.round(Math.sin(elapsedTime * 8 + e.id));
                ctx.fillStyle = '#3d1407';
                ctx.fillRect(wx - 5, wy - 4 + bob, 10, 6);
                ctx.fillRect(wx + 2, wy - 6 + bob, 4, 4);
                ctx.fillRect(wx - 7, wy - 3 + bob + tailWag, 3, 3);
                ctx.fillStyle = '#d9660b';
                ctx.fillRect(wx - 4, wy - 3 + bob, 8, 4);
                ctx.fillStyle = '#f48c06';
                ctx.fillRect(wx - 4, wy - 3 + bob, 6, 3);
                ctx.fillRect(wx + 2, wy - 5 + bob, 3, 3);
                ctx.fillStyle = '#ffd08a';
                ctx.fillRect(wx - 3, wy - 3 + bob, 3, 1);
                ctx.fillStyle = '#ffffff'; // fluffy white tail tip
                ctx.fillRect(wx - 7, wy - 2 + bob + tailWag, 2, 2);
                ctx.fillStyle = '#18120e';
                ctx.fillRect(wx + 4, wy - 4 + bob, 1, 1);
                break;
            }

            case RaceId.RABBIT: {
                const hop = Math.abs(Math.round(Math.sin(elapsedTime * 10 + e.id) * 1.5));
                ctx.fillStyle = '#526478';
                ctx.fillRect(wx - 4, wy - 3 + bob - hop, 8, 6);
                ctx.fillRect(wx - 2, wy - 7 + bob - hop, 2, 4);
                ctx.fillRect(wx + 1, wy - 7 + bob - hop, 2, 4);
                ctx.fillStyle = '#dce6f0';
                ctx.fillRect(wx - 3, wy - 2 + bob - hop, 6, 4);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 3, wy - 2 + bob - hop, 5, 3);
                ctx.fillStyle = '#ff8fab'; // inner pink ears
                ctx.fillRect(wx - 1, wy - 6 + bob - hop, 1, 2);
                ctx.fillRect(wx + 1, wy - 6 + bob - hop, 1, 2);
                ctx.fillStyle = '#e63946';
                ctx.fillRect(wx + 2, wy - 1 + bob - hop, 1, 1);
                break;
            }

            case RaceId.PENGUIN:
                ctx.fillStyle = '#0f172a';
                ctx.fillRect(wx - 4, wy - 6 + bob, 8, 9);
                ctx.fillStyle = '#1e293b';
                ctx.fillRect(wx - 3, wy - 5 + bob, 6, 7);
                ctx.fillStyle = '#e2ecf5'; // shaded belly
                ctx.fillRect(wx - 1, wy - 2 + bob, 3, 4);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx, wy - 2 + bob, 2, 3);
                ctx.fillStyle = '#ff9f1c'; // beak & feet
                ctx.fillRect(wx + 3, wy - 4 + bob, 2, 1);
                ctx.fillRect(wx - 2, wy + 2 + step, 2, 1);
                ctx.fillRect(wx + 1, wy + 2 - step, 2, 1);
                ctx.fillStyle = '#0f172a';
                ctx.fillRect(wx + 2, wy - 4 + bob, 1, 1);
                break;

            case RaceId.SCORPION:
                ctx.fillStyle = '#2d180e';
                ctx.fillRect(wx - 5, wy - 3 + bob, 10, 5);
                ctx.fillRect(wx - 6, wy - 7 + bob, 4, 5);
                ctx.fillStyle = '#9e653a';
                ctx.fillRect(wx - 4, wy - 2 + bob, 8, 3);
                ctx.fillStyle = '#e9b977'; // lit carapace segments
                ctx.fillRect(wx - 3, wy - 2 + bob, 4, 1);
                ctx.fillStyle = '#ffd166'; // glowing venom stinger
                ctx.fillRect(wx - 5, wy - 6 + bob, 2, 4);
                ctx.fillRect(wx - 3, wy - 7 + bob, 2, 2);
                ctx.fillStyle = '#2d180e'; // pincers
                ctx.fillRect(wx + 4, wy - 3 + bob, 2, 2);
                break;

            case RaceId.TURTLE:
                ctx.fillStyle = '#0f2e22';
                ctx.fillRect(wx - 5, wy - 4 + bob, 10, 7);
                ctx.fillStyle = '#1b4332';
                ctx.fillRect(wx - 4, wy - 3 + bob, 8, 5);
                ctx.fillStyle = '#2d6a4f';
                ctx.fillRect(wx - 4, wy - 3 + bob, 6, 4);
                // Hex shell highlight pattern
                ctx.fillStyle = '#74c69d';
                ctx.fillRect(wx - 3, wy - 2 + bob, 2, 2);
                ctx.fillRect(wx, wy - 2 + bob, 2, 2);
                // Head & flipper
                ctx.fillStyle = '#52b788';
                ctx.fillRect(wx + 4, wy - 1 + bob, 3, 2);
                ctx.fillStyle = '#0f2e22';
                ctx.fillRect(wx + 6, wy - 1 + bob, 1, 1);
                break;

            case RaceId.SLIME: {
                const squish = Math.round(Math.sin(elapsedTime * 7 + e.id));
                ctx.fillStyle = '#0a3f5c';
                ctx.fillRect(wx - 5 - (squish > 0 ? 1 : 0), wy - 4 + squish, 10 + (squish > 0 ? 2 : 0), 7 - squish);
                ctx.fillStyle = '#2694bd';
                ctx.fillRect(wx - 4, wy - 3 + squish, 8, 5 - squish);
                ctx.fillStyle = '#48bfe3';
                ctx.fillRect(wx - 4, wy - 3 + squish, 6, 4 - squish);
                ctx.fillStyle = '#c8f7ff';
                ctx.fillRect(wx - 3, wy - 2 + squish, 2, 1);
                ctx.fillStyle = '#0a2233';
                ctx.fillRect(wx - 1, wy - 1 + squish, 1, 1);
                ctx.fillRect(wx + 1, wy - 1 + squish, 1, 1);
                break;
            }

            case RaceId.UNICORN:
                ctx.fillStyle = '#5a6c82'; // cool sel-out
                ctx.fillRect(wx - 6, wy - 6 + bob, 11, 8);
                ctx.fillRect(wx + 1, wy - 9 + bob, 5, 6);
                ctx.fillStyle = '#e2eaf2';
                ctx.fillRect(wx - 5, wy - 5 + bob, 9, 6);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 5, wy - 5 + bob, 7, 4);
                ctx.fillRect(wx + 2, wy - 8 + bob, 3, 5);
                // Golden horn
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx + 4, wy - 12 + bob, 1, 4);
                ctx.fillStyle = '#fff9db';
                ctx.fillRect(wx + 4, wy - 12 + bob, 1, 1);
                // Pastel rainbow mane & tail
                ctx.fillStyle = '#ff8fab';
                ctx.fillRect(wx + 1, wy - 8 + bob, 2, 2);
                ctx.fillStyle = '#72efdd';
                ctx.fillRect(wx + 1, wy - 6 + bob, 1, 2);
                ctx.fillRect(wx - 6, wy - 4 + bob, 2, 3);
                ctx.fillStyle = '#2b3a4a';
                ctx.fillRect(wx + 4, wy - 7 + bob, 1, 1);
                break;

            case RaceId.ENT:
                ctx.fillStyle = '#24150e';
                ctx.fillRect(wx - 7, wy - 13 + bob, 14, 17);
                ctx.fillStyle = '#4a3222';
                ctx.fillRect(wx - 6, wy - 11 + bob, 12, 14);
                ctx.fillStyle = '#6f4e37';
                ctx.fillRect(wx - 5, wy - 10 + bob, 7, 11);
                // 3-tier mossy leaf crown
                ctx.fillStyle = '#102a1d';
                ctx.fillRect(wx - 8, wy - 15 + bob, 16, 6);
                ctx.fillStyle = '#2d9b72';
                ctx.fillRect(wx - 7, wy - 14 + bob, 14, 4);
                ctx.fillStyle = '#74d6a8';
                ctx.fillRect(wx - 6, wy - 14 + bob, 8, 2);
                ctx.fillStyle = '#72efdd'; // glowing forest eyes
                ctx.fillRect(wx - 2, wy - 8 + bob, 1, 1);
                ctx.fillRect(wx + 2, wy - 8 + bob, 1, 1);
                break;

            case RaceId.GRIFFIN: {
                const gw = Math.round(Math.sin(elapsedTime * 11 + e.id) * 2.5);
                ctx.fillStyle = '#331c10';
                ctx.fillRect(wx - 11, wy - 9 + gw, 8, 6);
                ctx.fillRect(wx + 3, wy - 9 + gw, 8, 6);
                ctx.fillRect(wx - 5, wy - 7 + bob, 10, 9);
                ctx.fillStyle = '#6f4e37';
                ctx.fillRect(wx - 10, wy - 8 + gw, 6, 4);
                ctx.fillRect(wx + 4, wy - 8 + gw, 6, 4);
                ctx.fillStyle = '#c99768';
                ctx.fillRect(wx - 4, wy - 6 + bob, 8, 7);
                ctx.fillStyle = '#edd0a3';
                ctx.fillRect(wx - 4, wy - 6 + bob, 6, 4);
                ctx.fillStyle = '#f8f9fa';
                ctx.fillRect(wx + 1, wy - 10 + bob, 4, 5);
                ctx.fillStyle = '#ffd166'; // hooked eagle beak
                ctx.fillRect(wx + 5, wy - 8 + bob, 2, 2);
                ctx.fillStyle = '#1b1613';
                ctx.fillRect(wx + 3, wy - 9 + bob, 1, 1);
                break;
            }

            case RaceId.YETI:
                ctx.fillStyle = '#475e75';
                ctx.fillRect(wx - 7, wy - 12 + bob, 14, 16);
                ctx.fillStyle = '#b9ccde';
                ctx.fillRect(wx - 6, wy - 11 + bob, 12, 14);
                ctx.fillStyle = '#f2f7fc';
                ctx.fillRect(wx - 5, wy - 10 + bob, 9, 11);
                ctx.fillStyle = '#48bfe3'; // glowing ice eyes
                ctx.fillRect(wx - 2, wy - 8 + bob, 2, 1);
                ctx.fillRect(wx + 2, wy - 8 + bob, 2, 1);
                break;

            case RaceId.DIREWOLF:
                ctx.fillStyle = '#0e101c';
                ctx.fillRect(wx - 7, wy - 6 + bob, 14, 9);
                ctx.fillStyle = '#25283d';
                ctx.fillRect(wx - 6, wy - 5 + bob, 12, 7);
                ctx.fillStyle = '#4a4e69';
                ctx.fillRect(wx - 5, wy - 5 + bob, 8, 3);
                ctx.fillStyle = '#c77dff'; // fierce glowing violet eyes
                ctx.fillRect(wx + 3, wy - 4 + bob, 2, 1);
                ctx.fillStyle = '#f8f9fa';
                ctx.fillRect(wx + 5, wy - 2 + bob, 1, 1);
                break;

            case RaceId.WISP: {
                const hover = Math.round(Math.sin(elapsedTime * 5 + e.id) * 2.5);
                const orb = Math.sin(elapsedTime * 4 + e.id) * 4;
                ctx.fillStyle = 'rgba(114, 239, 221, 0.28)';
                ctx.fillRect(wx - 5, wy - 9 + hover, 10, 10);
                ctx.fillStyle = '#48bfe3';
                ctx.fillRect(wx - 3, wy - 7 + hover, 6, 6);
                ctx.fillStyle = '#72efdd';
                ctx.fillRect(wx - 2, wy - 6 + hover, 4, 4);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 1, wy - 5 + hover, 2, 2);
                ctx.fillStyle = '#fff3b0'; // orbiting sparkle
                ctx.fillRect(wx + Math.round(orb), wy - 7 + hover, 1, 1);
                break;
            }

            case RaceId.PHOENIX: {
                const pw = Math.round(Math.sin(elapsedTime * 11 + e.id) * 3);
                const flame = Math.sin(elapsedTime * 14 + e.id) > 0 ? '#fff3b0' : '#ffd166';
                ctx.fillStyle = 'rgba(255, 118, 0, 0.22)';
                ctx.fillRect(wx - 15, wy - 14, 30, 22);
                for (const s of [-1, 1]) {
                    const bx = s < 0 ? -1 : 1;
                    ctx.fillStyle = '#4a0707';
                    ctx.fillRect(wx + bx * 4 - (s < 0 ? 11 : 0), wy - 9 + pw, 11, 5);
                    ctx.fillRect(wx + bx * 7 - (s < 0 ? 9 : 0), wy - 5 + pw, 9, 4);
                    ctx.fillStyle = '#d62828';
                    ctx.fillRect(wx + bx * 5 - (s < 0 ? 9 : 0), wy - 8 + pw, 9, 3);
                    ctx.fillStyle = '#ff9f1c';
                    ctx.fillRect(wx + bx * 5 - (s < 0 ? 7 : 0), wy - 8 + pw, 7, 2);
                    ctx.fillStyle = '#fff3b0';
                    ctx.fillRect(wx + bx * 8 - (s < 0 ? 4 : 0), wy - 7 + pw, 4, 1);
                }
                ctx.fillStyle = '#e63946';
                ctx.fillRect(wx - 4, wy + 1 + bob, 2, 6);
                ctx.fillRect(wx - 1, wy + 1 + bob, 2, 8);
                ctx.fillRect(wx + 2, wy + 1 + bob, 2, 6);
                ctx.fillStyle = flame;
                ctx.fillRect(wx - 1, wy + 3 + bob, 1, 5);
                ctx.fillStyle = '#4a0707';
                ctx.fillRect(wx - 5, wy - 11 + bob, 10, 12);
                ctx.fillStyle = '#ff6d00';
                ctx.fillRect(wx - 4, wy - 10 + bob, 8, 10);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 3, wy - 9 + bob, 5, 6);
                ctx.fillRect(wx - 3, wy - 14 + bob, 2, 3);
                ctx.fillRect(wx, wy - 15 + bob, 2, 4);
                ctx.fillRect(wx + 2, wy - 13 + bob, 2, 2);
                ctx.fillStyle = '#fff8dc';
                ctx.fillRect(wx - 1, wy - 8 + bob, 2, 1);
                break;
            }

            case RaceId.KRAKEN: {
                ctx.fillStyle = 'rgba(232, 249, 255, 0.45)';
                ctx.fillRect(wx - 16, wy + 2, 32, 3);
                ctx.fillRect(wx - 12, wy + 5, 24, 2);
                for (let ti = 0; ti < 6; ti++) {
                    const side = ti < 3 ? -1 : 1;
                    const idx = ti % 3;
                    const sway = Math.round(Math.sin(elapsedTime * 5.2 + e.id + ti * 1.1) * 2.5);
                    const tx = wx + side * (5 + idx * 4);
                    const ty = wy - 1 + idx;
                    ctx.fillStyle = '#19032f';
                    ctx.fillRect(tx - 1, ty, 3, 7);
                    ctx.fillRect(tx - 1 + sway, ty + 5, 3, 4);
                    ctx.fillStyle = '#5a189a';
                    ctx.fillRect(tx, ty + 1, 2, 5);
                    ctx.fillStyle = '#e0aaff';
                    ctx.fillRect(tx, ty + 2, 1, 1);
                    ctx.fillRect(tx + sway, ty + 6, 1, 1);
                }
                ctx.fillStyle = '#19032f';
                ctx.fillRect(wx - 6, wy - 17 + bob, 12, 4);
                ctx.fillRect(wx - 9, wy - 14 + bob, 18, 16);
                ctx.fillStyle = '#5a189a';
                ctx.fillRect(wx - 8, wy - 13 + bob, 16, 14);
                ctx.fillRect(wx - 5, wy - 16 + bob, 10, 3);
                ctx.fillStyle = '#7b2cbf';
                ctx.fillRect(wx - 6, wy - 13 + bob, 11, 10);
                ctx.fillStyle = '#c77dff';
                ctx.fillRect(wx - 5, wy - 14 + bob, 4, 4);
                ctx.fillStyle = '#e0aaff';
                ctx.fillRect(wx - 4, wy - 13 + bob, 2, 2);
                ctx.fillStyle = '#3c096c';
                ctx.fillRect(wx - 11, wy - 10 + bob, 3, 5);
                ctx.fillRect(wx + 8, wy - 10 + bob, 3, 5);
                ctx.fillStyle = '#19032f';
                ctx.fillRect(wx - 5, wy - 5 + bob, 4, 3);
                ctx.fillRect(wx + 1, wy - 5 + bob, 4, 3);
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 4, wy - 4 + bob, 3, 2);
                ctx.fillRect(wx + 1, wy - 4 + bob, 3, 2);
                ctx.fillStyle = '#10002b';
                ctx.fillRect(wx - 3, wy - 4 + bob, 1, 2);
                ctx.fillRect(wx + 2, wy - 4 + bob, 1, 2);
                break;
            }

            case RaceId.SEA_SERPENT: {
                // Undulating 4-coil sea serpent with dark whirlpool warning ring!
                const w1 = Math.round(Math.sin(elapsedTime * 6 + e.id) * 2);
                const w2 = Math.round(Math.sin(elapsedTime * 6 + e.id + 1.6) * 2);
                ctx.fillStyle = 'rgba(8, 32, 54, 0.42)';
                ctx.fillRect(wx - 14, wy + 2, 28, 4);
                ctx.fillStyle = '#023e8a';
                ctx.fillRect(wx - 11, wy - 1 + w1, 6, 4);
                ctx.fillRect(wx - 5, wy - 3 + w2, 6, 5);
                ctx.fillRect(wx + 1, wy - 1 + w1, 6, 4);
                ctx.fillStyle = '#0096c7';
                ctx.fillRect(wx - 10, wy + w1, 4, 2);
                ctx.fillRect(wx - 4, wy - 2 + w2, 4, 3);
                ctx.fillRect(wx + 2, wy + w1, 4, 2);
                // Serpent head & glowing emerald eyes
                ctx.fillStyle = '#023e8a';
                ctx.fillRect(wx + 5, wy - 8 + w2, 6, 8);
                ctx.fillStyle = '#48cae4';
                ctx.fillRect(wx + 6, wy - 7 + w2, 4, 5);
                ctx.fillStyle = '#80ed99';
                ctx.fillRect(wx + 7, wy - 6 + w2, 2, 1);
                ctx.fillRect(wx + 6, wy - 9 + w2, 2, 2); // dorsal crest
                break;
            }

            case RaceId.REEF_SHARK: {
                const tail = Math.round(Math.sin(elapsedTime * 8 + e.id) * 1.5);
                ctx.fillStyle = 'rgba(10, 28, 44, 0.36)';
                ctx.fillRect(wx - 8, wy + 2, 16, 2);
                ctx.fillStyle = '#3d4c54';
                ctx.fillRect(wx - 7, wy - 1, 13, 4);
                ctx.fillStyle = '#5c6b73';
                ctx.fillRect(wx - 6, wy, 11, 2);
                // Iconic menacing dorsal fin breaking water
                ctx.fillStyle = '#2b363c';
                ctx.fillRect(wx - 1, wy - 6, 3, 5);
                ctx.fillStyle = '#8d99ae';
                ctx.fillRect(wx, wy - 5, 1, 4);
                // Tail sweep & eye
                ctx.fillStyle = '#3d4c54';
                ctx.fillRect(wx - 9, wy - 2 + tail, 3, 5);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx + 4, wy, 1, 1);
                break;
            }

            case RaceId.HYDRA: {
                const s1 = Math.round(Math.sin(elapsedTime * 5 + e.id) * 2);
                const s2 = Math.round(Math.sin(elapsedTime * 5 + e.id + 2.1) * 2);
                const s3 = Math.round(Math.sin(elapsedTime * 5 + e.id + 4.2) * 2);
                ctx.fillStyle = 'rgba(10, 22, 16, 0.36)';
                ctx.fillRect(wx - 11, wy + 5, 22, 3);
                ctx.fillStyle = '#081c15';
                ctx.fillRect(wx - 9, wy - 5 + bob, 18, 11);
                ctx.fillRect(wx - 12, wy + 2 + bob, 6, 4);
                ctx.fillStyle = '#1b4332';
                ctx.fillRect(wx - 8, wy - 4 + bob, 16, 9);
                ctx.fillStyle = '#40916c';
                ctx.fillRect(wx - 6, wy - 3 + bob, 10, 4);
                const heads = [
                    { dx: -9, dy: -15 + s1 },
                    { dx: -2, dy: -19 + s2 },
                    { dx: 5,  dy: -15 + s3 },
                ];
                for (const h of heads) {
                    ctx.fillStyle = '#081c15';
                    ctx.fillRect(wx + h.dx, wy + h.dy + 4, 5, 11);
                    ctx.fillRect(wx + h.dx - 1, wy + h.dy, 7, 6);
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(wx + h.dx + 1, wy + h.dy + 4, 3, 10);
                    ctx.fillRect(wx + h.dx, wy + h.dy + 1, 5, 4);
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(wx + h.dx, wy + h.dy + 1, 3, 2);
                    ctx.fillStyle = '#80ed99';
                    ctx.fillRect(wx + h.dx + 1, wy + h.dy + 2, 2, 1);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(wx + h.dx + 1, wy + h.dy + 5, 1, 1);
                    ctx.fillRect(wx + h.dx + 3, wy + h.dy + 5, 1, 1);
                }
                break;
            }

            case RaceId.FROSTWYRM: {
                const fw = Math.round(Math.sin(elapsedTime * 10 + e.id) * 3);
                ctx.fillStyle = 'rgba(144, 224, 239, 0.25)';
                ctx.fillRect(wx - 15, wy - 13, 30, 20);
                for (const s of [-1, 1]) {
                    const bx = s < 0 ? -1 : 1;
                    ctx.fillStyle = '#052c4d';
                    ctx.fillRect(wx + bx * 5 - (s < 0 ? 11 : 0), wy - 10 + fw, 11, 5);
                    ctx.fillStyle = '#0077b6';
                    ctx.fillRect(wx + bx * 6 - (s < 0 ? 9 : 0), wy - 9 + fw, 9, 3);
                    ctx.fillStyle = '#90e0ef';
                    ctx.fillRect(wx + bx * 7 - (s < 0 ? 6 : 0), wy - 8 + fw, 6, 2);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(wx + bx * 11 - (s < 0 ? 2 : 0), wy - 10 + fw, 2, 1);
                }
                ctx.fillStyle = '#052c4d';
                ctx.fillRect(wx - 6, wy - 12 + bob, 12, 14);
                ctx.fillStyle = '#0096c7';
                ctx.fillRect(wx - 5, wy - 11 + bob, 10, 12);
                ctx.fillStyle = '#48cae4';
                ctx.fillRect(wx - 4, wy - 11 + bob, 6, 8);
                ctx.fillStyle = '#caf0f8';
                ctx.fillRect(wx - 2, wy - 6 + bob, 4, 6);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 5, wy - 15 + bob, 2, 3);
                ctx.fillRect(wx + 3, wy - 15 + bob, 2, 3);
                ctx.fillRect(wx - 2, wy - 10 + bob, 1, 1);
                ctx.fillRect(wx + 1, wy - 10 + bob, 1, 1);
                break;
            }
        }

        ctx.restore();
    }

    _drawGrid(ctx) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts));
        const endX = Math.min(this.world.width, Math.ceil(bounds.right / ts));
        const startY = Math.max(0, Math.floor(bounds.top / ts));
        const endY = Math.min(this.world.height, Math.ceil(bounds.bottom / ts));

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1 / this.camera.zoom;
        ctx.beginPath();
        for (let x = startX; x <= endX; x++) {
            const wx = x * ts;
            ctx.moveTo(wx, startY * ts);
            ctx.lineTo(wx, endY * ts);
        }
        for (let y = startY; y <= endY; y++) {
            const wy = y * ts;
            ctx.moveTo(startX * ts, wy);
            ctx.lineTo(endX * ts, wy);
        }
        ctx.stroke();
    }

    _drawBrushCursor(ctx, cx, cy, brushSize, activeTool, ts) {
        const lw = Math.max(1.5 / this.camera.zoom, 0.75);

        if (activeTool === 'inspect' || brushSize <= 1) {
            ctx.strokeStyle = '#ffd166';
            ctx.lineWidth = lw;
            ctx.strokeRect(cx * ts, cy * ts, ts, ts);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.strokeRect(cx * ts - lw, cy * ts - lw, ts + lw * 2, ts + lw * 2);
            return;
        }

        const r = Math.floor(brushSize / 2);
        const rSq = (r + 0.35) * (r + 0.35);
        ctx.fillStyle = 'rgba(255, 243, 176, 0.18)';
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.85)';
        ctx.lineWidth = lw;

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy <= rSq) {
                    const tx = cx + dx;
                    const ty = cy + dy;
                    if (!this.world.inBounds(tx, ty)) continue;
                    ctx.fillRect(tx * ts, ty * ts, ts, ts);
                }
            }
        }
        ctx.beginPath();
        ctx.arc((cx + 0.5) * ts, (cy + 0.5) * ts, (r + 0.5) * ts, 0, Math.PI * 2);
        ctx.stroke();
    }
}
