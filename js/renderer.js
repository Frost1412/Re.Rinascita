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
import { TEX, TEXTURE_VARIANTS, DECO_NAMES, kindForTile, composeTile, cliffFace, decoSprite, familyOf, shoreDistance, shoreOverhang, OVERHANG_DEPTH } from './art/terrainPainter.js';
import { waterGlints, coarseGlint, coarseStroke, surfOffset, surfRing, SURF_FRAMES, SURF_ALPHA, GLINT_H, lavaCrackPixels, lavaGlowAlpha } from './render/waterAnim.js';
import { toCanvas } from './art/spriteCompiler.js';
import { terrainRedrawSet, tileLayers, BakeQueue } from './render/terrainBake.js';
import { darknessAt } from './dayClock.js';
import { updateVisual, isWalking } from './render/motion.js';
import { WorldPass, footprintSortY } from './render/worldPass.js';
import { PeopleRenderer } from './render/characterSprites.js';
import { CreatureSprites, vesselHalfLength } from './render/creatureSprites.js';

/** Terrain cache chunk size in tiles (16 tiles = 512 px canvases at TERRAIN_RES). */
const TERRAIN_CHUNK_TILES = 16;
/** Terrain chunk canvases hold 2 px per world unit: one 32px terrain texel per canvas pixel. */
const TERRAIN_RES = 2;
/** Per-frame time budget (ms) for draining queued off-screen chunk bakes after a full redraw. */
const BAKE_BUDGET_MS = 4;
/** Max ground-decoration shift from its centred spot, in texels. */
const DECO_JITTER = 6;
const WILDFLOWER_KINDS = DECO_NAMES.filter((n) => n.startsWith('flower_')).length;
const bakeClock = () => performance.now();

/** Below this effective zoom, creature / vessel sprites (32px art at 0.5) use the half-size LOD. */
const CREATURE_LOD_ZOOM = 1;
/**
 * Effective zoom (zoom x dpr) from which the detailed water animation (half-unit glints) runs: below it
 * a half-unit stroke is under 0.75 device px (a faint smear) while the pass would touch most of the
 * world, so zoomed-out water gets the coarse pass instead (sparse device-pixel glints + the surf strips).
 */
const WATER_DETAIL_ZOOM = 1.5;
/** Torches lit at once in view (each is a light in the light map). */
const MAX_TORCHES = 28;
/** Surf strip cell (px): a 32x32 frame plus a transparent 1-px border, so smoothed sampling never bleeds frames. */
const SURF_CELL = TEX + 2;
const isWaterKind = (k) => { const f = familyOf(k); return f === 'deep' || f === 'shallow'; };
/** Packs r, g, b into a Uint32 RGBA pixel in platform byte order. */
const packRGB = (() => {
    const b = new Uint8ClampedArray(4);
    const u = new Uint32Array(b.buffer);
    return (r, g, bl) => { b[0] = r; b[1] = g; b[2] = bl; b[3] = 255; return u[0]; };
})();
/** Earth bank under a south-facing shore, by land family (sand, snow, anything else). */
const BANK_RGB = { sand: [0x9e, 0x74, 0x30], snow: [0x7c, 0x96, 0xad], other: [0x3a, 0x4a, 0x2c] };
/** The bank's lowest texel: bank colour under a rgba(15, 18, 24, 0.26) shadow. */
const BANK_SHADOW = [15, 18, 24, 0.26];
/** Lava glow colour (the thermal halo) and crack-pulse colours (hot seam, molten core). */
const LAVA_GLOW_RGB = [255, 110, 20];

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
        this._torches = [];
        this._entCount = 0;
        this.people = new PeopleRenderer(); // civilised people: procedural layered sprites
        this.buildingSprites = new BuildingSprites(this.atlas); // procedural per-race building sprites
        this.roads = new RoadLayer(world); // village roads as paved tiles, cached per village
        this.KIND_VESSEL = this.pass.register('vessel', (ctx, s) => this._drawVessel(ctx, s));
        this.KIND_ENTITY = this.pass.register('entity', (ctx, rec) => this._drawEntityBody(ctx, rec));
        // fire flames from the VFX layer, y-sorted with what stands in front of / behind the fire
        this._flameVfx = null;
        this.KIND_FLAME = this.pass.register('vfxFlame', (ctx, ref, x, y, a) => this._flameVfx?.drawFlame(ctx, x, y, a));
        this.creatures = new CreatureSprites(this.atlas);
    }

    /**
     * Darkness 0..1 over the world, from the simulation's own day clock (dayClock.js), so that night
     * falls when citizens go to bed. simAlpha: fraction of the next tick already elapsed.
     */
    getNightFactor(simAlpha = 0) {
        return darknessAt((this.world?.tickCount ?? 0) + simAlpha);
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
        const R = TERRAIN_RES;
        this.chunkCols = Math.ceil(w.width / C);
        this.chunkRows = Math.ceil(w.height / C);
        this.terrainChunks = [];
        for (let cy = 0; cy < this.chunkRows; cy++) {
            for (let cx = 0; cx < this.chunkCols; cx++) {
                const tx0 = cx * C, ty0 = cy * C;
                const tw = Math.min(C, w.width - tx0), th = Math.min(C, w.height - ty0);
                const px = tx0 * ts, py = ty0 * ts;
                const canvas = document.createElement('canvas');
                canvas.width = tw * ts * R;
                canvas.height = th * ts * R;
                const ctx = canvas.getContext('2d', { alpha: false });
                if (ctx) {
                    ctx.imageSmoothingEnabled = false;
                    // World-unit coordinates at 2x: tile layers draw at absolute world positions.
                    ctx.setTransform(R, 0, 0, R, -px * R, -py * R);
                }
                this.terrainChunks.push({ canvas, ctx, px, py, tx0, ty0, tw, th });
            }
        }
        // composeTile output (one tile, reused) and the chunk staging image: composed pixels are
        // staged here and flushed with one putImageData per chunk per frame
        this._tilePx = new Uint8ClampedArray(TEX * TEX * 4);
        this._tilePx32 = new Uint32Array(this._tilePx.buffer);
        this._stage = new ImageData(C * TEX, C * TEX);
        this._stage32 = new Uint32Array(this._stage.data.buffer);
        this._decoCanvases = new Map();
        this._cliffCanvases = new Map();
        this._kindOf = (t) => kindForTile(t, this.world.getEffectiveSeason(t));
        // Shore surf: per tile, the surf strip of its land coverage (null = no land overlay / not water),
        // set at bake time; strips are shared by (land masks, seed)
        this._surfOf = new Array(w.width * w.height).fill(null);
        this._surfStrips = new Map();
        // Land-over-water bank pixels per (land layers, seed), baked into water tiles under the shoreline
        this._overhangs = new Map();
        // Lava: per tile, its glow + crack-pulse strip (lava tiles and tiles a lava overlay reaches), by
        // (variant, seed, lava mask)
        this._lavaOf = new Array(w.width * w.height).fill(null);
        this._lavaStrips = new Map();
        this.bakeQueue = new BakeQueue((i) => this._chunkDistance(i));
    }

    /** Squared distance from the camera centre to a chunk's centre (bake priority). */
    _chunkDistance(i) {
        const ch = this.terrainChunks[i];
        const ts = this.world.tileSize;
        const dx = ch.px + (ch.tw * ts) / 2 - this.camera.x;
        const dy = ch.py + (ch.th * ts) / 2 - this.camera.y;
        return dx * dx + dy * dy;
    }

    /** Chunk column / row range overlapping the camera view. */
    _visibleChunkRange() {
        const b = this.camera.getVisibleBounds();
        const span = TERRAIN_CHUNK_TILES * this.world.tileSize;
        return {
            c0: Math.max(0, Math.floor(b.left / span)), c1: Math.min(this.chunkCols - 1, Math.floor(b.right / span)),
            r0: Math.max(0, Math.floor(b.top / span)), r1: Math.min(this.chunkRows - 1, Math.floor(b.bottom / span)),
        };
    }

    /** Draws the visible terrain chunks (world-space transform already applied); bakes any still queued. */
    _drawTerrainChunks(ctx) {
        const { c0, c1, r0, r1 } = this._visibleChunkRange();
        // chunks hold TERRAIN_RES texels per world unit: minified whenever zoom x dpr < TERRAIN_RES
        const smooth = this.camera.zoom * (this.dpr || 1) < TERRAIN_RES;
        ctx.imageSmoothingEnabled = smooth;
        if (smooth) ctx.imageSmoothingQuality = 'medium';
        // at fractional device positions a chunk's edge pixels are only partly covered (geometry
        // antialiasing, smoothing on or off): stretch each chunk one device pixel right / down so the
        // next chunk's edge lands on opaque terrain instead of letting a seam line show through
        const ov = 1 / (this.camera.zoom * (this.dpr || 1));
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const i = r * this.chunkCols + c;
                if (this.bakeQueue.delete(i)) this._bakeChunk(i);
                const ch = this.terrainChunks[i];
                ctx.drawImage(ch.canvas, ch.px, ch.py, ch.canvas.width / TERRAIN_RES + ov, ch.canvas.height / TERRAIN_RES + ov);
            }
        }
        ctx.imageSmoothingEnabled = false;
    }

    _syncTerrainBuffer() {
        const w = this.world;

        if (w.needsFullRedraw) {
            // Visible chunks now; the rest are queued and drained nearest-first a few ms per frame
            const { c0, c1, r0, r1 } = this._visibleChunkRange();
            for (let i = 0; i < this.terrainChunks.length; i++) {
                const c = i % this.chunkCols, r = (i - c) / this.chunkCols;
                if (c >= c0 && c <= c1 && r >= r0 && r <= r1) {
                    this.bakeQueue.delete(i);
                    this._bakeChunk(i);
                } else {
                    this.bakeQueue.push(i);
                }
            }
            w.clearDirty();
            this.roads.clear();
            return;
        }

        if (w.dirtyTiles.size > 0) {
            for (const tile of w.dirtyTiles) this.roads.markTile(tile.x, tile.y);
            this._redrawTiles(terrainRedrawSet(w, w.dirtyTiles));
            w.clearDirty();
        }
        this.bakeQueue.drain(BAKE_BUDGET_MS, bakeClock, (i) => this._bakeChunk(i));
    }

    _bakeChunk(i) {
        const ch = this.terrainChunks[i];
        this._bakeRegion(ch, ch.tx0, ch.ty0, ch.tx0 + ch.tw - 1, ch.ty0 + ch.th - 1);
    }

    /**
     * Re-bakes a set of tiles. Per on-screen chunk, every tile in the bounding box of the chunk's tiles
     * is re-composed and its layers redrawn: the single putImageData of that box overwrites them all.
     * Off-screen chunks are queued for a budgeted full bake instead; chunks already queued are skipped
     * (they read the current tiles when baked).
     */
    _redrawTiles(tiles) {
        const C = TERRAIN_CHUNK_TILES;
        const boxes = new Map();
        for (const t of tiles) {
            const i = Math.floor(t.y / C) * this.chunkCols + Math.floor(t.x / C);
            if (this.bakeQueue.has(i)) continue;
            const b = boxes.get(i);
            if (!b) boxes.set(i, [t.x, t.y, t.x, t.y]);
            else {
                if (t.x < b[0]) b[0] = t.x;
                if (t.y < b[1]) b[1] = t.y;
                if (t.x > b[2]) b[2] = t.x;
                if (t.y > b[3]) b[3] = t.y;
            }
        }
        if (boxes.size === 0) return;
        const { c0, c1, r0, r1 } = this._visibleChunkRange();
        for (const [i, b] of boxes) {
            const c = i % this.chunkCols, r = (i - c) / this.chunkCols;
            if (c >= c0 && c <= c1 && r >= r0 && r <= r1) this._bakeRegion(this.terrainChunks[i], b[0], b[1], b[2], b[3]);
            else this.bakeQueue.push(i);
        }
    }

    /**
     * Bakes tiles [x0..x1] x [y0..y1] (all inside one chunk): composes each into the staging image,
     * puts the box once, then draws every tile's ctx layers. putImageData overwrites whatever is
     * under it, so all pixels go in before any layer; layers stay inside their own tile.
     */
    _bakeRegion(ch, x0, y0, x1, y1) {
        const ctx = ch.ctx;
        if (!ctx) return;
        const tiles = this.world.tiles;
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) this._stageTile(tiles[y][x], x - ch.tx0, y - ch.ty0);
        }
        const lx = (x0 - ch.tx0) * TEX, ly = (y0 - ch.ty0) * TEX;
        ctx.putImageData(this._stage, 0, 0, lx, ly, (x1 - x0 + 1) * TEX, (y1 - y0 + 1) * TEX);
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) this._drawTileLayers(ctx, tiles[y][x]);
        }
    }

    /** Composes a tile (texture + transition overlays + foam) into the staging image at local (lx, ly). */
    _stageTile(tile, lx, ly) {
        const variant = Math.floor(SeededRandom.hash2D(tile.x, tile.y, 17) * TEXTURE_VARIANTS);
        // composeTile reads seed & 3: the 0..1 hash scaled to the four mask wobbles
        const seed = Math.floor(SeededRandom.hash2D(tile.x, tile.y, 91) * 4);
        // a cliff face is a straight ledge: no overlay band crosses it (from the plateau tile above
        // onto this tile, or from below into this tile's own face)
        const selfCliff = this._cliffHeight(tile) > 0;
        const ignore = (i, n) => (i === 7 || i <= 1 ? this._cliffHeight(n) > 0 : i >= 3 && i <= 5 && selfCliff);
        const kind = this._kindOf(tile);
        const layers = tileLayers(this.world, tile, this._kindOf, ignore);
        composeTile(kind, variant, layers, seed, this._tilePx);
        const ti = tile.y * this.world.width + tile.x;
        this._lavaOf[ti] = this._lavaStrip(kind, layers, variant, seed);
        if (isWaterKind(kind)) {
            this._surfOf[ti] = this._surfStrip(layers, seed);
            this._applyOverhang(layers, seed);
        } else {
            this._surfOf[ti] = null;
        }
        const src = this._tilePx32, dst = this._stage32, SW = this._stage.width;
        let d = ly * TEX * SW + lx * TEX;
        for (let s = 0; s < TEX * TEX; s += TEX, d += SW) {
            for (let k = 0; k < TEX; k++) dst[d + k] = src[s + k];
        }
    }

    /**
     * Surf strip of a water tile's land coverage: SURF_FRAMES 32x32 frames side by side, frame k = the
     * 1-texel surf line k texels out from the land composeTile painted (surfRing over shoreDistance).
     * Shared by every tile with the same land masks and seed; null when the tile has no land layer.
     */
    _surfStrip(layers, seed) {
        let masks = null;
        for (let l = 0; l < layers.length; l++) {
            if (isWaterKind(layers[l].kind)) continue;
            (masks || (masks = [])).push(layers[l].mask);
        }
        if (!masks) return null;
        masks.sort((a, b) => a - b);
        const key = `${seed & 3}:${masks.join(',')}`;
        let strip = this._surfStrips.get(key);
        if (strip !== undefined) return strip;
        // the baked bank under south-facing shores counts as land: surf runs out from below it
        const bank = shoreOverhang(masks.map((mask) => ({ kind: 'sand', mask })), seed).idx;
        const dist = shoreDistance(masks, seed, bank);
        const canvas = document.createElement('canvas');
        canvas.width = SURF_FRAMES * SURF_CELL;
        canvas.height = SURF_CELL;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const img = ctx.createImageData(canvas.width, canvas.height);
            for (let k = 0; k < SURF_FRAMES; k++) {
                const ring = surfRing(dist, k * 0.5);
                const a = Math.round(SURF_ALPHA[k] * 255);
                for (let n = 0; n < ring.length; n++) {
                    const i = ring[n];
                    const o = (((i >> 5) + 1) * canvas.width + k * SURF_CELL + 1 + (i & 31)) * 4;
                    img.data[o] = 232; img.data[o + 1] = 249; img.data[o + 2] = 255; img.data[o + 3] = a;
                }
            }
            ctx.putImageData(img, 0, 0);
        }
        strip = ctx ? canvas : null;
        this._surfStrips.set(key, strip);
        return strip;
    }

    /**
     * Land-over-water overhang: paints the earth bank (shoreOverhang) into the composed water tile in
     * this._tilePx, under every south-facing stretch of its organic shoreline. Bank colour follows the
     * land layer above (sand / snow / other); the lowest texel is shadowed.
     */
    _applyOverhang(layers, seed) {
        let land = null;
        for (let l = 0; l < layers.length; l++) if (!isWaterKind(layers[l].kind)) (land || (land = [])).push(layers[l]);
        if (!land) return;
        const key = `${seed & 3}:${land.map((L) => `${L.kind}/${L.mask}`).join(',')}`;
        let o = this._overhangs.get(key);
        if (!o) {
            const { idx, k, src } = shoreOverhang(land, seed);
            const col = new Uint32Array(idx.length);
            for (let n = 0; n < idx.length; n++) {
                const f = familyOf(land[src[n]].kind);
                const c = BANK_RGB[f === 'sand' || f === 'snow' ? f : 'other'];
                const t = k[n] === OVERHANG_DEPTH ? BANK_SHADOW[3] : 0;
                col[n] = packRGB(c[0] + (BANK_SHADOW[0] - c[0]) * t, c[1] + (BANK_SHADOW[1] - c[1]) * t, c[2] + (BANK_SHADOW[2] - c[2]) * t);
            }
            o = { idx, col };
            this._overhangs.set(key, o);
        }
        const px = this._tilePx32;
        for (let n = 0; n < o.idx.length; n++) px[o.idx[n]] = o.col[n];
    }

    /**
     * Lava glow + crack-pulse strip of a tile (two 32x32 cells, 1-px borders), or null without lava:
     * cell 0 = the thermal glow over the lava coverage, fading out over 3 texels past its organic edge;
     * cell 1 = the composed tile's molten seams, on lava-covered pixels only. Reads this._tilePx (the
     * just-composed tile), whose lava pixels depend only on (variant, seed, lava mask): the cache key.
     */
    _lavaStrip(kind, layers, variant, seed) {
        let mask = -1;
        if (kind !== 'lava') {
            for (let l = 0; l < layers.length; l++) if (layers[l].kind === 'lava') mask = layers[l].mask;
            if (mask < 0) return null;
        }
        const key = `${variant}:${seed & 3}:${mask}`;
        let strip = this._lavaStrips.get(key);
        if (strip !== undefined) return strip;
        const dist = mask < 0 ? new Uint8Array(TEX * TEX) : shoreDistance([mask], seed);
        const glow = lavaGlowAlpha(dist);
        const { core, hot } = lavaCrackPixels(this._tilePx, dist);
        const canvas = document.createElement('canvas');
        canvas.width = 2 * SURF_CELL;
        canvas.height = SURF_CELL;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const img = ctx.createImageData(canvas.width, canvas.height);
            const d = img.data;
            const at = (cell, i) => (((i >> 5) + 1) * canvas.width + cell * SURF_CELL + 1 + (i & 31)) * 4;
            for (let i = 0; i < TEX * TEX; i++) {
                if (!glow[i]) continue;
                const o = at(0, i);
                d[o] = LAVA_GLOW_RGB[0]; d[o + 1] = LAVA_GLOW_RGB[1]; d[o + 2] = LAVA_GLOW_RGB[2]; d[o + 3] = glow[i];
            }
            for (const i of hot) { const o = at(1, i); d[o] = 0xff; d[o + 1] = 0xe0; d[o + 2] = 0x66; d[o + 3] = 255; }
            for (const i of core) { const o = at(1, i); d[o] = 0xff; d[o + 1] = 0xfb; d[o + 2] = 0xe6; d[o + 3] = 255; }
            ctx.putImageData(img, 0, 0);
        }
        strip = ctx ? canvas : null;
        this._lavaStrips.set(key, strip);
        return strip;
    }

    /**
     * A tile's ctx-drawn layers over its composed pixels, all inside its own 16x16 world box:
     * relief, paved road, ground decoration, resource, stilts, zone tint.
     */
    _drawTileLayers(ctx, tile) {
        const w = this.world;
        const ts = w.tileSize;
        const px = tile.x * ts;
        const py = tile.y * ts;

        if (tile.isLand()) this._drawRelief(ctx, tile, px, py);

        // Paved tiles (sim-built boulevards, mountain passes): auto-connecting road tiles, surface by
        // paving tier (1 dirt, 2 cobblestone, 3 flagstone) — the same tiles as the village road layer
        if (tile.paved > 0 && tile.isLand()) {
            const pv = (t) => Boolean(t && t.paved > 0 && t.isLand());
            const mask = (pv(w.getTile(tile.x, tile.y - 1)) ? 1 : 0) | (pv(w.getTile(tile.x + 1, tile.y)) ? 2 : 0)
                | (pv(w.getTile(tile.x, tile.y + 1)) ? 4 : 0) | (pv(w.getTile(tile.x - 1, tile.y)) ? 8 : 0);
            ctx.drawImage(roadTileCanvas(roadStyle(tile.paved), 'human', mask), px, py, ts, ts);
        }

        const deco = this._groundDecoName(tile);
        if (deco) {
            this._drawDeco(ctx, deco, px, py, SeededRandom.hash2D(tile.x, tile.y, 433), SeededRandom.hash2D(tile.x, tile.y, 577));
        }

        // Resource clusters (guarded against biome mismatch)
        const res = tile.resource;
        const isLandRes = res === 'gold' || res === 'iron' || res === 'crystal' || res === 'berry' || res === 'herb' || res === 'wheat';
        const isWaterRes = res === 'fish' || res === 'pearl' || res === 'kelp';
        if ((isLandRes && !tile.isWater()) || (isWaterRes && !tile.isLand())) {
            if (!tile.isBurning) this._drawDeco(ctx, `res_${res}`, px, py);
        }

        // Coastal wooden pilings (stilts) supporting structures over shallow water
        if (tile.hasStilts && tile.type === TileType.SHALLOW_WATER) this._drawDeco(ctx, 'stilts', px, py);

        // Village territory soft tint overlay
        if (this.showZones && tile.zoneOwner !== null) {
            ctx.fillStyle = ZONE_COLORS[tile.zoneOwner % ZONE_COLORS.length];
            ctx.fillRect(px, py, ts, ts);
        }
    }

    /**
     * 2.5D relief of a land tile: lit rim along N/W drops to a same-kind neighbour, a stratified cliff
     * face where a mountain / snow plateau drops to the south, else a land-over-water south overhang.
     * 0.5-unit precision.
     */
    _drawRelief(ctx, tile, px, py) {
        const w = this.world;
        const ts = w.tileSize;
        const U = 1 / TERRAIN_RES;
        const e = tile.elevation;
        const up = w.getTile(tile.x, tile.y - 1);
        const left = w.getTile(tile.x - 1, tile.y);
        const kind = this._kindOf(tile);
        const cliff = this._cliffHeight(tile);
        // lit rim along a drop to a neighbour of the same kind only: anywhere else an overlay band
        // (wavy, with its own shade rim) already draws the edge, and a straight line would contradict it
        const drop = (n) => n && this._kindOf(n) === kind && n.elevation + 0.08 < e;
        if (drop(up)) {
            ctx.fillStyle = 'rgba(255, 248, 220, 0.22)';
            ctx.fillRect(px, py, ts, U);
        }
        if (drop(left)) {
            ctx.fillStyle = 'rgba(255, 248, 220, 0.14)';
            ctx.fillRect(px, py, U, ts);
        }

        // (the land-over-water overhang is baked into the water tile below, under its organic shoreline:
        // see _applyOverhang)
        if (cliff) ctx.drawImage(this._cliffCanvas(kind, cliff), px, py + ts - cliff * U, ts, cliff * U);
    }

    /** Cliff face height in texels under a mountain / snow plateau whose south neighbour drops below it, else 0. */
    _cliffHeight(tile) {
        const plateau = tile.type === TileType.MOUNTAIN ? 0.68 : tile.type === TileType.SNOW ? 0.81 : -1;
        if (plateau < 0) return 0;
        const down = this.world.getTile(tile.x, tile.y + 1);
        return down && down.elevation < plateau ? (tile.type === TileType.SNOW ? 8 : 10) : 0;
    }

    /** Ground decoration for a tile (the 16px renderer's hash thresholds), or null. */
    _groundDecoName(tile) {
        const x = tile.x, y = tile.y;
        switch (tile.type) {
            case TileType.SAND:
                if (SeededRandom.hash2D(x, y, 389) > 0.96) return 'starfish';
                if (SeededRandom.hash2D(x, y, 211) > 0.91) return 'seashell';
                return null;
            case TileType.GRASS: {
                if (SeededRandom.hash2D(x, y, 389) > 0.85) {
                    const sn = this.world.getEffectiveSeason(tile);
                    if (sn === 'winter') return 'snowdrift';
                    if (sn === 'autumn') return 'leaves';
                    return `flower_${Math.floor(SeededRandom.hash2D(x, y, 17) * WILDFLOWER_KINDS)}`;
                }
                return SeededRandom.hash2D(x, y, 91) > 0.935 ? 'stone' : null;
            }
            case TileType.FOREST:
                if (SeededRandom.hash2D(x, y, 389) > 0.92) return 'toadstool';
                if (SeededRandom.hash2D(x, y, 211) > 0.86) return 'fern';
                return null;
            default:
                return null;
        }
    }

    /**
     * Draws a decoSprite (anchor = tile top-left). With jitter hashes jx, jy in 0..1 it is shifted by
     * up to DECO_JITTER texels, never past the tile box, so a neighbour's re-put cannot clip it.
     */
    _drawDeco(ctx, name, px, py, jx = -1, jy = -1) {
        let d = this._decoCanvases.get(name);
        if (!d) {
            const s = decoSprite(name);
            d = { canvas: toCanvas(s), s };
            this._decoCanvases.set(name, d);
        }
        const s = d.s;
        const shift = (h, a, size) => {
            if (h < 0) return 0;
            const lo = Math.max(a, -DECO_JITTER), hi = Math.min(TEX - size + a, DECO_JITTER);
            return lo + Math.floor(h * (hi - lo + 1));
        };
        const U = 1 / TERRAIN_RES;
        const ox = shift(jx, s.ax, s.w) - s.ax, oy = shift(jy, s.ay, s.h) - s.ay;
        ctx.drawImage(d.canvas, px + ox * U, py + oy * U, s.w * U, s.h * U);
    }

    _cliffCanvas(kind, h) {
        const key = `${kind}|${h}`;
        let c = this._cliffCanvases.get(key);
        if (!c) {
            c = toCanvas({ w: TEX, h, data: cliffFace(kind, h) });
            this._cliffCanvases.set(key, c);
        }
        return c;
    }

    render(elapsedTime, uiState, ai = null, vfx = null) {
        this.aiRef = ai;
        this._syncTerrainBuffer();

        const ctx = this.ctx;
        const cam = this.camera;
        const ts = this.world.tileSize;
        const simAlpha = uiState?.simAlpha ?? 0;
        const nightFactor = this.getNightFactor(simAlpha);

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

        // 2. Animated water waves, lava glow & fire flames (flames come from the VFX layer when it can draw
        //    its flame sprites: they are then y-sorted in the world pass; otherwise the legacy fire blocks)
        this._vfxFlames = !!(vfx && vfx.collectFlames && vfx.canDrawFlames);
        this._flameVfx = this._vfxFlames ? vfx : null;
        this._drawAnimatedOverlays(ctx, elapsedTime);

        // 3. Ground layer: village borders, roads (under everything that stands up), then VFX ground
        //    decals (scorch marks, craters, cracks, splats, footprints, magic circles)
        if (ai) {
            if (this.showZones) {
                this._drawVillageBorders(ctx, ai);
            }
            this.roads.draw(ctx, ai.villages, cam.getVisibleBounds(), ts);
        }
        if (vfx && vfx.renderGround) vfx.renderGround(ctx);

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
        if (this._vfxFlames) vfx.collectFlames(pass, this.KIND_FLAME);
        pass.flush(ctx);
        const layered = !!(vfx && vfx.renderLight);
        if (ai && !layered) {
            this._drawCaptureRings(ctx, ai);
            this._drawEntityOverlays(ctx);
            if (this.showZones) this._drawVillageLabels(ctx, ai);
            else this._labelRects = null;
        } else {
            this._labelRects = null;
        }

        // 5. VFX base pass: flames, particles, lightning, meteors, shockwaves, weather (rain, snow, leaves)
        if (vfx) {
            vfx.avoidRects = this._labelRects || null;
            vfx.render(ctx, nightFactor, true);
        }

        // 6. Drifting cloud shadows (weather-aware from the VFX layer) & tiny ambient gliding birds
        if (vfx && vfx.renderClouds) vfx.renderClouds(ctx);
        else this._drawCloudShadows(ctx, elapsedTime);
        this._drawBirds(ctx, elapsedTime);

        // 7. Night light map (multiplied over the scene: dark blue night, lit windows, fires, magic), then
        //    the additive VFX glow; UI-like overlays and fireflies come after so the night does not dim them
        let litByVfx = false;
        if (layered) {
            vfx.torches = this._torches;
            litByVfx = vfx.renderLight(ctx, nightFactor) === true;
            vfx.renderGlow?.(ctx, nightFactor);
            if (ai) {
                this._drawCaptureRings(ctx, ai);
                this._drawEntityOverlays(ctx);
                if (this.showZones) this._drawVillageLabels(ctx, ai);
            }
        }
        this._drawMotes(ctx, elapsedTime, nightFactor);
        if (layered) vfx.renderOverlay?.(ctx);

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
        if (nightFactor > 0.02 && !litByVfx) {
            ctx.fillStyle = `rgba(12, 24, 52, ${(nightFactor * 0.24).toFixed(3)})`;
            ctx.fillRect(0, 0, cam.viewWidth, cam.viewHeight);
        }

        // 11. Additive VFX light over the tint (fire, magic, lightning glow brighter at night), then the
        //     screen pass: colour grade, night vignette, full-screen flash (lightning, meteor impact, nuke)
        if (vfx) {
            if (vfx.renderGlow && !layered) {
                ctx.save();
                ctx.translate(cam.viewWidth * 0.5 + sx, cam.viewHeight * 0.5 + sy);
                ctx.scale(cam.zoom, cam.zoom);
                ctx.translate(-cam.x, -cam.y);
                vfx.renderGlow(ctx, nightFactor);
                ctx.restore();
            }
            vfx.renderScreen?.(ctx, cam.viewWidth, cam.viewHeight);
        }
    }

    /**
     * Collects the handcrafted pixel landmarks across ALL biomes into the world pass
     * (atlas sprites from js/art/sprites/nature.js, 32px PixelGrid recipes at scale 0.5):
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
        // 32px art (scale 0.5): same half-size LOD rule as creatures (zoom × dpr)
        const lod = this._spriteLod();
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
                // Gentle wind sway on canopy, -1/0/+1 sprite px (trunk stays anchored!)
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

    /**
     * Per-frame water / lava / fire animation over the baked terrain, visible tiles only, no per-tile
     * allocation: crest glints (frame tables), shore surf (cached strips that follow the
     * organic shoreline the bake drew), lava crust cracks + ember bubbles, fire, on the 0.5-unit grid.
     */
    _drawAnimatedOverlays(ctx, elapsedTime) {
        const world = this.world;
        const ts = world.tileSize;
        const W = world.width;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts));
        const endX = Math.min(W - 1, Math.ceil(bounds.right / ts));
        const startY = Math.max(0, Math.floor(bounds.top / ts));
        const endY = Math.min(world.height - 1, Math.ceil(bounds.bottom / ts));
        const blood = world.laws.bloodEffects;
        // half-unit strokes fade to sub-pixel smears when zoomed out: there the water keeps moving with a
        // coarse pass instead (a sparse share of tiles lights a device-pixel crest stroke; shores breathe)
        const zd = this.camera.zoom * (this.dpr || 1);
        const detail = zd >= WATER_DETAIL_ZOOM;
        const coarse = detail ? null : coarseStroke(zd);
        const surfOf = this._surfOf;
        const lavaOf = this._lavaOf;
        const lavaGlow = 0.14 + 0.08 * Math.sin(elapsedTime * 3.2);
        // surf / lava strips are 2 texels per world unit, like the terrain chunks: smooth when minified
        ctx.imageSmoothingEnabled = zd < TERRAIN_RES;
        const GLINT = 'rgba(220, 248, 255, 0.38)';
        ctx.fillStyle = GLINT;

        for (let y = startY; y <= endY; y++) {
            const row = world.tiles[y];
            for (let x = startX; x <= endX; x++) {
                const tile = row[x];
                if (tile.blood > 0 && blood) {
                    ctx.fillStyle = tile.blood >= 3 ? 'rgba(110, 12, 22, 0.72)' : tile.blood === 2 ? 'rgba(145, 20, 30, 0.56)' : 'rgba(165, 28, 38, 0.38)';
                    ctx.fillRect(x * ts + 4, y * ts + 8, 4 + tile.blood * 2, 2 + (tile.blood >= 2 ? 2 : 0));
                    ctx.fillStyle = GLINT;
                }
                const lava = lavaOf[y * W + x];
                if (lava) {
                    // thermal glow over the lava coverage only (each tile inside its own box: no overlap),
                    // then its molten seams brightening in a pulse that ripples across the flow
                    ctx.globalAlpha = lavaGlow;
                    ctx.drawImage(lava, 1, 1, TEX, TEX, x * ts, y * ts, ts, ts);
                    ctx.globalAlpha = 0.55 * (0.5 + 0.5 * Math.sin(elapsedTime * 3.2 + x * 0.9 + y * 1.3));
                    ctx.drawImage(lava, SURF_CELL + 1, 1, TEX, TEX, x * ts, y * ts, ts, ts);
                    ctx.globalAlpha = 1;
                }
                if (tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER) {
                    const px = x * ts, py = y * ts;
                    const strip = surfOf[y * W + x];
                    if (strip) {
                        // shore tile: the breathing surf line, never over its land pixels; no glints
                        const k = surfOffset(x, y, elapsedTime) * 2;
                        ctx.drawImage(strip, k * SURF_CELL + 1, 1, TEX, TEX, px, py, ts, ts);
                    } else if (coarse) {
                        const g = coarseGlint(x, y, elapsedTime);
                        if (g) ctx.fillRect(px + g.dx, py + g.dy, g.w > coarse.w ? g.w : coarse.w, coarse.h);
                    } else {
                        const g = waterGlints(x, y, elapsedTime);
                        for (let n = 0; n < g.length; n++) ctx.fillRect(px + g[n].dx, py + g[n].dy, g[n].w, GLINT_H);
                    }
                } else if (tile.type === TileType.ASH && (x * 11 + y * 5) % 9 === 0) {
                    // Subtle drifting wisp of smoke off charred ash ground
                    const rise = (elapsedTime * 8 + x * 3 + y * 7) % 12;
                    ctx.fillStyle = 'rgb(180, 180, 190)';
                    ctx.globalAlpha = 0.22 * (1 - rise / 12);
                    ctx.fillRect(x * ts + 7 + Math.round(Math.sin(rise * 0.6)), y * ts + 8 - rise, 2, 2);
                    ctx.globalAlpha = 1;
                    ctx.fillStyle = GLINT;
                }
            }
        }
        ctx.imageSmoothingEnabled = false;

        if (world.lavaTiles.size > 0) {
            for (const tile of world.lavaTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                // Occasional rising ember bubble: a 1-unit glow with a half-unit hot core
                if ((tile.x * 3 + tile.y * 11) % 3 === 0) {
                    const lift = (elapsedTime * 10 + tile.x * 5 + tile.y) % 10;
                    const bx = tile.x * ts + 6.5 + Math.round(Math.sin(lift) * 2) * 0.5;
                    const by = tile.y * ts + 6 - Math.round(lift * 2) * 0.5;
                    ctx.globalAlpha = 0.85 * (1 - lift / 10);
                    ctx.fillStyle = '#ffe066';
                    ctx.fillRect(bx, by, 1, 1);
                    ctx.fillStyle = '#fff8dc';
                    ctx.fillRect(bx, by, 0.5, 0.5);
                }
            }
            ctx.globalAlpha = 1;
        }

        if (world.burningTiles.size > 0 && !this._vfxFlames) {
            const flicker = Math.floor(elapsedTime * 12);
            for (const tile of world.burningTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                const px = tile.x * ts;
                const py = tile.y * ts;
                const f = tile.x * 3 + tile.y * 5 + flicker;
                const j = ((f % 5) - 2) * 0.5; // -1..1 in half units

                ctx.fillStyle = PALETTE.SCORCHED;
                ctx.fillRect(px + 2, py + 10, 12, 5);
                ctx.fillStyle = PALETTE.FIRE_OUTER;
                ctx.fillRect(px + 3, py + 4 + j, 10, 9 - j);
                // flickering half-unit tongue tips above the outer flame
                ctx.fillRect(px + 4.5 + (f % 2) * 0.5, py + 2.5 + j, 0.5, 1.5);
                ctx.fillRect(px + 10.5 - (f % 3) * 0.5, py + 3 + j, 0.5, 1);
                ctx.fillStyle = PALETTE.FIRE_MID;
                ctx.fillRect(px + 5, py + 5 + j, 6, 7 - j);
                ctx.fillRect(px + 7.5, py + 4 + j, 1, 1);
                ctx.fillStyle = PALETTE.FIRE_CORE;
                ctx.fillRect(px + 6, py + 8, 4, 4);
                ctx.fillRect(px + 7 + (f % 2) * 0.5, py + 7.5, 1.5, 0.5);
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
        if (this.camera.zoom < 0.42) {
            this._labelRects = null;
            return;
        }
        const ts = this.world.tileSize;
        const rects = this._labelRects || (this._labelRects = []);
        rects.length = 0;
        const labelLift = this.camera.zoom >= 1.5 ? 22 : 16;
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            ctx.globalAlpha = 0.96;
            ctx.font = '700 11px "Be Vietnam Pro", ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'center';
            const label = `${v.name} (${v.population})`;
            const ly = v.centerY * ts - labelLift;
            const lx = (v.centerX + 0.5) * ts;
            const tw = ctx.measureText(label).width;
            const bx = lx - tw * 0.5 - 5;
            const by = ly - 10;
            const bw = tw + 10;
            const bh = 14;
            rects.push({ x0: bx, y0: by, x1: bx + bw, y1: by + bh });
            ctx.fillStyle = 'rgba(8, 16, 24, 0.68)';
            ctx.fillRect(bx, by, bw, bh);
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

        const simNow = (ai.aiTick ?? 0) + (uiState?.simAlpha ?? 0);
        const dark = this.getNightFactor(uiState?.simAlpha ?? 0) > 0.2;
        const torches = this._torches;
        torches.length = 0;
        const people = this.people;
        people.beginFrame(this, pass, recs, this._entCount, elapsedTime);
        for (let i = 0; i < ai.entities.length; i++) {
            const e = ai.entities[i];
            if (e.onVesselId != null) continue; // Physically aboard a ship! (handles both null & undefined safely)
            updateVisual(e, simNow);
            const wx = e.visualX * ts;
            const wy = e.visualY * ts;
            if (wx < bounds.left - ts || wx > bounds.right + ts || wy < bounds.top - ts || wy > bounds.bottom + ts) {
                continue;
            }
            const civilized = e.raceDef?.isCivilized;
            // Asleep or eating indoors: nobody to draw, only the snoring over the roof.
            if (civilized && e.memory?.indoors && !isWalking(e) && e.isAlive()) {
                people.noteIndoors(pass, e, wx, wy, ts, elapsedTime);
                continue;
            }
            if (civilized && !e.isAlive()) {
                people.noteDeath(e, elapsedTime);
                continue;
            }
            let rec = recs[n];
            if (!rec) rec = recs[n] = { e: null, wx: 0, wy: 0, bob: 0, lift: 0, pentry: null };
            rec.e = e;
            n++;
            if (civilized) {
                // Night watch, rulers and one walker in three light their way.
                if (dark && torches.length < MAX_TORCHES * 2 && isWalking(e) && (e.role === 'soldier' || e.role === 'leader' || e.id % 3 === 0) && !e.isChild()) {
                    torches.push(wx, wy);
                    people.queueTorch(pass, e, wx, wy, elapsedTime);
                }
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
        const isMoving = isWalking(e);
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
