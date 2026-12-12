/**
 * WorldBox-Grade Pixel-Art Renderer for RE.Rinascita.
 * Eliminates repetitive per-tile grid noise in favor of:
 * - Seamless contiguous biomes (ocean bathymetry, wet-sand beaches, smooth meadows,
 *   sculpted cliffside mountain plateaus, glacial snow ridges, glowing lava pools)
 * - Frustum-culled Y-sorted organic foliage pass (tall pines, broad oaks, berry bushes)
 *   for lush, natural woodlands with breathing room and soft cast shadows
 * - Distinct dark-outlined multi-pixel sprites for all 8 races/creatures
 *   (Human, Elf, Dwarf, Orc, Sheep, Wolf, Demon, Zombie) with Leader crowns & combat glints
 * - Crisp multi-part outlined buildings with waving flags & warm glowing night windows
 * - Drifting cloud shadows & subtle World Age + Day/Night atmospheric lighting
 */

import { PALETTE, TileType, ZONE_COLORS } from './config.js';
import { SeededRandom } from './noise.js';
import { BUILDING_DEFS, BuildingType } from './building.js';
import { RaceId } from './race.js';
import { EntityState } from './entity.js';

const WILDFLOWER_COLORS = ['#ffe066', '#fff8e1', '#ffadad', '#a0c4ff'];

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
            { x: 160, y: 200, w: 220, h: 92, speed: 12 },
            { x: 760, y: 460, w: 270, h: 112, speed: 9 },
            { x: 1320, y: 270, w: 195, h: 82, speed: 14 },
            { x: 480, y: 1180, w: 290, h: 122, speed: 8 },
            { x: 1180, y: 1380, w: 235, h: 96, speed: 11 },
        ];

        // Offscreen buffer holding the smooth seamless terrain base
        this.bufferCanvas = document.createElement('canvas');
        this.bufferCanvas.width = world.pixelWidth;
        this.bufferCanvas.height = world.pixelHeight;
        this.bufferCtx = this.bufferCanvas.getContext('2d', { alpha: false });
        this.bufferCtx.imageSmoothingEnabled = false;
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

    _syncTerrainBuffer() {
        const w = this.world;

        if (w.needsFullRedraw) {
            for (let y = 0; y < w.height; y++) {
                for (let x = 0; x < w.width; x++) {
                    this._drawBaseTile(w.tiles[y][x]);
                }
            }
            w.clearDirty();
            return;
        }

        if (w.dirtyTiles.size > 0) {
            for (const tile of w.dirtyTiles) {
                this._drawBaseTile(tile);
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
     * Draws a smooth, contiguous auto-tiled terrain base (zero repetitive box noise).
     * Trees & protruding boulders are drawn in a separate Y-sorted overlapping pass!
     */
    _drawBaseTile(tile) {
        const ctx = this.bufferCtx;
        const ts = this.world.tileSize;
        const px = tile.x * ts;
        const py = tile.y * ts;
        const h1 = SeededRandom.hash2D(tile.x, tile.y, 17);
        const h2 = SeededRandom.hash2D(tile.x, tile.y, 91);
        const h3 = SeededRandom.hash2D(tile.x, tile.y, 211);

        const up = this.world.getTile(tile.x, tile.y - 1);
        const down = this.world.getTile(tile.x, tile.y + 1);
        const left = this.world.getTile(tile.x - 1, tile.y);
        const right = this.world.getTile(tile.x + 1, tile.y);

        switch (tile.type) {
            case TileType.DEEP_WATER: {
                // Smooth abyssal depth bands blending seamlessly into background
                ctx.fillStyle = tile.elevation < 0.17 ? '#132a38' : tile.elevation < 0.23 ? '#173446' : '#1b3f54';
                ctx.fillRect(px, py, ts, ts);
                // Sparse gentle swell lines
                if (h1 > 0.86) {
                    ctx.fillStyle = 'rgba(130, 195, 230, 0.16)';
                    ctx.fillRect(px + 2, py + Math.floor(h2 * 10), 8, 2);
                }
                break;
            }

            case TileType.SHALLOW_WATER: {
                ctx.fillStyle = tile.elevation < 0.30 ? '#24668c' : '#2d7ea8';
                ctx.fillRect(px, py, ts, ts);
                // Crisp coastal surf foam hugging land edges
                ctx.fillStyle = '#b4e4f7';
                if (up && up.isLand()) ctx.fillRect(px, py, ts, 2);
                if (down && down.isLand()) ctx.fillRect(px, py + ts - 2, ts, 2);
                if (left && left.isLand()) ctx.fillRect(px, py, 2, ts);
                if (right && right.isLand()) ctx.fillRect(px + ts - 2, py, 2, ts);
                break;
            }

            case TileType.SAND: {
                // Clean sunlit golden sand without harsh pixel checker
                ctx.fillStyle = h1 > 0.6 ? '#edd17c' : '#e6c467';
                ctx.fillRect(px, py, ts, ts);
                // Occasional tiny pebble or shell
                if (h2 > 0.88) {
                    ctx.fillStyle = '#c9a148';
                    ctx.fillRect(px + Math.floor(h1 * 12), py + Math.floor(h3 * 12), 2, 2);
                }
                // Warm wet-sand rim where beach touches water
                ctx.fillStyle = '#c99c47';
                if (up && up.isWater()) ctx.fillRect(px, py, ts, 2);
                if (down && down.isWater()) ctx.fillRect(px, py + ts - 2, ts, 2);
                if (left && left.isWater()) ctx.fillRect(px, py, 2, ts);
                if (right && right.isWater()) ctx.fillRect(px + ts - 2, py, 2, ts);
                break;
            }

            case TileType.GRASS: {
                // Smooth lush meadow tones
                ctx.fillStyle = tile.moisture > 0.6 ? '#3f966a' : h1 > 0.55 ? '#52ad76' : '#49a16f';
                ctx.fillRect(px, py, ts, ts);
                // Sparse wildflower clusters (clean, breathing room)
                if (h3 > 0.90) {
                    ctx.fillStyle = WILDFLOWER_COLORS[Math.floor(h1 * WILDFLOWER_COLORS.length)];
                    const fx = px + 4 + Math.floor(h2 * 8);
                    const fy = py + 4 + Math.floor(h1 * 8);
                    ctx.fillRect(fx, fy, 2, 2);
                } else if (h2 > 0.86 && tile.vegetation > 0.35) {
                    ctx.fillStyle = '#6fd199';
                    ctx.fillRect(px + 6, py + 7, 1, 3);
                    ctx.fillRect(px + 8, py + 6, 1, 4);
                }
                // Soft elevation edge lip overhanging sand or water
                ctx.fillStyle = '#2d6e4e';
                if (down && (down.type === TileType.SAND || down.isWater())) ctx.fillRect(px, py + ts - 2, ts, 2);
                if (right && (right.type === TileType.SAND || right.isWater())) ctx.fillRect(px + ts - 2, py, 2, ts);
                break;
            }

            case TileType.FOREST: {
                // Lush continuous woodland moss floor (trees drawn in Y-sorted overlapping pass!)
                ctx.fillStyle = h1 > 0.5 ? '#2d6e4e' : '#327856';
                ctx.fillRect(px, py, ts, ts);
                if (h2 > 0.72) {
                    ctx.fillStyle = '#245c41';
                    ctx.fillRect(px + Math.floor(h1 * 8), py + Math.floor(h3 * 8), 6, 5);
                }
                // Soft lip facing lower sand/water
                ctx.fillStyle = '#1e4d37';
                if (down && (down.type === TileType.SAND || down.isWater())) ctx.fillRect(px, py + ts - 2, ts, 2);
                break;
            }

            case TileType.MOUNTAIN: {
                // Contiguous sculpted rocky plateau (no ugly grey Tetris grid!)
                ctx.fillStyle = tile.elevation > 0.75 ? '#7c858e' : '#6b747d';
                ctx.fillRect(px, py, ts, ts);
                // Sunlit NW ridge edge ONLY when bordering lower terrain
                ctx.fillStyle = '#9aa3ac';
                if (up && up.elevation < 0.68) ctx.fillRect(px, py, ts, 3);
                if (left && left.elevation < 0.68) ctx.fillRect(px, py, 2, ts);
                // Dramatic dark cliff face ONLY on southern/eastern drop-offs
                ctx.fillStyle = '#40474e';
                if (down && down.elevation < 0.68) ctx.fillRect(px, py + ts - 5, ts, 5);
                if (right && right.elevation < 0.68) ctx.fillRect(px + ts - 3, py, 3, ts);
                // Subtle rock crack or gold ore glint
                if (h3 > 0.90) {
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 6, py + 7, 2, 2);
                } else if (h1 > 0.85) {
                    ctx.fillStyle = '#535a61';
                    ctx.fillRect(px + 4, py + 8, 6, 2);
                }
                break;
            }

            case TileType.SNOW: {
                ctx.fillStyle = h1 > 0.5 ? '#edf3f8' : '#e2ecf3';
                ctx.fillRect(px, py, ts, ts);
                ctx.fillStyle = '#b9cfe0';
                if (down && down.elevation < 0.81) ctx.fillRect(px, py + ts - 4, ts, 4);
                if (right && right.elevation < 0.81) ctx.fillRect(px + ts - 2, py, 2, ts);
                if (h3 > 0.85) {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(px + 4, py + 4, 5, 3);
                }
                break;
            }

            case TileType.LAVA: {
                ctx.fillStyle = '#7a1f09';
                ctx.fillRect(px, py, ts, ts);
                ctx.fillStyle = '#d9480f';
                ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
                ctx.fillStyle = '#ff7b00';
                if (h1 > 0.35) ctx.fillRect(px + 3, py + 3, 10, 9);
                break;
            }

            case TileType.ASH: {
                ctx.fillStyle = h1 > 0.5 ? '#484344' : '#403b3c';
                ctx.fillRect(px, py, ts, ts);
                if (h2 > 0.84) {
                    ctx.fillStyle = '#e85d04';
                    ctx.fillRect(px + Math.floor(h1 * 10) + 2, py + 6, 2, 2);
                } else if (h3 > 0.8) {
                    ctx.fillStyle = '#2c2829';
                    ctx.fillRect(px + 4, py + 8, 6, 2);
                }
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
        this._syncTerrainBuffer();

        const ctx = this.ctx;
        const cam = this.camera;
        const ts = this.world.tileSize;
        const nightFactor = this.getNightFactor(elapsedTime);

        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.imageSmoothingEnabled = false;
        // Seamless deep abyssal ocean backdrop matching DEEP_WATER edges
        ctx.fillStyle = '#132a38';
        ctx.fillRect(0, 0, cam.viewWidth, cam.viewHeight);

        ctx.save();
        const sx = vfx ? vfx.shakeX : 0;
        const sy = vfx ? vfx.shakeY : 0;
        ctx.translate(cam.viewWidth * 0.5 + sx, cam.viewHeight * 0.5 + sy);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.x, -cam.y);

        // 1. Smooth offscreen terrain base
        ctx.drawImage(this.bufferCanvas, 0, 0);

        // Subtle world border frame
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = Math.max(1 / cam.zoom, 1);
        ctx.strokeRect(0, 0, this.world.pixelWidth, this.world.pixelHeight);

        // 2. Animated water waves, lava glow & active fire
        this._drawAnimatedOverlays(ctx, elapsedTime);

        // 3. Organic clustered Forest trees & shrubs (NO grid noise!)
        this._drawOrganicTrees(ctx);

        // 4. Village borders, outlined buildings & distinct race sprites
        if (ai) {
            if (this.showZones) {
                this._drawVillageBorders(ctx, ai);
            }
            this._drawBuildings(ctx, ai, elapsedTime, nightFactor);
            this._drawEntities(ctx, ai);
        }

        // 5. Drifting soft pixel cloud shadows
        this._drawCloudShadows(ctx, elapsedTime);

        // 6. VFX particles, lightning bolts, meteors & shockwaves
        if (vfx) {
            vfx.render(ctx);
        }

        // 7. Optional coordinate grid
        if (this.showGrid && cam.zoom >= 0.65) {
            this._drawGrid(ctx);
        }

        // 8. Hover brush cursor preview
        if (uiState.hoverTile && this.world.inBounds(uiState.hoverTile.x, uiState.hoverTile.y)) {
            this._drawBrushCursor(ctx, uiState.hoverTile.x, uiState.hoverTile.y, uiState.brushSize, uiState.activeTool, ts);
        }

        ctx.restore();

        // 9. World Age + subtle Day/Night atmospheric tint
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
     * Draws natural, spacious woodland trees in Y-order ONLY on ~42% of forest tiles
     * so forests look like rich hand-placed groves with clearings instead of noisy dots!
     */
    _drawOrganicTrees(ctx) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts) - 1);
        const endX = Math.min(this.world.width - 1, Math.ceil(bounds.right / ts) + 1);
        const startY = Math.max(0, Math.floor(bounds.top / ts) - 1);
        const endY = Math.min(this.world.height - 1, Math.ceil(bounds.bottom / ts) + 1);

        for (let y = startY; y <= endY; y++) {
            for (let x = startX; x <= endX; x++) {
                const tile = this.world.tiles[y][x];
                if (tile.type !== TileType.FOREST || tile.isBurning) continue;

                const h = SeededRandom.hash2D(x, y, 509);
                if (h < 0.56) continue; // Keep lush mossy clearings between trees!

                const h2 = SeededRandom.hash2D(x, y, 719);
                const cx = x * ts + 8 + Math.round((h2 - 0.5) * 8);
                const cy = y * ts + 10 + Math.round((h - 0.78) * 8);

                // Soft oval tree shadow
                ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
                ctx.fillRect(cx - 7, cy + 2, 14, 4);

                if (h > 0.77) {
                    // Tall Majestic Pine Tree
                    ctx.fillStyle = '#5c3d28';
                    ctx.fillRect(cx - 2, cy - 2, 4, 6);
                    // Outline
                    ctx.fillStyle = '#11291e';
                    ctx.fillRect(cx - 7, cy - 6, 14, 6);
                    ctx.fillRect(cx - 5, cy - 11, 10, 6);
                    ctx.fillRect(cx - 3, cy - 16, 6, 6);
                    // Canopy fill
                    ctx.fillStyle = '#1d543b';
                    ctx.fillRect(cx - 6, cy - 5, 12, 4);
                    ctx.fillRect(cx - 4, cy - 10, 8, 5);
                    ctx.fillRect(cx - 2, cy - 15, 4, 5);
                    // Sunlit NW highlight
                    ctx.fillStyle = '#3f966a';
                    ctx.fillRect(cx - 5, cy - 5, 5, 2);
                    ctx.fillRect(cx - 3, cy - 10, 4, 3);
                    ctx.fillStyle = '#6fd199';
                    ctx.fillRect(cx - 1, cy - 14, 2, 2);
                } else {
                    // Broad Round Oak Tree
                    ctx.fillStyle = '#5c3d28';
                    ctx.fillRect(cx - 2, cy - 1, 4, 5);
                    // Outline
                    ctx.fillStyle = '#11291e';
                    ctx.fillRect(cx - 8, cy - 11, 16, 10);
                    ctx.fillRect(cx - 6, cy - 14, 12, 14);
                    // Rich crown
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(cx - 7, cy - 10, 14, 8);
                    ctx.fillRect(cx - 5, cy - 13, 10, 12);
                    // Sunlit top-left puff
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(cx - 6, cy - 11, 7, 5);
                    ctx.fillStyle = '#84e0b1';
                    ctx.fillRect(cx - 4, cy - 12, 3, 2);
                }
            }
        }
    }

    _drawCloudShadows(ctx, elapsedTime) {
        const w = this.world.pixelWidth;
        ctx.fillStyle = 'rgba(8, 22, 32, 0.12)';
        for (let i = 0; i < this.clouds.length; i++) {
            const c = this.clouds[i];
            const x = ((c.x + elapsedTime * c.speed) % (w + c.w)) - c.w;
            ctx.fillRect(Math.floor(x), c.y + 12, c.w, c.h - 24);
            ctx.fillRect(Math.floor(x) + 24, c.y, c.w - 48, c.h);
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
        ctx.fillStyle = 'rgba(220, 245, 255, 0.28)';
        for (let y = startY; y <= endY; y++) {
            for (let x = startX; x <= endX; x++) {
                const tile = this.world.tiles[y][x];
                if (tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER) {
                    if ((x * 7 + y * 13 + shimmerStep) % 29 === 0) {
                        ctx.fillRect(x * ts + 3, y * ts + 6, 5, 2);
                    }
                }
            }
        }

        if (this.world.lavaTiles.size > 0) {
            const pulse = Math.floor(elapsedTime * 5);
            for (const tile of this.world.lavaTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                const px = tile.x * ts;
                const py = tile.y * ts;
                const offset = (tile.x * 5 + tile.y * 7 + pulse) % 4;
                ctx.fillStyle = offset < 2 ? '#fff3b0' : '#ff9f1c';
                ctx.fillRect(px + 3 + offset, py + 5 + (offset % 2) * 3, 4, 3);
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

        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            ctx.strokeStyle = v.color;
            ctx.globalAlpha = 0.85;
            ctx.lineWidth = lineW;
            ctx.beginPath();

            for (const key of v.tiles) {
                const [tx, ty] = key.split(',').map(Number);
                const px = tx * ts;
                const py = ty * ts;
                if (this.world.getTile(tx, ty - 1)?.zoneOwner !== v.id) {
                    ctx.moveTo(px, py);
                    ctx.lineTo(px + ts, py);
                }
                if (this.world.getTile(tx, ty + 1)?.zoneOwner !== v.id) {
                    ctx.moveTo(px, py + ts);
                    ctx.lineTo(px + ts, py + ts);
                }
                if (this.world.getTile(tx - 1, ty)?.zoneOwner !== v.id) {
                    ctx.moveTo(px, py);
                    ctx.lineTo(px, py + ts);
                }
                if (this.world.getTile(tx + 1, ty)?.zoneOwner !== v.id) {
                    ctx.moveTo(px + ts, py);
                    ctx.lineTo(px + ts, py + ts);
                }
            }
            ctx.stroke();

            if (this.camera.zoom >= 0.55) {
                ctx.globalAlpha = 0.94;
                ctx.font = '700 10px Inter, ui-sans-serif, sans-serif';
                ctx.textAlign = 'center';
                const label = `${v.name} (${v.population})`;
                ctx.fillStyle = 'rgba(0,0,0,0.75)';
                ctx.fillText(label, (v.centerX + 0.5) * ts + 1, v.centerY * ts - 6);
                ctx.fillStyle = v.isAtWar() ? '#ff7b7b' : '#fff3b0';
                ctx.fillText(label, (v.centerX + 0.5) * ts, v.centerY * ts - 7);
            }
        }
        ctx.globalAlpha = 1;
    }

    _drawBuildings(ctx, ai, elapsedTime, nightFactor) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const wave = Math.sin(elapsedTime * 6) > 0 ? 1 : 0;
        const winColor = nightFactor > 0.2 ? '#ffe066' : '#3a2a1e';

        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            for (let j = 0; j < v.buildings.length; j++) {
                const b = v.buildings[j];
                const px = b.x * ts;
                const py = b.y * ts;
                if (px + ts < bounds.left || px > bounds.right || py + ts < bounds.top || py > bounds.bottom) {
                    continue;
                }
                const def = BUILDING_DEFS[b.type];

                ctx.save();
                if (!b.constructed) ctx.globalAlpha = 0.58;

                ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
                ctx.fillRect(px + 1, py + 13, 14, 3);

                switch (b.type) {
                    case BuildingType.TOWN_HALL:
                        ctx.fillStyle = '#1b1613';
                        ctx.fillRect(px, py + 4, 16, 11);
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 1, py + 5, 14, 9);
                        ctx.fillStyle = '#1b1613';
                        ctx.fillRect(px - 1, py + 1, 18, 5);
                        ctx.fillStyle = v.color;
                        ctx.fillRect(px, py + 2, 16, 3);
                        ctx.fillRect(px + 3, py - 1, 10, 3);
                        ctx.fillStyle = winColor;
                        ctx.fillRect(px + 3, py + 7, 2, 2);
                        ctx.fillRect(px + 11, py + 7, 2, 2);
                        ctx.fillStyle = '#2b1d12';
                        ctx.fillRect(px + 6, py + 9, 4, 5);
                        ctx.fillStyle = '#f4ead2';
                        ctx.fillRect(px + 7, py - 6, 1, 5);
                        ctx.fillStyle = v.color;
                        ctx.fillRect(px + 8, py - 6 + wave, 4, 2);
                        break;

                    case BuildingType.HOUSE:
                        ctx.fillStyle = '#1b1613';
                        ctx.fillRect(px + 2, py + 6, 12, 8);
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 3, py + 7, 10, 6);
                        ctx.fillStyle = '#1b1613';
                        ctx.fillRect(px + 1, py + 3, 14, 5);
                        ctx.fillStyle = def.roofColor;
                        ctx.fillRect(px + 2, py + 4, 12, 3);
                        ctx.fillStyle = '#6c757d';
                        ctx.fillRect(px + 10, py + 1, 2, 3);
                        ctx.fillStyle = winColor;
                        ctx.fillRect(px + 4, py + 8, 2, 2);
                        ctx.fillStyle = '#3a2a1e';
                        ctx.fillRect(px + 8, py + 9, 2, 4);
                        break;

                    case BuildingType.FARM:
                        ctx.fillStyle = '#5c3d28';
                        ctx.fillRect(px + 1, py + 2, 14, 12);
                        ctx.fillStyle = '#7f5539';
                        ctx.fillRect(px + 2, py + 3, 12, 10);
                        ctx.fillStyle = '#e9c46a';
                        ctx.fillRect(px + 2, py + 4, 12, 2);
                        ctx.fillRect(px + 2, py + 8, 12, 2);
                        ctx.fillRect(px + 2, py + 11, 12, 2);
                        break;

                    case BuildingType.WATCHTOWER:
                        ctx.fillStyle = '#1b1613';
                        ctx.fillRect(px + 3, py + 2, 10, 13);
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 4, py + 3, 8, 11);
                        ctx.fillStyle = v.color;
                        ctx.fillRect(px + 3, py, 10, 4);
                        ctx.fillStyle = '#1b1d1f';
                        ctx.fillRect(px + 7, py + 6, 2, 3);
                        ctx.fillStyle = '#f4ead2';
                        ctx.fillRect(px + 7, py - 5, 1, 5);
                        ctx.fillStyle = v.color;
                        ctx.fillRect(px + 8, py - 5 + wave, 4, 2);
                        break;

                    case BuildingType.MINE:
                        ctx.fillStyle = '#25292d';
                        ctx.fillRect(px + 1, py + 3, 14, 12);
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 2, py + 4, 12, 10);
                        ctx.fillStyle = '#14171a';
                        ctx.fillRect(px + 5, py + 8, 6, 6);
                        ctx.fillStyle = '#b08968';
                        ctx.fillRect(px + 4, py + 7, 8, 2);
                        ctx.fillStyle = '#ffd166';
                        ctx.fillRect(px + 10, py + 9, 2, 2);
                        break;
                }
                ctx.restore();
            }
        }
    }

    /** Distinct multi-pixel dark-outlined models for all 8 races/creatures. */
    _drawEntities(ctx, ai) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const visible = [];

        // Batched drop-shadow pass
        ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
        for (let i = 0; i < ai.entities.length; i++) {
            const e = ai.entities[i];
            const wx = e.x * ts;
            const wy = e.y * ts;
            if (wx < bounds.left - ts || wx > bounds.right + ts || wy < bounds.top - ts || wy > bounds.bottom + ts) {
                continue;
            }
            visible.push(e);
            ctx.fillRect(wx - 4, wy + 2, 8, 2);
        }

        for (let i = 0; i < visible.length; i++) {
            const e = visible[i];
            const wx = Math.round(e.x * ts);
            const wy = Math.round(e.y * ts);
            const bob = Math.round(Math.sin(e.bobPhase) * 1.1);
            const fighting = e.state === EntityState.DEFEND;

            switch (e.race) {
                case RaceId.HUMAN:
                    // Balanced knight/citizen: royal blue tunic, warm face, brown hair, silver sword
                    ctx.fillStyle = '#14100d';
                    ctx.fillRect(wx - 3, wy - 7 + bob, 6, 10);
                    ctx.fillStyle = '#3a86ff'; // tunic
                    ctx.fillRect(wx - 2, wy - 2 + bob, 4, 4);
                    ctx.fillStyle = '#f2cc8f'; // face
                    ctx.fillRect(wx - 2, wy - 6 + bob, 4, 4);
                    ctx.fillStyle = '#6f4e37'; // hair
                    ctx.fillRect(wx - 2, wy - 6 + bob, 4, 1);
                    if (fighting) {
                        ctx.fillStyle = '#e9ecef';
                        ctx.fillRect(wx + 3, wy - 6 + bob, 1, 5);
                    }
                    break;

                case RaceId.ELF:
                    // Slender tall emerald archer with golden hair & bow glint
                    ctx.fillStyle = '#11291e';
                    ctx.fillRect(wx - 3, wy - 8 + bob, 6, 11);
                    ctx.fillStyle = '#2ec4b6'; // cloak
                    ctx.fillRect(wx - 2, wy - 3 + bob, 4, 5);
                    ctx.fillStyle = '#f7e1c4'; // fair skin
                    ctx.fillRect(wx - 2, wy - 7 + bob, 4, 4);
                    ctx.fillStyle = '#ffd166'; // blonde hair
                    ctx.fillRect(wx - 2, wy - 7 + bob, 4, 2);
                    if (fighting) {
                        ctx.fillStyle = '#b08968';
                        ctx.fillRect(wx + 3, wy - 6 + bob, 1, 5);
                    }
                    break;

                case RaceId.DWARF:
                    // Short, wide, tanky miner with copper helm & big bushy auburn beard
                    ctx.fillStyle = '#14100d';
                    ctx.fillRect(wx - 4, wy - 6 + bob, 8, 9);
                    ctx.fillStyle = '#c86d51'; // armor
                    ctx.fillRect(wx - 3, wy - 2 + bob, 6, 4);
                    ctx.fillStyle = '#adb5bd'; // iron helm
                    ctx.fillRect(wx - 3, wy - 5 + bob, 6, 2);
                    ctx.fillStyle = '#8d5524'; // bushy beard
                    ctx.fillRect(wx - 3, wy - 3 + bob, 6, 3);
                    if (fighting) {
                        ctx.fillStyle = '#dee2e6';
                        ctx.fillRect(wx + 4, wy - 5 + bob, 2, 2);
                        ctx.fillRect(wx + 4, wy - 3 + bob, 1, 4);
                    }
                    break;

                case RaceId.ORC:
                    // Broad muscular olive-green brute, crimson war-gear & white tusks
                    ctx.fillStyle = '#14100d';
                    ctx.fillRect(wx - 4, wy - 8 + bob, 8, 11);
                    ctx.fillStyle = '#d62828'; // war harness
                    ctx.fillRect(wx - 3, wy - 3 + bob, 6, 5);
                    ctx.fillStyle = '#7cb518'; // green skin
                    ctx.fillRect(wx - 3, wy - 7 + bob, 6, 4);
                    ctx.fillStyle = '#ffffff'; // tusks
                    ctx.fillRect(wx - 2, wy - 4 + bob, 1, 1);
                    ctx.fillRect(wx + 1, wy - 4 + bob, 1, 1);
                    if (fighting) {
                        ctx.fillStyle = '#adb5bd';
                        ctx.fillRect(wx + 4, wy - 6 + bob, 2, 4);
                    }
                    break;

                case RaceId.SHEEP:
                    // Fluffy cream cloud wool with dark face & hooves
                    ctx.fillStyle = '#222222';
                    ctx.fillRect(wx - 4, wy - 3 + bob, 8, 6);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(wx - 3, wy - 2 + bob, 6, 4);
                    ctx.fillStyle = '#495057';
                    ctx.fillRect(wx + 2, wy - 2 + bob, 2, 2);
                    break;

                case RaceId.WOLF:
                    // Sleek quadrupedal wolf with pointed ears & amber eye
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
                    // Tall fiery crimson demon with curved golden horns & glowing eyes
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
                    // Hunched undead with tattered cloak & outstretched arms
                    ctx.fillStyle = '#141a14';
                    ctx.fillRect(wx - 3, wy - 7 + bob, 6, 10);
                    ctx.fillStyle = '#386641';
                    ctx.fillRect(wx - 2, wy - 2 + bob, 4, 4);
                    ctx.fillStyle = '#6a994e';
                    ctx.fillRect(wx - 2, wy - 6 + bob, 4, 4);
                    ctx.fillRect(wx + 2, wy - 2 + bob, 2, 1);
                    break;
            }

            // Golden crown above Village Leader
            if (e.role === 'leader') {
                ctx.fillStyle = '#ffd166';
                ctx.fillRect(wx - 2, wy - 10 + bob, 5, 2);
                ctx.fillRect(wx - 2, wy - 11 + bob, 1, 1);
                ctx.fillRect(wx, wy - 11 + bob, 1, 1);
                ctx.fillRect(wx + 2, wy - 11 + bob, 1, 1);
            }

            // Purple infection dot
            if (e.infected) {
                ctx.fillStyle = '#9b5de5';
                ctx.fillRect(wx - 1, wy - 12 + bob, 3, 2);
            }

            // Pixel-framed health bar when injured
            if (e.hp < e.maxHp) {
                const ratio = Math.max(0, e.hp / e.maxHp);
                ctx.fillStyle = '#0d0d0d';
                ctx.fillRect(wx - 5, wy - 10 + bob, 10, 3);
                ctx.fillStyle = ratio > 0.5 ? '#52b788' : ratio > 0.25 ? '#f4a261' : '#e63946';
                ctx.fillRect(wx - 4, wy - 9 + bob, Math.ceil(8 * ratio), 1);
            }
        }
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
