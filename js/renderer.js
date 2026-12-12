/**
 * Crisp pixel-art HTML5 2D Canvas Renderer.
 * Uses an offscreen cached world canvas (updated incrementally via dirty tiles)
 * for smooth 60fps rendering plus animated overlays for water shimmer, fire,
 * optional coordinate grid, village zones, and brush cursor preview.
 */

import { PALETTE, TileType, ZONE_COLORS } from './config.js';
import { SeededRandom } from './noise.js';
import { BUILDING_DEFS, BuildingType } from './building.js';
import { RACES, RaceId } from './race.js';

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

        // Offscreen buffer holding the full baked pixel-art world
        this.bufferCanvas = document.createElement('canvas');
        this.bufferCanvas.width = world.pixelWidth;
        this.bufferCanvas.height = world.pixelHeight;
        this.bufferCtx = this.bufferCanvas.getContext('2d', { alpha: false });
        this.bufferCtx.imageSmoothingEnabled = false;
    }

    /** Handles DPR-aware fullscreen canvas resizing while keeping crisp pixels. */
    resize(cssWidth, cssHeight) {
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = Math.max(1, Math.floor(cssWidth * this.dpr));
        this.canvas.height = Math.max(1, Math.floor(cssHeight * this.dpr));
        this.canvas.style.width = `${cssWidth}px`;
        this.canvas.style.height = `${cssHeight}px`;

        this.ctx.imageSmoothingEnabled = false;
        this.camera.setViewport(cssWidth, cssHeight);
    }

    /** Syncs dirty tiles or redraws the entire offscreen buffer if needed. */
    _syncTerrainBuffer() {
        const w = this.world;

        if (w.needsFullRedraw) {
            for (let y = 0; y < w.height; y++) {
                for (let x = 0; x < w.width; x++) {
                    this._drawTileToBuffer(w.tiles[y][x]);
                }
            }
            w.clearDirty();
            return;
        }

        if (w.dirtyTiles.size > 0) {
            for (const tile of w.dirtyTiles) {
                this._drawTileToBuffer(tile);
                // Re-bake immediate orthogonal neighbors so shoreline foam stays fresh
                const n = w.getTile(tile.x, tile.y - 1);
                const s = w.getTile(tile.x, tile.y + 1);
                const l = w.getTile(tile.x - 1, tile.y);
                const r = w.getTile(tile.x + 1, tile.y);
                if (n && !w.dirtyTiles.has(n)) this._drawTileToBuffer(n);
                if (s && !w.dirtyTiles.has(s)) this._drawTileToBuffer(s);
                if (l && !w.dirtyTiles.has(l)) this._drawTileToBuffer(l);
                if (r && !w.dirtyTiles.has(r)) this._drawTileToBuffer(r);
            }
            w.clearDirty();
        }
    }

    /**
     * Draws one 16x16 pixel-art tile onto the offscreen buffer using pure canvas calls.
     * @param {import('./world.js').Tile} tile
     */
    _drawTileToBuffer(tile) {
        const ctx = this.bufferCtx;
        const ts = this.world.tileSize;
        const px = tile.x * ts;
        const py = tile.y * ts;
        const h1 = SeededRandom.hash2D(tile.x, tile.y, 17);
        const h2 = SeededRandom.hash2D(tile.x, tile.y, 91);

        // Base fill from exact WorldBox palette
        ctx.fillStyle = PALETTE[tile.type] || PALETTE[TileType.DEEP_WATER];
        ctx.fillRect(px, py, ts, ts);

        switch (tile.type) {
            case TileType.DEEP_WATER:
                if (h1 > 0.6) {
                    ctx.fillStyle = PALETTE.DEEP_WATER_ALT;
                    ctx.fillRect(px + 2, py + Math.floor(h2 * 10), 6, 2);
                }
                break;

            case TileType.SHALLOW_WATER: {
                if (h1 > 0.55) {
                    ctx.fillStyle = PALETTE.SHALLOW_WATER_ALT;
                    ctx.fillRect(px + 3, py + Math.floor(h2 * 11), 5, 2);
                }
                // Crisp coastal foam on borders touching land
                ctx.fillStyle = PALETTE.SHALLOW_WATER_FOAM;
                const up = this.world.getTile(tile.x, tile.y - 1);
                const down = this.world.getTile(tile.x, tile.y + 1);
                const left = this.world.getTile(tile.x - 1, tile.y);
                const right = this.world.getTile(tile.x + 1, tile.y);
                if (up && up.isLand()) ctx.fillRect(px, py, ts, 2);
                if (down && down.isLand()) ctx.fillRect(px, py + ts - 2, ts, 2);
                if (left && left.isLand()) ctx.fillRect(px, py, 2, ts);
                if (right && right.isLand()) ctx.fillRect(px + ts - 2, py, 2, ts);
                break;
            }

            case TileType.SAND:
                if (h1 > 0.5) {
                    ctx.fillStyle = PALETTE.SAND_ALT;
                    ctx.fillRect(px + Math.floor(h2 * 10), py + 4, 4, 4);
                }
                ctx.fillStyle = PALETTE.SAND_SPECK;
                ctx.fillRect(px + Math.floor(h1 * 12), py + Math.floor(h2 * 12), 2, 2);
                break;

            case TileType.GRASS:
                if (h1 > 0.48) {
                    ctx.fillStyle = PALETTE.GRASS_ALT;
                    ctx.fillRect(px + Math.floor(h2 * 9), py + Math.floor(h1 * 9), 5, 3);
                }
                if (tile.vegetation > 0.32 && h2 > 0.38) {
                    // Tiny pixel grass blades
                    ctx.fillStyle = PALETTE.GRASS_LIGHT;
                    const gx = px + 3 + Math.floor(h1 * 8);
                    const gy = py + 4 + Math.floor(h2 * 7);
                    ctx.fillRect(gx, gy, 2, 4);
                    ctx.fillRect(gx + 3, gy + 1, 2, 3);
                }
                break;

            case TileType.FOREST: {
                // Ground shadow & canopy base
                ctx.fillStyle = PALETTE.FOREST_ALT;
                ctx.fillRect(px + 2, py + 2, 12, 12);

                // Pixel pine tree sprite centered inside tile
                const ox = Math.floor((h1 - 0.5) * 4);
                const oy = Math.floor((h2 - 0.5) * 2);
                // Trunk
                ctx.fillStyle = PALETTE.FOREST_TRUNK;
                ctx.fillRect(px + 7 + ox, py + 11 + oy, 2, 4);
                // Canopy layers
                ctx.fillStyle = PALETTE.FOREST_CANOPY;
                ctx.fillRect(px + 3 + ox, py + 8 + oy, 10, 4);
                ctx.fillRect(px + 4 + ox, py + 5 + oy, 8, 4);
                ctx.fillRect(px + 6 + ox, py + 2 + oy, 4, 3);
                // Sunlit highlight edge
                ctx.fillStyle = PALETTE.GRASS;
                ctx.fillRect(px + 5 + ox, py + 4 + oy, 3, 2);
                ctx.fillRect(px + 4 + ox, py + 8 + oy, 4, 1);
                break;
            }

            case TileType.MOUNTAIN:
                // Layered rocky peak texture
                ctx.fillStyle = PALETTE.MOUNTAIN_DARK;
                ctx.fillRect(px, py + ts - 4, ts, 4);
                ctx.fillRect(px + 8, py + 4, 8, 12);
                ctx.fillStyle = PALETTE.MOUNTAIN_LIGHT;
                ctx.fillRect(px + 2, py + 2, 6, 6);
                ctx.fillRect(px + 4, py + 1, 4, 2);
                break;

            case TileType.SNOW:
                ctx.fillStyle = PALETTE.SNOW_ALT;
                ctx.fillRect(px + 2, py + 10, 12, 4);
                ctx.fillStyle = PALETTE.SNOW_ICE_GLINT;
                if (h1 > 0.4) {
                    ctx.fillRect(px + Math.floor(h2 * 10), py + Math.floor(h1 * 8), 4, 2);
                }
                if (h2 > 0.72) {
                    ctx.fillRect(px + 3, py + 3, 2, 2);
                }
                break;

            case TileType.LAVA:
                // Molten crust & glowing core base (animated bubbles drawn in overlay)
                ctx.fillStyle = PALETTE.LAVA_CRUST;
                ctx.fillRect(px, py, 3, 3);
                ctx.fillRect(px + 12, py + 12, 4, 4);
                ctx.fillStyle = PALETTE.LAVA_MID;
                ctx.fillRect(px + 2, py + 2, 12, 10);
                ctx.fillStyle = PALETTE.LAVA_CORE;
                ctx.fillRect(px + 4 + Math.floor(h1 * 4), py + 4 + Math.floor(h2 * 4), 4, 3);
                break;

            case TileType.ASH:
                // Ash / Wasteland speckled charcoal terrain
                ctx.fillStyle = PALETTE.ASH_DARK;
                ctx.fillRect(px + Math.floor(h1 * 9), py + Math.floor(h2 * 9), 5, 4);
                ctx.fillStyle = PALETTE.ASH_SPECK;
                ctx.fillRect(px + Math.floor(h2 * 12), py + Math.floor(h1 * 12), 2, 2);
                if (h1 > 0.86) {
                    ctx.fillStyle = PALETTE.ASH_EMBER;
                    ctx.fillRect(px + Math.floor(h2 * 10) + 2, py + 7, 2, 2);
                }
                break;
        }

        // Village zone tint overlay if owned
        if (this.showZones && tile.zoneOwner !== null) {
            const color = ZONE_COLORS[tile.zoneOwner % ZONE_COLORS.length];
            ctx.fillStyle = color;
            ctx.fillRect(px, py, ts, ts);
        }
    }

    /**
     * Renders a full frame to the main canvas.
     * @param {number} elapsedTime - Total elapsed animation time in seconds
     * @param {object} uiState - Hover tile, brush radius, active tool
     */
    render(elapsedTime, uiState, ai = null, vfx = null) {
        this._syncTerrainBuffer();

        const ctx = this.ctx;
        const cam = this.camera;
        const ts = this.world.tileSize;

        // Reset transform and clear background (deep ocean margin)
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = '#0d1f2a';
        ctx.fillRect(0, 0, cam.viewWidth, cam.viewHeight);

        // Apply camera transform (+ optional screenshake offset)
        ctx.save();
        const sx = vfx ? vfx.shakeX : 0;
        const sy = vfx ? vfx.shakeY : 0;
        ctx.translate(cam.viewWidth * 0.5 + sx, cam.viewHeight * 0.5 + sy);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.x, -cam.y);

        // Draw cached pixel-art world
        ctx.drawImage(this.bufferCanvas, 0, 0);

        // Subtle world border frame
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = Math.max(1 / cam.zoom, 1);
        ctx.strokeRect(0, 0, this.world.pixelWidth, this.world.pixelHeight);

        // Animated water shimmer, lava bubbles & active fires
        this._drawAnimatedOverlays(ctx, elapsedTime);

        // Village borders, buildings, and animated entities
        if (ai) {
            if (this.showZones) {
                this._drawVillageBorders(ctx, ai);
            }
            this._drawBuildings(ctx, ai);
            this._drawEntities(ctx, ai);
        }

        // Particles, lightning bolts, meteors, and shockwaves
        if (vfx) {
            vfx.render(ctx);
        }

        // Optional coordinate grid (only rendered when sufficiently zoomed to avoid moire)
        if (this.showGrid && cam.zoom >= 0.65) {
            this._drawGrid(ctx);
        }

        // Hover brush cursor preview
        if (uiState.hoverTile && this.world.inBounds(uiState.hoverTile.x, uiState.hoverTile.y)) {
            this._drawBrushCursor(ctx, uiState.hoverTile.x, uiState.hoverTile.y, uiState.brushSize, uiState.activeTool, ts);
        }

        ctx.restore();
    }

    _drawAnimatedOverlays(ctx, elapsedTime) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts));
        const endX = Math.min(this.world.width - 1, Math.ceil(bounds.right / ts));
        const startY = Math.max(0, Math.floor(bounds.top / ts));
        const endY = Math.min(this.world.height - 1, Math.ceil(bounds.bottom / ts));

        // Subtle animated ocean sparkle
        const shimmerStep = Math.floor(elapsedTime * 2.2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        for (let y = startY; y <= endY; y++) {
            for (let x = startX; x <= endX; x++) {
                const tile = this.world.tiles[y][x];
                if (tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER) {
                    const phase = (x * 7 + y * 13 + shimmerStep) % 29;
                    if (phase === 0) {
                        ctx.fillRect(x * ts + 4, y * ts + 6, 4, 2);
                    }
                }
            }
        }

        // Animated molten lava bubbles
        if (this.world.lavaTiles.size > 0) {
            const pulse = Math.floor(elapsedTime * 5);
            for (const tile of this.world.lavaTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                const px = tile.x * ts;
                const py = tile.y * ts;
                const offset = (tile.x * 5 + tile.y * 7 + pulse) % 4;
                ctx.fillStyle = offset < 2 ? PALETTE.LAVA_CORE : PALETTE.LAVA_MID;
                ctx.fillRect(px + 3 + offset, py + 5 + (offset % 2) * 3, 4, 3);
            }
        }

        // Active burning tiles (flickering pixel flames)
        if (this.world.burningTiles.size > 0) {
            const flicker = Math.floor(elapsedTime * 12);
            for (const tile of this.world.burningTiles) {
                if (tile.x < startX || tile.x > endX || tile.y < startY || tile.y > endY) continue;
                const px = tile.x * ts;
                const py = tile.y * ts;
                const j = ((tile.x * 3 + tile.y * 5 + flicker) % 3) - 1;

                // Scorched ground base
                ctx.fillStyle = PALETTE.SCORCHED;
                ctx.fillRect(px + 2, py + 9, 12, 5);
                // Outer flame
                ctx.fillStyle = PALETTE.FIRE_OUTER;
                ctx.fillRect(px + 3, py + 4 + j, 10, 9 - j);
                // Mid flame
                ctx.fillStyle = PALETTE.FIRE_MID;
                ctx.fillRect(px + 5, py + 5 + j, 6, 7 - j);
                // Bright core
                ctx.fillStyle = PALETTE.FIRE_CORE;
                ctx.fillRect(px + 6, py + 8, 4, 4);
            }
        }
    }

    _drawVillageBorders(ctx, ai) {
        const ts = this.world.tileSize;
        const lineW = Math.max(1.5 / this.camera.zoom, 1.5);

        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            ctx.strokeStyle = v.color;
            ctx.globalAlpha = 0.72;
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

            // Subtle village label when zoomed out enough to read cleanly
            if (this.camera.zoom >= 0.7) {
                ctx.globalAlpha = 0.85;
                ctx.fillStyle = '#0b1620';
                ctx.font = 'bold 9px ui-sans-serif, system-ui, sans-serif';
                ctx.textAlign = 'center';
                const label = `${v.name} (${v.population})`;
                ctx.fillText(label, (v.centerX + 0.5) * ts + 1, v.centerY * ts - 4);
                ctx.fillStyle = v.isAtWar() ? '#ff6b6b' : '#f8f9fa';
                ctx.fillText(label, (v.centerX + 0.5) * ts, v.centerY * ts - 5);
            }
        }
        ctx.globalAlpha = 1;
    }

    _drawBuildings(ctx, ai) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            for (let j = 0; j < v.buildings.length; j++) {
                const b = v.buildings[j];
                const px = b.x * ts;
                const py = b.y * ts;
                // Frustum culling: skip buildings outside the camera viewport
                if (px + ts < bounds.left || px > bounds.right || py + ts < bounds.top || py > bounds.bottom) {
                    continue;
                }
                const def = BUILDING_DEFS[b.type];

                ctx.save();
                if (!b.constructed) ctx.globalAlpha = 0.55;

                switch (b.type) {
                    case BuildingType.TOWN_HALL:
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 1, py + 5, 14, 10);
                        ctx.fillStyle = v.color;
                        ctx.fillRect(px, py + 2, 16, 4);
                        ctx.fillRect(px + 3, py, 10, 3);
                        ctx.fillStyle = '#2b1d12';
                        ctx.fillRect(px + 6, py + 10, 4, 5);
                        break;
                    case BuildingType.HOUSE:
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 3, py + 7, 10, 7);
                        ctx.fillStyle = def.roofColor;
                        ctx.fillRect(px + 2, py + 4, 12, 4);
                        ctx.fillStyle = '#3a2a1e';
                        ctx.fillRect(px + 7, py + 10, 2, 4);
                        break;
                    case BuildingType.FARM:
                        ctx.fillStyle = '#7f5539';
                        ctx.fillRect(px + 1, py + 2, 14, 12);
                        ctx.fillStyle = '#e9c46a';
                        ctx.fillRect(px + 2, py + 3, 12, 2);
                        ctx.fillRect(px + 2, py + 7, 12, 2);
                        ctx.fillRect(px + 2, py + 11, 12, 2);
                        break;
                    case BuildingType.WATCHTOWER:
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 4, py + 4, 8, 11);
                        ctx.fillStyle = v.color;
                        ctx.fillRect(px + 3, py + 1, 10, 4);
                        ctx.fillStyle = '#1b1d1f';
                        ctx.fillRect(px + 7, py + 7, 2, 3);
                        break;
                    case BuildingType.MINE:
                        ctx.fillStyle = def.primaryColor;
                        ctx.fillRect(px + 2, py + 4, 12, 11);
                        ctx.fillStyle = '#1f2326';
                        ctx.fillRect(px + 5, py + 8, 6, 7);
                        ctx.fillStyle = '#b08968';
                        ctx.fillRect(px + 4, py + 7, 8, 2);
                        break;
                }
                ctx.restore();
            }
        }
    }

    _drawEntities(ctx, ai) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const visible = [];

        // Collect frustum-culled visible entities & batch all drop shadows in 1 fillStyle pass
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        for (let i = 0; i < ai.entities.length; i++) {
            const e = ai.entities[i];
            const wx = e.x * ts;
            const wy = e.y * ts;
            if (wx < bounds.left - ts || wx > bounds.right + ts || wy < bounds.top - ts || wy > bounds.bottom + ts) {
                continue;
            }
            visible.push(e);
            ctx.fillRect(wx - 3, wy + 2, 6, 2);
        }

        for (let i = 0; i < visible.length; i++) {
            const e = visible[i];
            const wx = e.x * ts;
            const wy = e.y * ts;
            const def = RACES[e.race];
            const bob = Math.sin(e.bobPhase) * 1.1;

            if (e.race === RaceId.SHEEP) {
                ctx.fillStyle = def.bodyColor;
                ctx.fillRect(wx - 3, wy - 2 + bob, 6, 4);
                ctx.fillStyle = def.accentColor;
                ctx.fillRect(wx + 2, wy - 2 + bob, 2, 2);
            } else if (e.race === RaceId.WOLF) {
                ctx.fillStyle = def.bodyColor;
                ctx.fillRect(wx - 3, wy - 2 + bob, 7, 3);
                ctx.fillStyle = def.accentColor;
                ctx.fillRect(wx + 2, wy - 3 + bob, 2, 2);
            } else if (e.race === RaceId.DEMON) {
                ctx.fillStyle = def.bodyColor;
                ctx.fillRect(wx - 3, wy - 5 + bob, 6, 7);
                ctx.fillStyle = def.accentColor;
                ctx.fillRect(wx - 4, wy - 7 + bob, 2, 2);
                ctx.fillRect(wx + 2, wy - 7 + bob, 2, 2);
            } else {
                // Civilized race pixel sprite (cloak/body + head)
                ctx.fillStyle = def.accentColor;
                ctx.fillRect(wx - 2, wy - 2 + bob, 4, 4);
                ctx.fillStyle = def.bodyColor;
                ctx.fillRect(wx - 2, wy - 5 + bob, 4, 3);
            }

            // Mini infection indicator (purple dot above infected units)
            if (e.infected) {
                ctx.fillStyle = '#9b5de5';
                ctx.fillRect(wx - 1, wy - 10, 3, 2);
            }

            // Mini health bar when injured
            if (e.hp < e.maxHp) {
                const ratio = Math.max(0, e.hp / e.maxHp);
                ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
                ctx.fillRect(wx - 4, wy - 8, 8, 2);
                ctx.fillStyle = ratio > 0.5 ? '#52b788' : ratio > 0.25 ? '#f4a261' : '#e63946';
                ctx.fillRect(wx - 4, wy - 8, Math.ceil(8 * ratio), 2);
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
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = lw;
            ctx.strokeRect(cx * ts, cy * ts, ts, ts);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
            ctx.strokeRect(cx * ts - lw, cy * ts - lw, ts + lw * 2, ts + lw * 2);
            return;
        }

        const r = Math.floor(brushSize / 2); // Diameter 1,3,5,7 -> radius 0,1,2,3
        const rSq = (r + 0.35) * (r + 0.35);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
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

        // Outer circular guide ring
        ctx.beginPath();
        ctx.arc((cx + 0.5) * ts, (cy + 0.5) * ts, (r + 0.5) * ts, 0, Math.PI * 2);
        ctx.stroke();
    }
}
