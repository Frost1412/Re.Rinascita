/**
 * Signature Storybook Pixel-Art Renderer for RE.Rinascita.
 * Inspired by WorldBox's crisp sunlit pixel readability, elevated with our own
 * warm illustrated palette, 2.5D cliff strata, organic groves, coastal palms,
 * coral/starfish beaches, wildflowers, mushrooms, gliding birds & night fireflies.
 */

import { PALETTE, TileType, ZONE_COLORS } from './config.js';
import { SeededRandom } from './noise.js';
import { BUILDING_DEFS, BuildingType } from './building.js';
import { RaceId, RACES } from './race.js';
import { EntityState } from './entity.js';
import { VESSEL_SPECS } from './vessel.js';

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

        // Offscreen cached terrain buffer (re-baked incrementally on dirty tiles)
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
     * Richly shaded, sunlit storybook pixel-art terrain base with:
     * - Smooth multi-band depth gradients
     * - Layered coastal surf & wet-sand rims
     * - Warm meadow sweeps, mossy clearings & wildflower patches
     * - Stratified mountain cliffs with vertical rock faces & ore veins
     */
    _drawBaseTile(tile) {
        const ctx = this.bufferCtx;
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

        // Paved stone/brick/marble foundations & boulevards (T1-T2 dirt/gravel, T3-T4 brick, T5-T6 marble-cyan)
        if (tile.paved > 0 && tile.isLand()) {
            if (tile.paved === 1) {
                ctx.fillStyle = '#a48f71';
                ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
                ctx.fillStyle = '#bfa988';
                ctx.fillRect(px + 3, py + 3, 4, 3);
                ctx.fillRect(px + 9, py + 8, 4, 3);
            } else if (tile.paved === 2) {
                ctx.fillStyle = '#5c636a';
                ctx.fillRect(px, py, ts, ts);
                ctx.fillStyle = '#adb5bd';
                ctx.fillRect(px + 1, py + 1, 6, 6);
                ctx.fillRect(px + 9, py + 1, 6, 6);
                ctx.fillRect(px + 1, py + 9, 6, 6);
                ctx.fillRect(px + 9, py + 9, 6, 6);
                ctx.fillStyle = '#dee2e6';
                ctx.fillRect(px + 1, py + 1, 5, 1);
                ctx.fillRect(px + 9, py + 9, 5, 1);
            } else {
                ctx.fillStyle = '#334155';
                ctx.fillRect(px, py, ts, ts);
                ctx.fillStyle = '#cbd5e1';
                ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
                ctx.fillStyle = '#72efdd';
                ctx.fillRect(px + 7, py, 2, ts);
                ctx.fillRect(px, py + 7, ts, 2);
            }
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
        ctx.drawImage(this.bufferCanvas, 0, 0);

        // 2. Animated water waves, lava glow & fire flames
        this._drawAnimatedOverlays(ctx, elapsedTime);

        // 3. Rich Y-sorted organic foliage & coastal palms with gentle wind sway
        this._drawPropsAndFoliage(ctx, elapsedTime);

        // 4. Village borders, outlined buildings & distinct race sprites
        if (ai) {
            if (this.showZones) {
                this._drawVillageBorders(ctx, ai);
            }
            this._drawBuildings(ctx, ai, elapsedTime, nightFactor);
            this._drawVessels(ctx, ai, elapsedTime);
            this._drawEntities(ctx, ai, elapsedTime, uiState);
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
     * Draws rich handcrafted pixel landmarks across ALL biomes:
     * - Forest: Pine, Broad Oak, Golden Autumn Birch & Berry Bushes
     * - Sand: Coastal leaning Palm Trees near water
     * - Grass: Sparse lush flowering Bushes & sunlit boulders
     * - Mountain: Sculpted rocky Peak Spires with snow dust
     * - Ash: Charred dead tree stumps
     */
    _drawPropsAndFoliage(ctx, elapsedTime = 0) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const startX = Math.max(0, Math.floor(bounds.left / ts) - 1);
        const endX = Math.min(this.world.width - 1, Math.ceil(bounds.right / ts) + 1);
        const startY = Math.max(0, Math.floor(bounds.top / ts) - 1);
        const endY = Math.min(this.world.height - 1, Math.ceil(bounds.bottom / ts) + 1);
        const windBase = elapsedTime * 1.9;

        for (let y = startY; y <= endY; y++) {
            for (let x = startX; x <= endX; x++) {
                const tile = this.world.tiles[y][x];
                if (tile.isBurning) continue;
                // Keep village tiles clean of wild overgrowth so buildings stay crisp & readable
                if (tile.zoneOwner !== null && tile.type !== TileType.MOUNTAIN && tile.type !== TileType.SNOW) {
                    const hasBuilding = this.aiRef?.villages?.some((v) => v.id === tile.zoneOwner && v.buildings.some((b) => b.x === x && b.y === y));
                    if (hasBuilding) continue;
                }

                const h = SeededRandom.hash2D(x, y, 509);
                const h2 = SeededRandom.hash2D(x, y, 719);
                const cx = x * ts + 8 + Math.round((h2 - 0.5) * 6);
                const cy = y * ts + 10;
                // Gentle wind sway on canopy (trunk stays anchored!)
                const sway = Math.round(Math.sin(windBase + x * 0.45 + y * 0.3) * 0.9);

                if (tile.type === TileType.FOREST) {
                    if (h < 0.36) continue; // Airy mossy clearings
                    const sn = this.world.getEffectiveSeason(tile);
                    if (h < 0.43) {
                        // Mossy fallen log
                        ctx.fillStyle = '#3b2416';
                        ctx.fillRect(cx - 6, cy - 1, 12, 4);
                        ctx.fillStyle = '#6f4e37';
                        ctx.fillRect(cx - 5, cy, 10, 2);
                        ctx.fillStyle = sn === 'winter' ? '#edf3f8' : sn === 'autumn' ? '#e9b44c' : '#52b788';
                        ctx.fillRect(cx - 3, cy - 1, 4, 2);
                    } else if (h < 0.51) {
                        // Seasonal bush
                        ctx.fillStyle = sn === 'winter' ? '#3b505c' : sn === 'autumn' ? '#4f2818' : '#11291e';
                        ctx.fillRect(cx - 5, cy - 4, 10, 7);
                        ctx.fillStyle = sn === 'winter' ? '#9cb5c4' : sn === 'autumn' ? '#c85a17' : '#2d6a4f';
                        ctx.fillRect(cx - 4, cy - 3, 8, 5);
                        ctx.fillStyle = sn === 'winter' ? '#edf3f8' : sn === 'autumn' ? '#f4a261' : '#52b788';
                        ctx.fillRect(cx - 3, cy - 3, 4, 2);
                        if (sn !== 'winter') {
                            ctx.fillStyle = '#e63946';
                            ctx.fillRect(cx - 2, cy - 1, 1, 1);
                            ctx.fillRect(cx + 2, cy - 2, 1, 1);
                        }
                    } else if (sn === 'spring' && h < 0.76) {
                        // Eternal Spring: swaying Pink Cherry Blossom grove!
                        ctx.fillStyle = 'rgba(0,0,0,0.2)';
                        ctx.fillRect(cx - 6, cy + 2, 12, 3);
                        ctx.fillStyle = '#5c3d28';
                        ctx.fillRect(cx - 1, cy - 2, 2, 5);
                        ctx.fillStyle = '#4a2030';
                        ctx.fillRect(cx - 7 + sway, cy - 11, 14, 9);
                        ctx.fillRect(cx - 5 + sway, cy - 14, 10, 12);
                        ctx.fillStyle = h > 0.63 ? '#ff8fab' : '#ffb3c6';
                        ctx.fillRect(cx - 6 + sway, cy - 10, 12, 7);
                        ctx.fillRect(cx - 4 + sway, cy - 13, 8, 10);
                        ctx.fillStyle = '#fff0f5';
                        ctx.fillRect(cx - 5 + sway, cy - 11, 5, 4);
                    } else if (sn === 'autumn' && h < 0.85) {
                        // Eternal Autumn: swaying Crimson, Burnt Orange & Golden Amber maples!
                        ctx.fillStyle = 'rgba(0,0,0,0.22)';
                        ctx.fillRect(cx - 7, cy + 2, 14, 3);
                        ctx.fillStyle = '#4a2f1d';
                        ctx.fillRect(cx - 2, cy - 2, 4, 5);
                        ctx.fillStyle = '#3b150c';
                        ctx.fillRect(cx - 7 + sway, cy - 11, 14, 9);
                        ctx.fillRect(cx - 5 + sway, cy - 14, 10, 12);
                        ctx.fillStyle = h > 0.72 ? '#d62828' : h > 0.61 ? '#f77f00' : '#fcbf49';
                        ctx.fillRect(cx - 6 + sway, cy - 10, 12, 7);
                        ctx.fillRect(cx - 4 + sway, cy - 13, 8, 10);
                        ctx.fillStyle = h > 0.72 ? '#ff758f' : '#ffe082';
                        ctx.fillRect(cx - 5 + sway, cy - 11, 5, 4);
                    } else if (sn === 'winter') {
                        // Eternal Winter: Frost-kissed Snow-capped Alpine Pines!
                        ctx.fillStyle = 'rgba(0,0,0,0.22)';
                        ctx.fillRect(cx - 7, cy + 2, 14, 4);
                        ctx.fillStyle = '#4a3220';
                        ctx.fillRect(cx - 2, cy - 2, 4, 6);
                        ctx.fillStyle = '#1c2f3b';
                        ctx.fillRect(cx - 7, cy - 6, 14, 6);
                        ctx.fillRect(cx - 5, cy - 11, 10, 6);
                        ctx.fillRect(cx - 3, cy - 16, 6, 6);
                        ctx.fillStyle = '#3b5c6e';
                        ctx.fillRect(cx - 6, cy - 5, 12, 4);
                        ctx.fillRect(cx - 4, cy - 10, 8, 5);
                        // Heavy sparkling snow blankets on every tier
                        ctx.fillStyle = '#eef5fa';
                        ctx.fillRect(cx - 6, cy - 6, 12, 2);
                        ctx.fillRect(cx - 4, cy - 11, 8, 2);
                        ctx.fillRect(cx - 2, cy - 15, 4, 3);
                    } else if (h < 0.65) {
                        // Slender Mediterranean Cypress
                        ctx.fillStyle = 'rgba(0,0,0,0.2)';
                        ctx.fillRect(cx - 3, cy + 2, 7, 3);
                        ctx.fillStyle = '#4a3220';
                        ctx.fillRect(cx - 1, cy, 2, 4);
                        ctx.fillStyle = '#0f281c';
                        ctx.fillRect(cx - 4, cy - 12, 8, 12);
                        ctx.fillRect(cx - 2, cy - 18, 4, 16);
                        ctx.fillStyle = '#1f593c';
                        ctx.fillRect(cx - 3, cy - 11, 6, 10);
                        ctx.fillRect(cx - 1, cy - 17, 2, 14);
                        ctx.fillStyle = '#3f966a';
                        ctx.fillRect(cx - 2, cy - 12, 2, 7);
                    } else if (h < 0.85) {
                        // Tall Alpine Pine Tree
                        ctx.fillStyle = 'rgba(0,0,0,0.25)';
                        ctx.fillRect(cx - 7, cy + 2, 14, 4);
                        ctx.fillStyle = '#5c3d28';
                        ctx.fillRect(cx - 2, cy - 2, 4, 6);
                        ctx.fillStyle = '#0e241a';
                        ctx.fillRect(cx - 7, cy - 6, 14, 6);
                        ctx.fillRect(cx - 5, cy - 11, 10, 6);
                        ctx.fillRect(cx - 3, cy - 16, 6, 6);
                        ctx.fillStyle = '#1b5139';
                        ctx.fillRect(cx - 6, cy - 5, 12, 4);
                        ctx.fillRect(cx - 4, cy - 10, 8, 5);
                        ctx.fillRect(cx - 2, cy - 15, 4, 5);
                        ctx.fillStyle = '#40996d';
                        ctx.fillRect(cx - 5, cy - 5, 5, 2);
                        ctx.fillRect(cx - 3, cy - 10, 4, 3);
                        ctx.fillStyle = '#7de0a8';
                        ctx.fillRect(cx - 1, cy - 14, 2, 2);
                    } else {
                        // Grand Broad Oak Tree
                        ctx.fillStyle = 'rgba(0,0,0,0.25)';
                        ctx.fillRect(cx - 8, cy + 2, 16, 4);
                        ctx.fillStyle = '#5c3d28';
                        ctx.fillRect(cx - 2, cy - 1, 4, 5);
                        ctx.fillStyle = '#0e241a';
                        ctx.fillRect(cx - 8, cy - 11, 16, 10);
                        ctx.fillRect(cx - 6, cy - 15, 12, 15);
                        ctx.fillStyle = '#2d7352';
                        ctx.fillRect(cx - 7, cy - 10, 14, 8);
                        ctx.fillRect(cx - 5, cy - 14, 10, 13);
                        ctx.fillStyle = '#58c283';
                        ctx.fillRect(cx - 6, cy - 12, 7, 5);
                        ctx.fillStyle = '#92ebb5';
                        ctx.fillRect(cx - 4, cy - 13, 3, 2);
                    }
                } else if (tile.type === TileType.GRASS) {
                    const nearWater =
                        this.world.getTile(x, y - 1)?.isWater() ||
                        this.world.getTile(x, y + 1)?.isWater() ||
                        this.world.getTile(x - 1, y)?.isWater() ||
                        this.world.getTile(x + 1, y)?.isWater();
                    // Sparse lively bushes, reeds, willow trees, wildflowers & ancient ruins breaking up wide meadows!
                    if (nearWater && h > 0.82 && h <= 0.91) {
                        // Swaying waterside reeds / cattails
                        ctx.fillStyle = '#2d6a4f';
                        ctx.fillRect(cx - 3, cy - 3, 1, 6);
                        ctx.fillRect(cx + 1 + sway, cy - 5, 1, 8);
                        ctx.fillRect(cx + 4, cy - 2, 1, 5);
                        ctx.fillStyle = '#6f4518';
                        ctx.fillRect(cx + 1 + sway, cy - 6, 2, 3);
                    } else if (nearWater && h > 0.965) {
                        // Graceful riverside weeping willow
                        ctx.fillStyle = 'rgba(0,0,0,0.22)';
                        ctx.fillRect(cx - 6, cy + 2, 12, 3);
                        ctx.fillStyle = '#5a3d28';
                        ctx.fillRect(cx - 1, cy - 3, 3, 6);
                        ctx.fillStyle = '#1d4d32';
                        ctx.fillRect(cx - 6 + sway, cy - 10, 12, 8);
                        ctx.fillStyle = '#52b788';
                        ctx.fillRect(cx - 5 + sway, cy - 9, 10, 6);
                        ctx.fillStyle = '#74c69d';
                        ctx.fillRect(cx - 5 + sway, cy - 5, 2, 5);
                        ctx.fillRect(cx + 3 + sway, cy - 4, 2, 4);
                    } else if (h > 0.945 && h <= 0.985) {
                        // Lush flowering meadow shrub
                        ctx.fillStyle = 'rgba(0,0,0,0.2)';
                        ctx.fillRect(cx - 5, cy + 1, 10, 3);
                        ctx.fillStyle = '#143322';
                        ctx.fillRect(cx - 5, cy - 4, 10, 6);
                        ctx.fillStyle = '#38995d';
                        ctx.fillRect(cx - 4, cy - 3, 8, 4);
                        ctx.fillStyle = '#74d680';
                        ctx.fillRect(cx - 3, cy - 3, 4, 2);
                        if (h2 > 0.5) {
                            ctx.fillStyle = '#ffd166';
                            ctx.fillRect(cx - 2, cy - 2, 1, 1);
                            ctx.fillRect(cx + 2, cy - 1, 1, 1);
                        }
                    } else if (h > 0.992) {
                        // Ancient moss-covered stone pillar / ruin (environmental storytelling)
                        ctx.fillStyle = 'rgba(0,0,0,0.24)';
                        ctx.fillRect(cx - 4, cy + 2, 9, 3);
                        ctx.fillStyle = '#495057';
                        ctx.fillRect(cx - 3, cy - 8, 6, 11);
                        ctx.fillStyle = '#adb5bd';
                        ctx.fillRect(cx - 2, cy - 7, 4, 9);
                        ctx.fillStyle = '#dee2e6';
                        ctx.fillRect(cx - 4, cy - 9, 8, 2);
                        ctx.fillStyle = '#52b788';
                        ctx.fillRect(cx - 2, cy - 3, 2, 3);
                    }
                } else if (tile.type === TileType.SHALLOW_WATER && h > 0.935) {
                    // Floating lily pad with occasional pink lotus blossom
                    const bobY = Math.round(Math.sin(windBase * 0.9 + x + y) * 0.7);
                    ctx.fillStyle = '#1f5e3b';
                    ctx.fillRect(cx - 3, cy - 1 + bobY, 6, 3);
                    ctx.fillStyle = '#40916c';
                    ctx.fillRect(cx - 2, cy - 1 + bobY, 4, 2);
                    if (h2 > 0.65) {
                        ctx.fillStyle = '#ff99ac';
                        ctx.fillRect(cx - 1, cy - 2 + bobY, 2, 2);
                        ctx.fillStyle = '#fff3b0';
                        ctx.fillRect(cx, cy - 2 + bobY, 1, 1);
                    }
                } else if (tile.type === TileType.SHALLOW_WATER && h < 0.045) {
                    // Subtle swimming underwater fish silhouette
                    const fx = cx + Math.round(Math.sin(elapsedTime * 1.6 + x * 1.3 + y) * 4);
                    const fy = cy + Math.round(Math.cos(elapsedTime * 1.1 + y * 1.5) * 2);
                    ctx.fillStyle = 'rgba(12, 54, 78, 0.36)';
                    ctx.fillRect(fx - 2, fy, 4, 2);
                    ctx.fillRect(fx + (Math.cos(elapsedTime * 1.6 + x * 1.3 + y) >= 0 ? -4 : 2), fy, 2, 1);
                } else if (tile.type === TileType.SAND) {
                    // Iconic coastal palm trees near shore & desert cacti further inland!
                    if (h > 0.92 && tile.elevation > 0.36) {
                        ctx.fillStyle = 'rgba(0,0,0,0.18)';
                        ctx.fillRect(cx - 5, cy + 2, 11, 3);
                        ctx.fillStyle = '#8a5a32';
                        ctx.fillRect(cx - 1, cy - 8, 2, 10);
                        ctx.fillRect(cx, cy - 11, 2, 4);
                        // Palm fronds swaying gently in sea breeze
                        ctx.fillStyle = '#1e5c35';
                        ctx.fillRect(cx - 6 + sway, cy - 13, 14, 3);
                        ctx.fillStyle = '#409e58';
                        ctx.fillRect(cx - 5 + sway, cy - 14, 12, 2);
                        ctx.fillRect(cx - 7 + sway, cy - 11, 3, 2);
                        ctx.fillRect(cx + 6 + sway, cy - 11, 3, 2);
                    } else if (h < 0.045 && tile.elevation > 0.42) {
                        // Sun-baked Saguaro Cactus
                        ctx.fillStyle = 'rgba(0,0,0,0.16)';
                        ctx.fillRect(cx - 3, cy + 2, 7, 2);
                        ctx.fillStyle = '#1e5631';
                        ctx.fillRect(cx - 1, cy - 9, 3, 12);
                        ctx.fillRect(cx - 4, cy - 5, 3, 2);
                        ctx.fillRect(cx - 4, cy - 8, 2, 4);
                        ctx.fillRect(cx + 2, cy - 6, 3, 2);
                        ctx.fillRect(cx + 3, cy - 9, 2, 4);
                        ctx.fillStyle = '#52b788';
                        ctx.fillRect(cx, cy - 8, 1, 9);
                    }
                } else if (tile.type === TileType.SNOW && h > 0.94) {
                    // Sparkling alpine ice crystal spire
                    ctx.fillStyle = 'rgba(50, 95, 130, 0.25)';
                    ctx.fillRect(cx - 4, cy + 1, 9, 3);
                    ctx.fillStyle = '#4895ef';
                    ctx.fillRect(cx - 2, cy - 8, 4, 10);
                    ctx.fillStyle = '#90e0ef';
                    ctx.fillRect(cx - 1, cy - 10, 2, 11);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(cx - 1, cy - 9, 1, 4);
                } else if (tile.type === TileType.MOUNTAIN) {
                    // Dramatic sculpted peak spires breaking up flat mountain plateaus!
                    if (h > 0.87) {
                        ctx.fillStyle = '#2d3338';
                        ctx.fillRect(cx - 7, cy - 4, 14, 8);
                        ctx.fillRect(cx - 5, cy - 9, 10, 6);
                        ctx.fillRect(cx - 3, cy - 13, 6, 5);
                        // Lit NW face
                        ctx.fillStyle = '#a0a9b2';
                        ctx.fillRect(cx - 6, cy - 4, 6, 7);
                        ctx.fillRect(cx - 4, cy - 9, 4, 5);
                        // Shaded SE face
                        ctx.fillStyle = '#535b64';
                        ctx.fillRect(cx, cy - 4, 6, 7);
                        ctx.fillRect(cx, cy - 9, 4, 5);
                        // Snow cap glint on tall peaks
                        ctx.fillStyle = '#f0f5fa';
                        ctx.fillRect(cx - 2, cy - 12, 4, 3);
                    }
                } else if (tile.type === TileType.ASH && h > 0.90) {
                    // Charred dead stump
                    ctx.fillStyle = '#1a1617';
                    ctx.fillRect(cx - 2, cy - 4, 4, 6);
                    ctx.fillStyle = '#332c2d';
                    ctx.fillRect(cx - 1, cy - 3, 2, 4);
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

            if (this.camera.zoom >= 0.42) {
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
        }
        ctx.globalAlpha = 1;
    }

    _drawBuildings(ctx, ai, elapsedTime, nightFactor) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const wave = Math.sin(elapsedTime * 6) > 0 ? 1 : 0;
        const winColor = nightFactor > 0.2 ? '#ffe066' : '#3a2a1e';
        const flicker = Math.sin(elapsedTime * 11) > 0 ? 1 : 0;

        for (let i = 0; i < ai.villages.length; i++) {
            const v = ai.villages[i];
            // Hand-laid pixel cobblestone / stepping-stone / slate / cyan roads linking every building to Town Hall
            const hallX = v.centerX * ts + 8;
            const hallY = v.centerY * ts + 11;
            const roadOutline =
                v.techLevel >= 6 ? 'rgba(18, 68, 78, 0.55)' :
                v.race === RaceId.ELF ? 'rgba(45, 78, 58, 0.45)' :
                v.race === RaceId.DWARF ? 'rgba(30, 36, 48, 0.58)' :
                v.race === RaceId.ORC ? 'rgba(58, 32, 22, 0.52)' :
                'rgba(82, 62, 42, 0.48)';
            const roadStone =
                v.techLevel >= 6 ? 'rgba(114, 239, 221, 0.58)' :
                v.race === RaceId.ELF ? 'rgba(225, 238, 214, 0.72)' :
                v.race === RaceId.DWARF ? 'rgba(118, 128, 140, 0.78)' :
                v.race === RaceId.ORC ? 'rgba(148, 96, 62, 0.68)' :
                'rgba(212, 194, 162, 0.75)';
            const drawPixelSpan = (x1, y1, x2, y2) => {
                const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 4);
                for (let s = 0; s <= steps; s++) {
                    const t = steps === 0 ? 0 : s / steps;
                    const rx = Math.round(x1 + (x2 - x1) * t);
                    const ry = Math.round(y1 + (y2 - y1) * t);
                    ctx.fillStyle = roadOutline;
                    ctx.fillRect(rx - 2, ry - 1, 4, 3);
                    ctx.fillStyle = roadStone;
                    ctx.fillRect(rx - 1, ry - 1, 3, 2);
                }
            };
            for (let j = 0; j < v.buildings.length; j++) {
                const b = v.buildings[j];
                if (b.type === BuildingType.TOWN_HALL) continue;
                const bx = b.x * ts + 8;
                const by = b.y * ts + 11;
                if (Math.hypot(bx - hallX, by - hallY) > ts * 14) continue;
                drawPixelSpan(hallX, hallY, bx, hallY);
                drawPixelSpan(bx, hallY, bx, by);
            }

            for (let j = 0; j < v.buildings.length; j++) {
                const b = v.buildings[j];
                const px = b.x * ts;
                const py = b.y * ts;
                if (px + ts < bounds.left || px > bounds.right || py + ts < bounds.top || py > bounds.bottom) {
                    continue;
                }
                const def = BUILDING_DEFS[b.type];
                const arch = RACES[v.race]?.archStyle || { wall: def.primaryColor, roof: def.roofColor, trim: v.color };

                ctx.save();
                if (b.ruined) {
                    // WorldBox-inspired charred ruin silhouette preserving war/disaster storytelling!
                    ctx.fillStyle = 'rgba(15, 12, 10, 0.34)';
                    ctx.fillRect(px + 2, py + 12, 13, 4);
                    ctx.fillStyle = '#2b2626';
                    ctx.fillRect(px + 2, py + 6, 12, 8);
                    ctx.fillStyle = '#4a4341';
                    ctx.fillRect(px + 3, py + 5, 4, 8);
                    ctx.fillRect(px + 10, py + 7, 3, 6);
                    ctx.fillStyle = '#1a1616';
                    ctx.fillRect(px + 6, py + 9, 4, 5);
                    ctx.fillStyle = '#6c584c';
                    ctx.fillRect(px + 2, py + 8, 9, 1);
                    ctx.restore();
                    continue;
                }
                if (!b.constructed) ctx.globalAlpha = 0.58;

                // Subtle SE hue-shifted contact shadow (skip under bridges sitting on water!)
                if (b.type !== BuildingType.BRIDGE) {
                    ctx.fillStyle = 'rgba(15, 12, 10, 0.30)';
                    ctx.fillRect(px + 2, py + 13, 14, 3);
                    ctx.fillStyle = 'rgba(15, 12, 10, 0.14)';
                    ctx.fillRect(px + 1, py + 12, 15, 2);
                }
                // Crisp outer warm/cool night halo for fire, knowledge & arcane buildings
                if (b.constructed && (b.type === BuildingType.CAMPFIRE || b.type === BuildingType.PORTAL || b.type === BuildingType.WONDER || (nightFactor > 0.2 && (b.type === BuildingType.TOWN_HALL || b.type === BuildingType.TEMPLE || b.type === BuildingType.ACADEMY)))) {
                    ctx.fillStyle = b.type === BuildingType.PORTAL || b.type === BuildingType.WONDER ? 'rgba(114, 239, 221, 0.16)' : 'rgba(255, 209, 102, 0.18)';
                    ctx.fillRect(px - 3, py - 2, 22, 19);
                }

                this._drawRaceBuilding(ctx, b, v, px, py, arch, winColor, wave, flicker, elapsedTime);

                // Hand-crafted 16x16 village micro-props (crates, barrels, lanterns) for lived-in towns
                if (b.constructed && (b.type === BuildingType.MARKET || b.type === BuildingType.WORKSHOP || b.type === BuildingType.TOWN_HALL)) {
                    ctx.fillStyle = '#5c3a21';
                    ctx.fillRect(px + 13, py + 11, 3, 4);
                    ctx.fillStyle = '#a47148';
                    ctx.fillRect(px + 13, py + 11, 2, 2);
                    if (b.type === BuildingType.MARKET) {
                        ctx.fillStyle = '#ffd166';
                        ctx.fillRect(px, py + 12, 2, 2);
                    }
                } else if (b.constructed && (b.type === BuildingType.HARBOR || b.type === BuildingType.FISHING_HUT)) {
                    // Wooden dock mooring bollard & rope coil
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 1, py + 12, 2, 3);
                    ctx.fillStyle = '#d4a373';
                    ctx.fillRect(px + 12, py + 13, 3, 2);
                }

                // Universal Era Visual Evolution Overlay: REAL multi-story architecture upgrades (T3 -> T6)!
                if (b.constructed && b.type === BuildingType.HOUSE) {
                    if (v.techLevel >= 3) {
                        // 2nd story stone/timber expansion with warm windows
                        ctx.fillStyle = v.race === RaceId.ORC ? '#3b1418' : v.race === RaceId.ELF ? '#144532' : '#1e2430';
                        ctx.fillRect(px + 2, py - 2, 12, 6);
                        ctx.fillStyle = v.techLevel >= 5 ? '#495057' : v.race === RaceId.ELF ? '#f4f1de' : v.race === RaceId.DWARF ? '#8d99ae' : v.race === RaceId.ORC ? '#7f5539' : '#e6ccb2';
                        ctx.fillRect(px + 3, py - 1, 10, 4);
                        ctx.fillStyle = v.techLevel >= 6 ? '#72efdd' : winColor;
                        ctx.fillRect(px + 4, py, 2, 2);
                        ctx.fillRect(px + 10, py, 2, 2);
                    }
                    if (v.techLevel >= 5) {
                        // 3rd story Modern Industrial / Skyline tower extension
                        ctx.fillStyle = '#1f2328';
                        ctx.fillRect(px + 3, py - 7, 10, 6);
                        ctx.fillStyle = v.race === RaceId.ELF ? '#2ec4b6' : v.race === RaceId.ORC ? '#6a040f' : '#6c757d';
                        ctx.fillRect(px + 4, py - 6, 8, 4);
                        ctx.fillStyle = v.techLevel >= 6 ? '#72efdd' : '#ffe066';
                        ctx.fillRect(px + 5, py - 5, 2, 2);
                        ctx.fillRect(px + 9, py - 5, 2, 2);
                    }
                    if (v.techLevel >= 6) {
                        // Futuristic Glowing Spire Skyscraper Cap!
                        ctx.fillStyle = '#0f3040';
                        ctx.fillRect(px + 5, py - 11, 6, 5);
                        ctx.fillStyle = Math.sin(elapsedTime * 5 + b.x) > 0 ? '#caf0f8' : '#72efdd';
                        ctx.fillRect(px + 6, py - 12, 4, 2);
                        ctx.fillRect(px + 7, py - 14, 2, 2);
                    }
                } else if (b.constructed && b.type !== BuildingType.FARM && b.type !== BuildingType.WALL && b.type !== BuildingType.WONDER && b.type !== BuildingType.CORRAL && b.type !== BuildingType.WINDMILL && b.type !== BuildingType.NURSERY) {
                    if (v.techLevel >= 4) {
                        ctx.fillStyle = '#ffd166';
                        ctx.fillRect(px + 2, py + 4, 12, 1);
                    }
                    if (v.techLevel >= 5 && nightFactor > 0.15) {
                        ctx.fillStyle = 'rgba(255, 224, 102, 0.35)';
                        ctx.fillRect(px, py + 8, 3, 5);
                        ctx.fillStyle = '#ffe066';
                        ctx.fillRect(px + 1, py + 9, 1, 2);
                    }
                    if (v.techLevel >= 6) {
                        ctx.fillStyle = Math.sin(elapsedTime * 5 + b.x) > 0 ? '#caf0f8' : '#72efdd';
                        ctx.fillRect(px + 7, py - 2, 2, 2);
                    }
                }
                // Live Siege Capture Progress Ring around Town Hall while being captured!
                if (b.type === BuildingType.TOWN_HALL && (v.captureProgress || 0) > 1) {
                    const pct = Math.min(1, v.captureProgress / 100);
                    ctx.beginPath();
                    ctx.arc(px + 8, py + 8, 13, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
                    ctx.strokeStyle = '#ff595e';
                    ctx.lineWidth = 2.4;
                    ctx.stroke();
                    ctx.fillStyle = 'rgba(0,0,0,0.65)';
                    ctx.fillRect(px - 2, py - 11, 20, 4);
                    ctx.fillStyle = '#ff595e';
                    ctx.fillRect(px - 1, py - 10, Math.round(18 * pct), 2);
                }
                ctx.restore();
            }
        }
    }

    /**
     * Distinct architectural silhouettes for all 4 civilized races (Human, Elf, Dwarf, Orc)
     * across all 8 building types (Town Hall, House, Farm, Watchtower, Mine, Temple, Barracks, Market).
     */
    _drawRaceBuilding(ctx, b, v, px, py, arch, winColor, wave, flicker, elapsedTime) {
        const race = v.race;
        const puff = (elapsedTime * 7 + b.x * 3 + b.y) % 10;

        switch (b.type) {
            case BuildingType.TOWN_HALL: {
                if (race === RaceId.ELF) {
                    // Graceful Elven Great-Tree Palace & Ivory Archways
                    ctx.fillStyle = '#5c4033';
                    ctx.fillRect(px + 5, py + 6, 6, 9);
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#0f3d2e';
                    ctx.fillRect(px + 6, py + 9, 4, 5);
                    ctx.fillStyle = '#72efdd'; // glowing moon-window
                    ctx.fillRect(px + 3, py + 7, 2, 2);
                    ctx.fillRect(px + 11, py + 7, 2, 2);
                    // Cascading emerald leaf canopy roof
                    ctx.fillStyle = '#144532';
                    ctx.fillRect(px - 1, py, 18, 6);
                    ctx.fillStyle = '#2d9b72';
                    ctx.fillRect(px, py + 1, 16, 4);
                    ctx.fillRect(px + 2, py - 2, 12, 4);
                    ctx.fillStyle = '#74d6a8';
                    ctx.fillRect(px + 3, py - 1, 6, 2);
                    // Golden spire
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 7, py - 6, 2, 5);
                    ctx.fillStyle = '#caf0f8';
                    ctx.fillRect(px + 7, py - 7, 2, 2);
                } else if (race === RaceId.DWARF) {
                    // Massive Dwarven Mountain Citadel & Molten Vault Gate
                    ctx.fillStyle = '#1f2328';
                    ctx.fillRect(px - 1, py + 2, 18, 13);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px, py + 3, 16, 11);
                    ctx.fillStyle = '#adb5bd'; // carved buttresses
                    ctx.fillRect(px, py + 3, 3, 11);
                    ctx.fillRect(px + 13, py + 3, 3, 11);
                    // Crenellated iron roof
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px - 1, py, 5, 4);
                    ctx.fillRect(px + 6, py - 1, 4, 5);
                    ctx.fillRect(px + 12, py, 5, 4);
                    // Gold-rimmed grand gate with magma glow
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 5, py + 8, 6, 6);
                    ctx.fillStyle = '#1a1210';
                    ctx.fillRect(px + 6, py + 9, 4, 5);
                    ctx.fillStyle = '#ff9f1c';
                    ctx.fillRect(px + 3, py + 6, 2, 2);
                    ctx.fillRect(px + 11, py + 6, 2, 2);
                    // Twin forge chimney smoke
                    ctx.fillStyle = `rgba(210, 215, 220, ${(0.55 - puff * 0.05).toFixed(2)})`;
                    ctx.fillRect(px + 1, py - 2 - Math.floor(puff), 2, 2);
                } else if (race === RaceId.ORC) {
                    // Jagged Orc Warlord Skull Fortress with Curved Tusks
                    ctx.fillStyle = '#1b110d';
                    ctx.fillRect(px, py + 4, 16, 11);
                    ctx.fillStyle = '#6b4226';
                    ctx.fillRect(px + 1, py + 5, 14, 9);
                    // Spiked hide roof
                    ctx.fillStyle = '#3b0a0e';
                    ctx.fillRect(px - 1, py + 1, 18, 5);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 1, py + 2, 14, 3);
                    ctx.fillRect(px + 4, py - 1, 8, 3);
                    // Giant white ivory tusks framing roof
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px - 1, py - 2, 2, 5);
                    ctx.fillRect(px + 15, py - 2, 2, 5);
                    ctx.fillRect(px + 1, py - 3, 1, 2);
                    ctx.fillRect(px + 14, py - 3, 1, 2);
                    // War skull emblem & dark gate
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 6, py + 2, 4, 3);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 7, py + 3, 1, 1);
                    ctx.fillRect(px + 9, py + 3, 1, 1);
                    ctx.fillStyle = '#1a0f0a';
                    ctx.fillRect(px + 5, py + 9, 6, 5);
                    ctx.fillStyle = flicker ? '#ff9f1c' : '#e63946';
                    ctx.fillRect(px + 2, py + 10, 2, 2);
                    ctx.fillRect(px + 12, py + 10, 2, 2);
                } else {
                    // Human European Stone Keep & Pitched Roof
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px, py + 4, 16, 11);
                    ctx.fillStyle = arch.wall;
                    ctx.fillRect(px + 1, py + 5, 14, 9);
                    // Twin corner turrets
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px, py + 2, 3, 12);
                    ctx.fillRect(px + 13, py + 2, 3, 12);
                    // Pitched terracotta/royal roof
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 2, py, 12, 5);
                    ctx.fillStyle = arch.roof;
                    ctx.fillRect(px + 3, py + 1, 10, 3);
                    ctx.fillRect(px + 5, py - 1, 6, 2);
                    // Windows & arched oak door
                    ctx.fillStyle = winColor;
                    ctx.fillRect(px + 4, py + 7, 2, 2);
                    ctx.fillRect(px + 10, py + 7, 2, 2);
                    ctx.fillStyle = '#4a3222';
                    ctx.fillRect(px + 6, py + 9, 4, 5);
                }

                // 6-Stage Civilization Era upgrades layered on top of every race's Town Hall
                if (v.techLevel >= 2) {
                    ctx.fillStyle = v.techLevel >= 4 ? '#ffd166' : v.techLevel === 3 ? '#e9ecef' : '#cd7f32';
                    ctx.fillRect(px + 1, py + 4, 14, 1);
                }
                if (v.techLevel >= 4) {
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 5, py - 3, 6, 2);
                }
                if (v.techLevel >= 5) {
                    ctx.fillStyle = '#2b2d42';
                    ctx.fillRect(px + 4, py - 8, 8, 7);
                    ctx.fillStyle = '#8d99ae';
                    ctx.fillRect(px + 5, py - 7, 6, 5);
                    ctx.fillStyle = '#ffe066';
                    ctx.fillRect(px + 6, py - 6, 1, 1);
                    ctx.fillRect(px + 9, py - 6, 1, 1);
                }
                if (v.techLevel >= 6) {
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(px + 7, py - 13, 2, 6);
                    ctx.fillStyle = Math.sin(elapsedTime * 5) > 0 ? '#caf0f8' : '#48bfe3';
                    ctx.fillRect(px + 5, py - 15, 6, 2);
                    ctx.fillStyle = 'rgba(114, 239, 221, 0.35)';
                    ctx.fillRect(px + 3, py - 16, 10, 4);
                }
                // Kingdom flag banner
                ctx.fillStyle = '#f4ead2';
                ctx.fillRect(px + 7, py - 6, 1, 5);
                ctx.fillStyle = v.color;
                ctx.fillRect(px + 8, py - 6 + wave, 4, 2);
                break;
            }

            case BuildingType.HOUSE: {
                if (race === RaceId.ELF) {
                    // Rounded Living Treehouse / Leaf Dome
                    ctx.fillStyle = '#11291e';
                    ctx.fillRect(px + 3, py + 7, 10, 7);
                    ctx.fillStyle = v.techLevel >= 5 ? '#cad2c5' : '#f4f1de';
                    ctx.fillRect(px + 4, py + 8, 8, 5);
                    // Dome leaf roof
                    ctx.fillStyle = '#144532';
                    ctx.fillRect(px + 1, py + 2, 14, 6);
                    ctx.fillStyle = v.techLevel >= 6 ? '#0f766e' : '#2d9b72';
                    ctx.fillRect(px + 2, py + 3, 12, 4);
                    ctx.fillRect(px + 4, py + 1, 8, 2);
                    ctx.fillStyle = '#74d6a8';
                    ctx.fillRect(px + 4, py + 2, 4, 2);
                    // Round warm doorway & glowing lantern
                    ctx.fillStyle = '#3a2a1e';
                    ctx.fillRect(px + 7, py + 9, 2, 4);
                    ctx.fillStyle = v.techLevel >= 6 ? '#72efdd' : '#ffd166';
                    ctx.fillRect(px + 11, py + 7, 2, 2);
                } else if (race === RaceId.DWARF) {
                    // Low Wide Stone Hearth Bunker
                    ctx.fillStyle = '#1f2328';
                    ctx.fillRect(px + 1, py + 5, 14, 9);
                    ctx.fillStyle = v.techLevel >= 5 ? '#495057' : '#8d99ae';
                    ctx.fillRect(px + 2, py + 6, 12, 7);
                    // Curved stone dome roof
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 2, py + 4, 12, 3);
                    ctx.fillRect(px + 4, py + 3, 8, 1);
                    // Riveted bronze door & amber hearth glow
                    ctx.fillStyle = '#cd7f32';
                    ctx.fillRect(px + 6, py + 9, 4, 4);
                    ctx.fillStyle = v.techLevel >= 6 ? '#72efdd' : '#ff9f1c';
                    ctx.fillRect(px + 3, py + 8, 2, 2);
                    // Iron chimney + smoke
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 11, py + 1, 2, 4);
                    ctx.fillStyle = `rgba(220, 224, 230, ${(0.55 - puff * 0.05).toFixed(2)})`;
                    ctx.fillRect(px + 11 + Math.sin(elapsedTime * 2 + b.x) * 1.5, py - Math.floor(puff), 2, 2);
                } else if (race === RaceId.ORC) {
                    // Spiked Hide War Tent / Teepee
                    ctx.fillStyle = '#1b110d';
                    ctx.fillRect(px + 2, py + 11, 12, 3);
                    // Crossed bone poles at apex
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 6, py + 1, 1, 3);
                    ctx.fillRect(px + 9, py + 1, 1, 3);
                    // Triangular hide tent
                    ctx.fillStyle = '#5c1418';
                    ctx.fillRect(px + 2, py + 9, 12, 4);
                    ctx.fillRect(px + 4, py + 6, 8, 3);
                    ctx.fillRect(px + 6, py + 3, 4, 3);
                    ctx.fillStyle = '#a4242b';
                    ctx.fillRect(px + 3, py + 9, 10, 3);
                    ctx.fillRect(px + 5, py + 6, 6, 3);
                    // Dark tent flap
                    ctx.fillStyle = '#1a0f0a';
                    ctx.fillRect(px + 7, py + 9, 2, 4);
                    // Small campfire ember outside
                    ctx.fillStyle = flicker ? '#ffd166' : '#e63946';
                    ctx.fillRect(px + 13, py + 11, 2, 2);
                } else {
                    // Human Classic Timber Cottage
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 2, py + 6, 12, 8);
                    ctx.fillStyle = v.techLevel >= 5 ? '#495057' : arch.wall;
                    ctx.fillRect(px + 3, py + 7, 10, 6);
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 1, py + 3, 14, 5);
                    ctx.fillStyle = v.techLevel >= 6 ? '#1f4e5f' : v.techLevel >= 5 ? '#2b2d42' : arch.roof;
                    ctx.fillRect(px + 2, py + 4, 12, 3);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 10, py + 1, 2, 3);
                    ctx.fillStyle = v.techLevel >= 6 ? '#72efdd' : winColor;
                    ctx.fillRect(px + 4, py + 8, 2, 2);
                    ctx.fillStyle = '#3a2a1e';
                    ctx.fillRect(px + 8, py + 9, 2, 4);
                    ctx.fillStyle = `rgba(235, 240, 245, ${(0.55 - puff * 0.05).toFixed(2)})`;
                    ctx.fillRect(px + 10 + Math.sin(elapsedTime * 2 + b.x) * 1.5, py - Math.floor(puff), 2, 2);
                }
                break;
            }

            case BuildingType.FARM: {
                if (race === RaceId.ELF) {
                    // Lush Enchanted Herb & Blossom Garden
                    ctx.fillStyle = '#1e4620';
                    ctx.fillRect(px + 1, py + 2, 14, 12);
                    ctx.fillStyle = '#38763d';
                    ctx.fillRect(px + 2, py + 3, 12, 10);
                    ctx.fillStyle = '#ff8fab'; // pink blossoms
                    ctx.fillRect(px + 3, py + 4, 2, 2);
                    ctx.fillRect(px + 10, py + 5, 2, 2);
                    ctx.fillStyle = '#72efdd'; // glowing moon-herbs
                    ctx.fillRect(px + 7, py + 8, 2, 2);
                    ctx.fillRect(px + 3, py + 10, 2, 2);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 11, py + 10, 2, 2);
                } else if (race === RaceId.DWARF) {
                    // Subterranean Glowing Mushroom Terrace
                    ctx.fillStyle = '#25292e';
                    ctx.fillRect(px + 1, py + 2, 14, 12);
                    ctx.fillStyle = '#3b424c';
                    ctx.fillRect(px + 2, py + 3, 12, 10);
                    // Glowing blue, amber & violet cave mushrooms
                    ctx.fillStyle = '#48bfe3';
                    ctx.fillRect(px + 3, py + 5, 4, 2);
                    ctx.fillRect(px + 4, py + 7, 2, 2);
                    ctx.fillStyle = '#f4a261';
                    ctx.fillRect(px + 9, py + 4, 4, 2);
                    ctx.fillRect(px + 10, py + 6, 2, 2);
                    ctx.fillStyle = '#c77dff';
                    ctx.fillRect(px + 6, py + 9, 4, 2);
                    ctx.fillRect(px + 7, py + 11, 2, 2);
                } else if (race === RaceId.ORC) {
                    // Boar Pen & Crimson Root Patch
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 1, py + 2, 14, 12);
                    ctx.fillStyle = '#5c3a21';
                    ctx.fillRect(px + 2, py + 3, 12, 10);
                    // Timber corner fence posts
                    ctx.fillStyle = '#8d5524';
                    ctx.fillRect(px + 1, py + 1, 2, 4);
                    ctx.fillRect(px + 13, py + 1, 2, 4);
                    ctx.fillRect(px + 1, py + 11, 2, 4);
                    ctx.fillRect(px + 13, py + 11, 2, 4);
                    // Crimson root crops / mud trough
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 4, py + 5, 3, 2);
                    ctx.fillRect(px + 9, py + 9, 3, 2);
                    ctx.fillStyle = '#6a994e';
                    ctx.fillRect(px + 4, py + 4, 2, 1);
                    ctx.fillRect(px + 10, py + 8, 2, 1);
                } else {
                    // Human Golden Wheat Rows + Tiny Fence
                    ctx.fillStyle = '#5c3d28';
                    ctx.fillRect(px + 1, py + 2, 14, 12);
                    ctx.fillStyle = '#7f5539';
                    ctx.fillRect(px + 2, py + 3, 12, 10);
                    ctx.fillStyle = '#e9c46a';
                    ctx.fillRect(px + 2, py + 4, 12, 2);
                    ctx.fillRect(px + 2, py + 8, 12, 2);
                    ctx.fillRect(px + 2, py + 11, 12, 2);
                    ctx.fillStyle = '#d4a373';
                    ctx.fillRect(px + 1, py + 2, 1, 12);
                }
                break;
            }

            case BuildingType.WATCHTOWER: {
                if (race === RaceId.ELF) {
                    // Slender Ivory Spire Lookout with Emerald Beacon
                    ctx.fillStyle = '#11291e';
                    ctx.fillRect(px + 5, py + 2, 6, 13);
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 6, py + 3, 4, 11);
                    ctx.fillStyle = '#2d9b72';
                    ctx.fillRect(px + 4, py, 8, 4);
                    ctx.fillRect(px + 5, py - 2, 6, 2);
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(px + 7, py - 5, 2, 3);
                } else if (race === RaceId.DWARF) {
                    // Squat Armored Iron Cannon Bastion
                    ctx.fillStyle = '#1f2328';
                    ctx.fillRect(px + 2, py + 4, 12, 11);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 3, py + 5, 10, 9);
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 2, py + 2, 12, 4);
                    // Cannon barrel protruding side
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 11, py + 5, 5, 3);
                    ctx.fillStyle = '#f4a261';
                    ctx.fillRect(px + 6, py + 8, 4, 2);
                } else if (race === RaceId.ORC) {
                    // Jagged Timber & Bone Guard Scaffold
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 4, py + 5, 2, 10);
                    ctx.fillRect(px + 10, py + 5, 2, 10);
                    ctx.fillStyle = '#6b4226';
                    ctx.fillRect(px + 2, py + 2, 12, 5);
                    ctx.fillStyle = '#f8f9fa'; // bone spikes
                    ctx.fillRect(px + 2, py, 1, 3);
                    ctx.fillRect(px + 13, py, 1, 3);
                    ctx.fillStyle = flicker ? '#ffd166' : '#e63946'; // signal fire basket
                    ctx.fillRect(px + 6, py - 1, 4, 3);
                } else {
                    // Human Stone Guard Tower
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 3, py + 2, 10, 13);
                    ctx.fillStyle = v.techLevel >= 5 ? '#8d99ae' : '#adb5bd';
                    ctx.fillRect(px + 4, py + 3, 8, 11);
                    ctx.fillStyle = v.color;
                    ctx.fillRect(px + 3, py, 10, 4);
                    ctx.fillStyle = '#1b1d1f';
                    ctx.fillRect(px + 7, py + 6, 2, 3);
                    ctx.fillStyle = '#f4ead2';
                    ctx.fillRect(px + 7, py - 5, 1, 5);
                    ctx.fillStyle = v.color;
                    ctx.fillRect(px + 8, py - 5 + wave, 4, 2);
                }
                if (v.techLevel >= 6) {
                    // Futuristic Plasma Beacon Turret!
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(px + 6, py - 6, 4, 4);
                    ctx.fillStyle = '#caf0f8';
                    ctx.fillRect(px + 7, py - 5, 2, 2);
                }
                break;
            }

            case BuildingType.MINE: {
                if (race === RaceId.ELF) {
                    // Starlight Crystal Grotto
                    ctx.fillStyle = '#3b4a46';
                    ctx.fillRect(px + 2, py + 3, 12, 12);
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 3, py + 4, 10, 10);
                    ctx.fillStyle = '#132a25';
                    ctx.fillRect(px + 5, py + 7, 6, 7);
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(px + 2, py + 9, 3, 4);
                    ctx.fillRect(px + 11, py + 8, 3, 5);
                    ctx.fillStyle = '#caf0f8';
                    ctx.fillRect(px + 3, py + 9, 1, 2);
                } else if (race === RaceId.DWARF) {
                    // Monumental Runic Deep-Mine Gate with Gold Ore
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px, py + 2, 16, 13);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 1, py + 3, 14, 11);
                    ctx.fillStyle = '#f4a261'; // rune pillars
                    ctx.fillRect(px + 3, py + 5, 2, 9);
                    ctx.fillRect(px + 11, py + 5, 2, 9);
                    ctx.fillStyle = '#14171a';
                    ctx.fillRect(px + 5, py + 7, 6, 7);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 10, py + 11, 3, 2);
                    ctx.fillRect(px + 2, py + 11, 2, 2);
                } else if (race === RaceId.ORC) {
                    // Crude Timber Excavation Pit
                    ctx.fillStyle = '#2d241f';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#4a4e69';
                    ctx.fillRect(px + 3, py + 6, 10, 8);
                    ctx.fillStyle = '#14100d';
                    ctx.fillRect(px + 5, py + 8, 6, 6);
                    ctx.fillStyle = '#8d5524';
                    ctx.fillRect(px + 2, py + 2, 2, 11);
                    ctx.fillRect(px + 2, py + 3, 10, 2);
                } else {
                    // Human Timber Quarry Shaft
                    ctx.fillStyle = '#25292d';
                    ctx.fillRect(px + 1, py + 3, 14, 12);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 2, py + 4, 12, 10);
                    ctx.fillStyle = '#14171a';
                    ctx.fillRect(px + 5, py + 8, 6, 6);
                    ctx.fillStyle = '#b08968';
                    ctx.fillRect(px + 4, py + 7, 8, 2);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 10, py + 9, 2, 2);
                }
                break;
            }

            case BuildingType.TEMPLE: {
                if (race === RaceId.ELF) {
                    // Sacred Moonwell Spirit Shrine
                    ctx.fillStyle = '#e9ecef';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#48bfe3';
                    ctx.fillRect(px + 4, py + 7, 8, 5);
                    ctx.fillStyle = Math.sin(elapsedTime * 4) > 0 ? '#caf0f8' : '#72efdd';
                    ctx.fillRect(px + 5, py + 8, 6, 3);
                    // Pink blossom arch above
                    ctx.fillStyle = '#ff8fab';
                    ctx.fillRect(px + 2, py + 1, 12, 3);
                    ctx.fillRect(px + 4, py - 1, 8, 2);
                } else if (race === RaceId.DWARF) {
                    // Runic Ancestor Obelisk & Forge Altar
                    ctx.fillStyle = '#1f2328';
                    ctx.fillRect(px + 4, py + 1, 8, 13);
                    ctx.fillStyle = '#495057';
                    ctx.fillRect(px + 5, py + 2, 6, 11);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 7, py + 4, 2, 7);
                    ctx.fillStyle = '#ff9f1c';
                    ctx.fillRect(px + 2, py + 10, 2, 3);
                    ctx.fillRect(px + 12, py + 10, 2, 3);
                } else if (race === RaceId.ORC) {
                    // Blood Totem & Skull Altar
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 6, py + 1, 4, 13);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 3, py + 4, 10, 3);
                    ctx.fillStyle = '#f8f9fa'; // skull top
                    ctx.fillRect(px + 6, py - 1, 4, 3);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 7, py, 1, 1);
                    ctx.fillRect(px + 9, py, 1, 1);
                    ctx.fillStyle = flicker ? '#ffd166' : '#e63946';
                    ctx.fillRect(px + 2, py + 11, 3, 2);
                    ctx.fillRect(px + 11, py + 11, 3, 2);
                } else {
                    // Human White-Gold Cathedral Chapel
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 2, py + 4, 12, 11);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 3, py + 5, 10, 9);
                    ctx.fillStyle = '#3a86ff'; // stained glass rose window
                    ctx.fillRect(px + 6, py + 6, 4, 4);
                    ctx.fillStyle = '#ffd166'; // golden bell steeple cross
                    ctx.fillRect(px + 7, py - 3, 2, 6);
                    ctx.fillRect(px + 5, py - 1, 6, 2);
                }
                break;
            }

            case BuildingType.BARRACKS: {
                if (race === RaceId.ELF) {
                    // Archer Canopy Pavilion with Target Post
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(px + 1, py + 2, 14, 5);
                    ctx.fillStyle = '#52b788';
                    ctx.fillRect(px + 2, py + 3, 12, 3);
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 3, py + 7, 2, 7);
                    ctx.fillRect(px + 11, py + 7, 2, 7);
                    // Bullseye target
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 6, py + 8, 4, 4);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 7, py + 9, 2, 2);
                } else if (race === RaceId.DWARF) {
                    // Great Steam Forge & Armory
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#495057';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    // Glowing lava furnace mouth
                    ctx.fillStyle = flicker ? '#ffd166' : '#ff6d00';
                    ctx.fillRect(px + 5, py + 9, 6, 4);
                    // Twin chimneys
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 2, py + 1, 3, 4);
                    ctx.fillRect(px + 11, py + 1, 3, 4);
                    ctx.fillStyle = `rgba(220, 224, 230, ${(0.55 - puff * 0.05).toFixed(2)})`;
                    ctx.fillRect(px + 2, py - Math.floor(puff), 2, 2);
                } else if (race === RaceId.ORC) {
                    // Spiked Fight Pit / War Arena
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 1, py + 4, 14, 10);
                    ctx.fillStyle = '#8a5a32';
                    ctx.fillRect(px + 2, py + 5, 12, 8);
                    ctx.fillStyle = '#f8f9fa'; // perimeter bone spikes
                    ctx.fillRect(px + 2, py + 2, 2, 2);
                    ctx.fillRect(px + 7, py + 2, 2, 2);
                    ctx.fillRect(px + 12, py + 2, 2, 2);
                    ctx.fillStyle = '#e63946'; // blood-stained ring center
                    ctx.fillRect(px + 5, py + 8, 6, 3);
                } else {
                    // Human Stone Knight Garrison
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 1, py + 2, 14, 3);
                    ctx.fillStyle = '#4a3222';
                    ctx.fillRect(px + 6, py + 9, 4, 5);
                    ctx.fillStyle = '#ffd166'; // crossed sword emblem
                    ctx.fillRect(px + 6, py + 6, 4, 2);
                }
                break;
            }

            case BuildingType.MARKET: {
                if (race === RaceId.ELF) {
                    // Lantern Herbal Bazaar with Turquoise Silk Canopy
                    ctx.fillStyle = '#2ec4b6';
                    ctx.fillRect(px + 1, py + 4, 14, 4);
                    ctx.fillStyle = '#cbf3f0';
                    ctx.fillRect(px + 3, py + 4, 3, 4);
                    ctx.fillRect(px + 9, py + 4, 3, 4);
                    ctx.fillStyle = '#7f5539';
                    ctx.fillRect(px + 2, py + 8, 2, 6);
                    ctx.fillRect(px + 12, py + 8, 2, 6);
                    ctx.fillStyle = '#ffd166'; // hanging warm lantern
                    ctx.fillRect(px + 7, py + 8, 2, 2);
                } else if (race === RaceId.DWARF) {
                    // Iron-Banded Treasure Vault / Ore Exchange
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 2, py + 4, 12, 10);
                    ctx.fillStyle = '#8d99ae';
                    ctx.fillRect(px + 3, py + 5, 10, 8);
                    ctx.fillStyle = '#ffd166'; // gold ingot stacks
                    ctx.fillRect(px + 4, py + 10, 3, 2);
                    ctx.fillRect(px + 9, py + 10, 3, 2);
                    ctx.fillRect(px + 6, py + 8, 4, 2);
                } else if (race === RaceId.ORC) {
                    // Raider Loot Camp with Barrels & Banner
                    ctx.fillStyle = '#5c3d28';
                    ctx.fillRect(px + 2, py + 8, 5, 5);
                    ctx.fillRect(px + 9, py + 9, 4, 4);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 2, py + 4, 12, 3);
                    ctx.fillStyle = '#ffd166'; // stolen gold chest
                    ctx.fillRect(px + 6, py + 10, 3, 3);
                } else {
                    // Human Red-and-Cream Striped Guild Market Stall
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 1, py + 4, 14, 4);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 3, py + 4, 2, 4);
                    ctx.fillRect(px + 7, py + 4, 2, 4);
                    ctx.fillRect(px + 11, py + 4, 2, 4);
                    ctx.fillStyle = '#7f5539';
                    ctx.fillRect(px + 2, py + 8, 12, 5);
                    ctx.fillStyle = '#e9c46a';
                    ctx.fillRect(px + 4, py + 9, 3, 2);
                    ctx.fillRect(px + 9, py + 9, 3, 2);
                }
                break;
            }

            case BuildingType.WORKSHOP: {
                if (race === RaceId.ELF) {
                    // Bioluminescent Glass Conservatory / Artisan Atelier
                    ctx.fillStyle = '#1b4332';
                    ctx.fillRect(px + 1, py + 5, 14, 9);
                    ctx.fillStyle = '#90e0ef';
                    ctx.fillRect(px + 2, py + 6, 12, 7);
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(px + 1, py + 3, 14, 3);
                    ctx.fillRect(px + 4, py + 1, 8, 2);
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(px + 6, py + 8, 4, 3);
                } else if (race === RaceId.DWARF) {
                    // Heavy Copper Foundry / Exo-Forge with Steam Stacks
                    ctx.fillStyle = '#1f2328';
                    ctx.fillRect(px, py + 4, 16, 11);
                    ctx.fillStyle = '#5c636a';
                    ctx.fillRect(px + 1, py + 5, 14, 9);
                    ctx.fillStyle = '#cd7f32'; // copper gear/trim
                    ctx.fillRect(px + 2, py + 6, 4, 4);
                    ctx.fillStyle = flicker ? '#ffd166' : '#ff6d00';
                    ctx.fillRect(px + 9, py + 9, 4, 4);
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 1, py - 2, 3, 7);
                    ctx.fillRect(px + 12, py - 1, 3, 6);
                    ctx.fillStyle = `rgba(225, 232, 240, ${(0.6 - puff * 0.05).toFixed(2)})`;
                    ctx.fillRect(px + 1, py - 4 - Math.floor(puff), 3, 2);
                } else if (race === RaceId.ORC) {
                    // Smokey War-Cart Foundry with Iron Anvil
                    ctx.fillStyle = '#2d241f';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#5c3a21';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 4, py + 9, 5, 4);
                    ctx.fillStyle = flicker ? '#ff9f1c' : '#e63946';
                    ctx.fillRect(px + 10, py + 9, 3, 3);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 12, py + 2, 2, 3);
                } else {
                    // Human Red-Brick Clockwork Workshop
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#9b4f3d';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#495057';
                    ctx.fillRect(px + 1, py + 2, 14, 3);
                    ctx.fillStyle = '#ffd166'; // brass gear sign
                    ctx.fillRect(px + 6, py + 6, 4, 4);
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 11, py - 2, 3, 6);
                    ctx.fillStyle = `rgba(225, 232, 240, ${(0.55 - puff * 0.05).toFixed(2)})`;
                    ctx.fillRect(px + 11, py - 4 - Math.floor(puff), 2, 2);
                }
                break;
            }

            case BuildingType.HARBOR: {
                // Timber dock piers extending toward water
                ctx.fillStyle = '#5c3d28';
                ctx.fillRect(px + 1, py + 9, 14, 5);
                ctx.fillStyle = '#8d5524';
                ctx.fillRect(px + 2, py + 10, 12, 3);
                if (race === RaceId.ELF) {
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 3, py + 3, 4, 8);
                    ctx.fillStyle = '#2ec4b6';
                    ctx.fillRect(px + 7, py + 5, 6, 4);
                } else if (race === RaceId.DWARF) {
                    ctx.fillStyle = '#495057';
                    ctx.fillRect(px + 2, py + 4, 12, 6);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 5, py + 5, 6, 3);
                } else if (race === RaceId.ORC) {
                    ctx.fillStyle = '#6b4226';
                    ctx.fillRect(px + 3, py + 4, 10, 6);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 6, py + 1, 5, 4);
                } else {
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 4, py + 2, 5, 6);
                    ctx.fillStyle = '#3a86ff';
                    ctx.fillRect(px + 9, py + 3, 4, 2);
                }
                break;
            }

            case BuildingType.WALL: {
                if (race === RaceId.ELF) {
                    // Living Thorned Emerald Hedge Barrier
                    ctx.fillStyle = '#144532';
                    ctx.fillRect(px, py + 5, 16, 9);
                    ctx.fillStyle = '#2d9b72';
                    ctx.fillRect(px + 1, py + 6, 14, 7);
                    ctx.fillStyle = '#74d6a8';
                    ctx.fillRect(px + 2, py + 5, 5, 2);
                    ctx.fillRect(px + 9, py + 5, 5, 2);
                } else if (race === RaceId.DWARF) {
                    // Interlocking Heavy Granite Wall
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px, py + 4, 16, 10);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 1, py + 5, 14, 8);
                    ctx.fillStyle = '#cd7f32';
                    ctx.fillRect(px + 1, py + 8, 14, 1);
                } else if (race === RaceId.ORC) {
                    // Jagged Crimson Palisade Spikes
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px, py + 6, 16, 8);
                    ctx.fillStyle = '#6b4226';
                    ctx.fillRect(px + 1, py + 4, 3, 10);
                    ctx.fillRect(px + 6, py + 3, 4, 11);
                    ctx.fillRect(px + 12, py + 4, 3, 10);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 2, py + 2, 1, 2);
                    ctx.fillRect(px + 7, py + 1, 2, 2);
                    ctx.fillRect(px + 13, py + 2, 1, 2);
                } else {
                    // Human Crenellated Stone Rampart
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px, py + 5, 16, 9);
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px + 1, py + 6, 14, 7);
                    ctx.fillStyle = '#dee2e6';
                    ctx.fillRect(px + 1, py + 3, 3, 3);
                    ctx.fillRect(px + 6, py + 3, 4, 3);
                    ctx.fillRect(px + 12, py + 3, 3, 3);
                }
                break;
            }

            case BuildingType.ACADEMY: {
                if (race === RaceId.ELF) {
                    // White-Marble Starlight Observatory Dome
                    ctx.fillStyle = '#144532';
                    ctx.fillRect(px + 2, py + 4, 12, 11);
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 3, py + 5, 10, 9);
                    ctx.fillStyle = '#48bfe3';
                    ctx.fillRect(px + 3, py + 1, 10, 5);
                    ctx.fillRect(px + 5, py - 1, 6, 2);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 7, py - 3, 2, 2);
                } else if (race === RaceId.DWARF) {
                    // Brass Gear Engineering Hall
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#8d99ae';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 5, py + 2, 6, 6);
                    ctx.fillStyle = '#cd7f32';
                    ctx.fillRect(px + 6, py + 3, 4, 4);
                } else if (race === RaceId.ORC) {
                    // Shaman Bone-Lore Hut with Glowing Crystal
                    ctx.fillStyle = '#2d241f';
                    ctx.fillRect(px + 2, py + 5, 12, 10);
                    ctx.fillStyle = '#7f5539';
                    ctx.fillRect(px + 3, py + 6, 10, 8);
                    ctx.fillStyle = '#c77dff';
                    ctx.fillRect(px + 6, py + 1, 4, 5);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 2, py + 2, 2, 3);
                    ctx.fillRect(px + 12, py + 2, 2, 3);
                } else {
                    // Human Clocktower Academy
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 3, py + 1, 10, 14);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 4, py + 2, 8, 12);
                    ctx.fillStyle = '#3a86ff';
                    ctx.fillRect(px + 2, py - 1, 12, 3);
                    ctx.fillStyle = '#ffd166'; // round clock face
                    ctx.fillRect(px + 6, py + 4, 4, 4);
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 8, py + 5, 1, 2);
                }
                break;
            }

            case BuildingType.WONDER: {
                const pulseCol = Math.sin(elapsedTime * 5) > 0 ? '#caf0f8' : '#72efdd';
                // Ambient radiant ground halo for every race's Wonder!
                ctx.fillStyle = race === RaceId.ORC ? 'rgba(230, 57, 70, 0.24)' : 'rgba(114, 239, 221, 0.24)';
                ctx.fillRect(px - 3, py - 2, 22, 18);
                if (race === RaceId.ELF) {
                    // Great Starlight World-Tree Monument
                    ctx.fillStyle = '#5c4033';
                    ctx.fillRect(px + 5, py + 3, 6, 12);
                    ctx.fillStyle = '#2d9b72';
                    ctx.fillRect(px - 2, py - 7, 20, 11);
                    ctx.fillRect(px + 1, py - 12, 14, 6);
                    ctx.fillStyle = pulseCol;
                    ctx.fillRect(px + 2, py - 9, 3, 3);
                    ctx.fillRect(px + 11, py - 8, 3, 3);
                    ctx.fillRect(px + 6, py - 15, 4, 4);
                } else if (race === RaceId.DWARF) {
                    // Volcanic Plasma Reactor Bastion
                    ctx.fillStyle = '#1f2328';
                    ctx.fillRect(px - 1, py - 3, 18, 18);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 1, py - 1, 14, 14);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 2, py - 6, 12, 3);
                    ctx.fillStyle = pulseCol;
                    ctx.fillRect(px + 5, py + 2, 6, 8);
                    ctx.fillRect(px + 6, py - 10, 4, 5);
                } else if (race === RaceId.ORC) {
                    // Blood-Crystal Obelisk Spire
                    ctx.fillStyle = '#2d0608';
                    ctx.fillRect(px + 3, py - 9, 10, 24);
                    ctx.fillStyle = '#9b2226';
                    ctx.fillRect(px + 5, py - 7, 6, 20);
                    ctx.fillStyle = Math.sin(elapsedTime * 6) > 0 ? '#ff595e' : '#ffd166';
                    ctx.fillRect(px + 6, py - 14, 4, 7);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px, py + 5, 3, 6);
                    ctx.fillRect(px + 13, py + 5, 3, 6);
                } else {
                    // Human Aether Sun-Spire Citadel
                    ctx.fillStyle = '#1b263b';
                    ctx.fillRect(px + 2, py - 5, 12, 20);
                    ctx.fillStyle = '#e0e1dd';
                    ctx.fillRect(px + 3, py - 4, 10, 18);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 1, py - 6, 14, 3);
                    ctx.fillStyle = pulseCol;
                    ctx.fillRect(px + 6, py - 15, 4, 9);
                    ctx.fillRect(px + 4, py - 13, 8, 3);
                }
                break;
            }

            case BuildingType.CAMPFIRE: {
                if (race === RaceId.ELF) {
                    // Whispering Mossy Stone Circle with Glowing Spirit Wisps
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(px + 2, py + 6, 12, 7);
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px + 2, py + 7, 2, 4);
                    ctx.fillRect(px + 12, py + 7, 2, 4);
                    ctx.fillRect(px + 6, py + 11, 4, 2);
                    ctx.fillStyle = Math.sin(elapsedTime * 5) > 0 ? '#72efdd' : '#b7e4c7';
                    ctx.fillRect(px + 6, py + 5, 4, 4);
                } else if (race === RaceId.DWARF) {
                    // Rune-Carved Cavern Brazier & Coal Bowl
                    ctx.fillStyle = '#343a40';
                    ctx.fillRect(px + 3, py + 8, 10, 5);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 4, py + 9, 8, 3);
                    ctx.fillStyle = flicker ? '#ffd166' : '#ff6d00';
                    ctx.fillRect(px + 5, py + 5, 6, 4);
                } else if (race === RaceId.ORC) {
                    // Primal War-Drum & Tribal Bonfire
                    ctx.fillStyle = '#5c3d28';
                    ctx.fillRect(px + 2, py + 9, 5, 4);
                    ctx.fillStyle = '#e9ecef';
                    ctx.fillRect(px + 2, py + 8, 5, 2);
                    ctx.fillStyle = flicker ? '#ffd166' : '#e63946';
                    ctx.fillRect(px + 8, py + 5, 5, 6);
                } else {
                    // Human Storytelling Campfire with Log Benches
                    ctx.fillStyle = '#6f4e37';
                    ctx.fillRect(px + 2, py + 10, 4, 2);
                    ctx.fillRect(px + 10, py + 10, 4, 2);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 5, py + 6, 6, 5);
                    ctx.fillStyle = flicker ? '#fff3b0' : '#ff9f1c';
                    ctx.fillRect(px + 6, py + 5, 4, 4);
                }
                break;
            }

            case BuildingType.LIBRARY: {
                if (race === RaceId.ELF) {
                    // Elder-Tree Scroll Archive
                    ctx.fillStyle = '#5c4033';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#2d9b72';
                    ctx.fillRect(px + 1, py + 2, 14, 4);
                    ctx.fillStyle = '#f4f1de';
                    ctx.fillRect(px + 4, py + 7, 8, 6);
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(px + 7, py + 8, 2, 3);
                } else if (race === RaceId.DWARF) {
                    // Carved Stone Rune Tablet Hall
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 1, py + 3, 14, 12);
                    ctx.fillStyle = '#6c757d';
                    ctx.fillRect(px + 2, py + 4, 12, 10);
                    ctx.fillStyle = '#48bfe3';
                    ctx.fillRect(px + 4, py + 6, 2, 6);
                    ctx.fillRect(px + 7, py + 6, 2, 6);
                    ctx.fillRect(px + 10, py + 6, 2, 6);
                } else if (race === RaceId.ORC) {
                    // Painted Bone-Lore Cave Hut
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(px + 1, py + 5, 14, 10);
                    ctx.fillStyle = '#7f5539';
                    ctx.fillRect(px + 2, py + 6, 12, 8);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 5, py + 3, 6, 3);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 4, py + 8, 8, 2);
                } else {
                    // Human Parchment Library with Blue Roof
                    ctx.fillStyle = '#1b1613';
                    ctx.fillRect(px + 1, py + 4, 14, 11);
                    ctx.fillStyle = '#e6ccb2';
                    ctx.fillRect(px + 2, py + 5, 12, 9);
                    ctx.fillStyle = '#3a86ff';
                    ctx.fillRect(px + 1, py + 1, 14, 4);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 6, py + 7, 4, 4);
                }
                break;
            }

            case BuildingType.MONUMENT: {
                if (race === RaceId.ELF) {
                    // Silver Moonlit Fountain Monument
                    ctx.fillStyle = '#e9ecef';
                    ctx.fillRect(px + 2, py + 9, 12, 5);
                    ctx.fillStyle = '#48bfe3';
                    ctx.fillRect(px + 4, py + 10, 8, 3);
                    ctx.fillStyle = '#caf0f8';
                    ctx.fillRect(px + 7, py + 3, 2, 7);
                    ctx.fillRect(px + 5, py + 4, 6, 2);
                } else if (race === RaceId.DWARF) {
                    // Giant Ancestral Iron Hammer Statue
                    ctx.fillStyle = '#495057';
                    ctx.fillRect(px + 3, py + 11, 10, 4);
                    ctx.fillStyle = '#8d99ae';
                    ctx.fillRect(px + 7, py + 3, 2, 8);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 3, py, 10, 4);
                } else if (race === RaceId.ORC) {
                    // Towering Victory Skull Totem
                    ctx.fillStyle = '#5c3d28';
                    ctx.fillRect(px + 6, py + 2, 4, 12);
                    ctx.fillStyle = '#f8f9fa';
                    ctx.fillRect(px + 5, py - 2, 6, 4);
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(px + 6, py - 1, 1, 1);
                    ctx.fillRect(px + 9, py - 1, 1, 1);
                } else {
                    // Human Golden Knight Statue
                    ctx.fillStyle = '#adb5bd';
                    ctx.fillRect(px + 3, py + 10, 10, 4);
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 6, py + 2, 4, 8);
                    ctx.fillRect(px + 5, py, 6, 3);
                    ctx.fillStyle = '#e9ecef';
                    ctx.fillRect(px + 10, py + 1, 1, 6);
                }
                break;
            }

            case BuildingType.PORTAL: {
                const glow = Math.sin(elapsedTime * 6 + b.x) > 0 ? '#caf0f8' : (race === RaceId.ORC ? '#ff595e' : '#72efdd');
                ctx.fillStyle = race === RaceId.ORC ? 'rgba(230, 57, 70, 0.25)' : 'rgba(114, 239, 221, 0.25)';
                ctx.fillRect(px, py + 1, 16, 14);
                ctx.fillStyle = race === RaceId.DWARF ? '#343a40' : race === RaceId.ELF ? '#e9ecef' : race === RaceId.ORC ? '#2d0608' : '#1b263b';
                ctx.fillRect(px + 2, py + 1, 12, 13);
                ctx.fillStyle = glow;
                ctx.fillRect(px + 4, py + 3, 8, 9);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(px + 6, py + 5, 4, 5);
                break;
            }

            case BuildingType.CORRAL: {
                // Closed 4-edge wooden livestock fence with hay trough & water bowl!
                ctx.fillStyle = '#6c5a3b';
                ctx.fillRect(px, py + 1, 16, 14);
                ctx.fillStyle = '#7cb518'; // grass pasture floor
                ctx.fillRect(px + 1, py + 2, 14, 12);
                // Top & bottom fence rails (with small open gate on bottom)
                ctx.fillStyle = '#3b2416';
                ctx.fillRect(px, py, 16, 2);
                ctx.fillRect(px, py + 13, 5, 2);
                ctx.fillRect(px + 11, py + 13, 5, 2);
                ctx.fillStyle = '#8d5524';
                ctx.fillRect(px, py + 1, 16, 1);
                ctx.fillRect(px, py + 1, 2, 13);
                ctx.fillRect(px + 14, py + 1, 2, 13);
                // Corner posts
                ctx.fillStyle = '#5c3d28';
                ctx.fillRect(px, py - 1, 2, 3);
                ctx.fillRect(px + 14, py - 1, 2, 3);
                ctx.fillRect(px, py + 12, 2, 3);
                ctx.fillRect(px + 14, py + 12, 2, 3);
                // Hay pile & water trough
                ctx.fillStyle = '#e9c46a';
                ctx.fillRect(px + 2, py + 3, 4, 3);
                ctx.fillStyle = '#48bfe3';
                ctx.fillRect(px + 10, py + 3, 3, 2);
                break;
            }

            case BuildingType.WINDMILL: {
                // Tall trapezoidal Windmill tower with 4 smooth rotating sail blades at 60fps!
                ctx.fillStyle = '#2d1a10';
                ctx.fillRect(px + 3, py - 2, 10, 17);
                ctx.fillStyle = '#e6ccb2';
                ctx.fillRect(px + 4, py - 1, 8, 15);
                ctx.fillStyle = '#b5372e';
                ctx.fillRect(px + 3, py - 5, 10, 4);
                ctx.fillStyle = '#4a3222';
                ctx.fillRect(px + 6, py + 9, 4, 5);
                // Rotating wooden sails
                ctx.save();
                ctx.translate(px + 8, py - 1);
                ctx.rotate(elapsedTime * 1.6 + b.x);
                ctx.fillStyle = '#6f4e37';
                ctx.fillRect(-10, -1, 20, 2);
                ctx.fillRect(-1, -10, 2, 20);
                ctx.fillStyle = '#f8f9fa';
                ctx.fillRect(-9, 1, 6, 3);
                ctx.fillRect(3, -4, 6, 3);
                ctx.fillRect(1, 3, 3, 6);
                ctx.fillRect(-4, -9, 3, 6);
                ctx.restore();
                break;
            }

            case BuildingType.NURSERY: {
                // Sacred Elf Moon-Sapling Stone Planter with 3 glowing young trees
                ctx.fillStyle = '#144532';
                ctx.fillRect(px + 1, py + 4, 14, 11);
                ctx.fillStyle = '#f4f1de';
                ctx.fillRect(px + 2, py + 5, 12, 9);
                ctx.fillStyle = '#2d6a4f';
                ctx.fillRect(px + 3, py + 6, 10, 7);
                // 3 glowing moonlit saplings
                const sp = Math.sin(elapsedTime * 4 + b.x) > 0 ? '#caf0f8' : '#72efdd';
                ctx.fillStyle = '#52b788';
                ctx.fillRect(px + 4, py + 5, 2, 4);
                ctx.fillRect(px + 7, py + 3, 2, 6);
                ctx.fillRect(px + 10, py + 6, 2, 3);
                ctx.fillStyle = sp;
                ctx.fillRect(px + 4, py + 4, 2, 1);
                ctx.fillRect(px + 7, py + 2, 2, 2);
                ctx.fillRect(px + 10, py + 5, 2, 1);
                break;
            }

            case BuildingType.TURRET: {
                // 3-Tier Defense Turret: Catapult (T2-T3) -> Cannon (T4-T5) -> Plasma Tesla (T6)!
                ctx.fillStyle = '#1e2430';
                ctx.fillRect(px + 2, py + 4, 12, 11);
                ctx.fillStyle = v.techLevel >= 5 ? '#495057' : '#6c757d';
                ctx.fillRect(px + 3, py + 5, 10, 9);
                if (v.techLevel >= 6) {
                    // Plasma Tesla Coil
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(px + 6, py - 4, 4, 9);
                    ctx.fillStyle = Math.sin(elapsedTime * 8) > 0 ? '#ffffff' : '#72efdd';
                    ctx.fillRect(px + 5, py - 7, 6, 4);
                } else if (v.techLevel >= 4) {
                    // Iron Cannon Bastion
                    ctx.fillStyle = '#cd7f32';
                    ctx.fillRect(px + 3, py + 3, 10, 3);
                    ctx.fillStyle = '#212529';
                    ctx.fillRect(px + 5, py - 1, 11, 4);
                    ctx.fillStyle = '#ff9f1c';
                    ctx.fillRect(px + 15, py, 2, 2);
                } else {
                    // Wooden Catapult
                    ctx.fillStyle = '#6f4e37';
                    ctx.fillRect(px + 2, py + 2, 12, 3);
                    ctx.fillRect(px + 6, py - 2, 4, 5);
                    ctx.fillStyle = '#ced4da';
                    ctx.fillRect(px + 6, py - 4, 3, 3);
                }
                break;
            }
            case BuildingType.WOOD_HUT: {
                ctx.fillStyle = '#2f1f14'; ctx.fillRect(px + 2, py + 6, 12, 9);
                ctx.fillStyle = '#8d6e63'; ctx.fillRect(px + 3, py + 7, 10, 7);
                ctx.fillStyle = '#5c4033'; ctx.fillRect(px + 1, py + 3, 14, 5);
                ctx.fillStyle = '#b07d4f'; ctx.fillRect(px + 10, py + 11, 5, 3);
                break;
            }
            case BuildingType.HUNTER_POST: {
                ctx.fillStyle = '#2f1f14'; ctx.fillRect(px + 2, py + 5, 11, 10);
                ctx.fillStyle = '#a47148'; ctx.fillRect(px + 3, py + 6, 9, 8);
                ctx.fillStyle = '#6f4518'; ctx.fillRect(px + 1, py + 2, 13, 4);
                ctx.fillStyle = '#e63946'; ctx.fillRect(px + 12, py + 7, 3, 5);
                break;
            }
            case BuildingType.TOTEM: {
                ctx.fillStyle = '#2d1c10'; ctx.fillRect(px + 6, py - 2, 4, 17);
                ctx.fillStyle = '#7f4f24'; ctx.fillRect(px + 7, py - 1, 2, 15);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 5, py + 1, 6, 2);
                ctx.fillStyle = '#72efdd'; ctx.fillRect(px + 6, py + 5, 4, 2);
                break;
            }
            case BuildingType.SCOUT_POST: {
                ctx.fillStyle = '#263826'; ctx.fillRect(px + 2, py + 5, 12, 10);
                ctx.fillStyle = '#588157'; ctx.fillRect(px + 3, py + 6, 10, 8);
                ctx.fillStyle = '#dad7cd'; ctx.fillRect(px + 1, py + 2, 14, 4);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 11, py - 4, 1, 7);
                ctx.fillRect(px + 12, py - 4, 4, 3);
                break;
            }
            case BuildingType.GRANARY: {
                ctx.fillStyle = '#3b2416'; ctx.fillRect(px + 2, py + 3, 12, 12);
                ctx.fillStyle = '#ddb892'; ctx.fillRect(px + 3, py + 4, 10, 10);
                ctx.fillStyle = '#b08968'; ctx.fillRect(px + 1, py + 1, 14, 4);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 5, py + 8, 6, 2);
                break;
            }
            case BuildingType.QUARRY: {
                ctx.fillStyle = '#2b3035'; ctx.fillRect(px + 1, py + 6, 14, 9);
                ctx.fillStyle = '#6c757d'; ctx.fillRect(px + 2, py + 7, 12, 7);
                ctx.fillStyle = '#adb5bd'; ctx.fillRect(px + 3, py + 5, 5, 4);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 9, py + 9, 3, 2);
                break;
            }
            case BuildingType.SMITHY: {
                ctx.fillStyle = '#1e2226'; ctx.fillRect(px + 1, py + 5, 14, 10);
                ctx.fillStyle = '#495057'; ctx.fillRect(px + 2, py + 6, 12, 8);
                ctx.fillStyle = '#e85d04'; ctx.fillRect(px + 4, py + 9, 4, 4);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 5, py + 10, 2, 2);
                ctx.fillStyle = '#343a40'; ctx.fillRect(px + 10, py - 2, 3, 7);
                break;
            }
            case BuildingType.GUILD_HALL: {
                ctx.fillStyle = '#2d261a'; ctx.fillRect(px + 1, py + 3, 14, 12);
                ctx.fillStyle = '#f4f1de'; ctx.fillRect(px + 2, py + 4, 12, 10);
                ctx.fillStyle = '#c9a227'; ctx.fillRect(px, py + 1, 16, 4);
                ctx.fillStyle = v.color; ctx.fillRect(px + 6, py + 8, 4, 6);
                break;
            }
            case BuildingType.OBSERVATORY: {
                ctx.fillStyle = '#1b263b'; ctx.fillRect(px + 2, py + 5, 12, 10);
                ctx.fillStyle = '#e9ecef'; ctx.fillRect(px + 3, py + 6, 10, 8);
                ctx.fillStyle = '#3a86ff'; ctx.fillRect(px + 3, py, 10, 6);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 9, py - 3, 5, 2);
                break;
            }
            case BuildingType.FOUNDRY: {
                ctx.fillStyle = '#161a1d'; ctx.fillRect(px + 1, py + 4, 14, 11);
                ctx.fillStyle = '#343a40'; ctx.fillRect(px + 2, py + 5, 12, 9);
                ctx.fillStyle = '#f77f00'; ctx.fillRect(px + 4, py + 8, 5, 4);
                ctx.fillStyle = '#495057'; ctx.fillRect(px + 10, py - 5, 3, 10);
                ctx.fillStyle = '#ced4da'; ctx.fillRect(px + 9, py - 7, 4, 2);
                break;
            }
            case BuildingType.POWER_PLANT: {
                ctx.fillStyle = '#182428'; ctx.fillRect(px + 1, py + 4, 14, 11);
                ctx.fillStyle = '#4a5759'; ctx.fillRect(px + 2, py + 5, 12, 9);
                ctx.fillStyle = Math.sin(elapsedTime * 6) > 0 ? '#72efdd' : '#48bfe3';
                ctx.fillRect(px + 4, py - 3, 3, 8);
                ctx.fillRect(px + 9, py - 3, 3, 8);
                break;
            }
            case BuildingType.HOSPITAL: {
                ctx.fillStyle = '#2b2d42'; ctx.fillRect(px + 2, py + 4, 12, 11);
                ctx.fillStyle = '#f8f9fa'; ctx.fillRect(px + 3, py + 5, 10, 9);
                ctx.fillStyle = '#e63946';
                ctx.fillRect(px + 7, py + 6, 2, 6);
                ctx.fillRect(px + 5, py + 8, 6, 2);
                break;
            }
            case BuildingType.SOLAR_SPIRE: {
                ctx.fillStyle = '#1e2c3a'; ctx.fillRect(px + 4, py + 6, 8, 9);
                ctx.fillStyle = '#f8f9fa'; ctx.fillRect(px + 5, py - 2, 6, 15);
                ctx.fillStyle = '#ffd166'; ctx.fillRect(px + 6, py - 6, 4, 5);
                ctx.fillStyle = '#fff3b0'; ctx.fillRect(px + 7, py - 8, 2, 3);
                break;
            }
            case BuildingType.QUANTUM_CORE: {
                ctx.fillStyle = '#0d1b2a'; ctx.fillRect(px + 1, py + 3, 14, 12);
                ctx.fillStyle = '#1d3557'; ctx.fillRect(px + 2, py + 4, 12, 10);
                ctx.fillStyle = Math.sin(elapsedTime * 7) > 0 ? '#ffffff' : '#48bfe3';
                ctx.fillRect(px + 5, py - 2, 6, 9);
                ctx.fillStyle = '#72efdd'; ctx.fillRect(px + 3, py + 6, 10, 2);
                break;
            }
            case BuildingType.SHIELD_DOME: {
                ctx.fillStyle = '#162c36'; ctx.fillRect(px + 2, py + 7, 12, 8);
                ctx.fillStyle = 'rgba(114, 239, 221, 0.42)';
                ctx.fillRect(px + 1, py + 1, 14, 11);
                ctx.fillRect(px + 3, py - 2, 10, 4);
                ctx.fillStyle = '#e0fbfc'; ctx.fillRect(px + 4, py, 3, 2);
                break;
            }
            case BuildingType.FISHING_HUT: {
                // Wooden pier hut extending out over water with fishing pole & bobber
                ctx.fillStyle = '#3b2416'; ctx.fillRect(px + 2, py + 10, 2, 5); ctx.fillRect(px + 12, py + 10, 2, 5);
                ctx.fillStyle = '#8d5524'; ctx.fillRect(px + 1, py + 9, 14, 3);
                ctx.fillStyle = '#b07d4f'; ctx.fillRect(px + 3, py + 4, 10, 6);
                ctx.fillStyle = '#2a6f97'; ctx.fillRect(px + 2, py + 1, 12, 4);
                ctx.fillStyle = '#e9ecef'; ctx.fillRect(px + 12, py + 5, 4, 1);
                ctx.fillStyle = '#ff595e'; ctx.fillRect(px + 15, py + 9, 2, 2);
                break;
            }
            case BuildingType.BRIDGE: {
                const ts = this.world.tileSize;
                const bx = b.x;
                const by = b.y;
                const isBridgeAt = (tx, ty) => {
                    const t = this.world.getTile(tx, ty);
                    if (!t) return false;
                    return Boolean(t.hasStilts || v.getBuildingAt?.(tx, ty)?.type === BuildingType.BRIDGE);
                };
                const isLandAt = (tx, ty) => Boolean(this.world.getTile(tx, ty)?.isLand());
                const nB = isBridgeAt(bx, by - 1);
                const sB = isBridgeAt(bx, by + 1);
                const eB = isBridgeAt(bx + 1, by);
                const wB = isBridgeAt(bx - 1, by);
                const nL = isLandAt(bx, by - 1);
                const sL = isLandAt(bx, by + 1);
                const eL = isLandAt(bx + 1, by);
                const wL = isLandAt(bx - 1, by);
                const vScore = (nB ? 2 : 0) + (sB ? 2 : 0) + (nL ? 1 : 0) + (sL ? 1 : 0);
                const hScore = (eB ? 2 : 0) + (wB ? 2 : 0) + (eL ? 1 : 0) + (wL ? 1 : 0);
                const vertical = vScore > hScore;
                const isStone = v.techLevel >= 3;

                if (vertical) {
                    // Vertical bridge (North-South planks & side rails)
                    if (isStone) {
                        ctx.fillStyle = '#495057'; ctx.fillRect(px + 3, py, 10, ts);
                        ctx.fillStyle = '#adb5bd'; ctx.fillRect(px + 4, py, 8, ts);
                        ctx.fillStyle = '#dee2e6'; ctx.fillRect(px + 3, py, 2, ts); ctx.fillRect(px + 11, py, 2, ts);
                    } else {
                        ctx.fillStyle = '#3b2416'; ctx.fillRect(px + 4, py, 8, ts);
                        ctx.fillStyle = '#a47148'; ctx.fillRect(px + 5, py, 6, ts);
                        ctx.fillStyle = '#6f4518';
                        ctx.fillRect(px + 5, py + 3, 6, 1);
                        ctx.fillRect(px + 5, py + 7, 6, 1);
                        ctx.fillRect(px + 5, py + 11, 6, 1);
                    }
                } else {
                    // Horizontal bridge (East-West planks & rails)
                    if (isStone) {
                        ctx.fillStyle = '#495057'; ctx.fillRect(px, py + 3, ts, 10);
                        ctx.fillStyle = '#adb5bd'; ctx.fillRect(px, py + 4, ts, 8);
                        ctx.fillStyle = '#dee2e6'; ctx.fillRect(px, py + 3, ts, 2); ctx.fillRect(px, py + 11, ts, 2);
                    } else {
                        ctx.fillStyle = '#3b2416'; ctx.fillRect(px, py + 4, ts, 8);
                        ctx.fillStyle = '#a47148'; ctx.fillRect(px, py + 5, ts, 6);
                        ctx.fillStyle = '#6f4518';
                        ctx.fillRect(px + 3, py + 5, 1, 6);
                        ctx.fillRect(px + 7, py + 5, 1, 6);
                        ctx.fillRect(px + 11, py + 5, 1, 6);
                    }
                }
                break;
            }
            default: {
                // Clean Renaissance-styled architectural fallback for all 52 new v17.0 functional buildings
                const def = BUILDING_DEFS[b.type];
                const wall = def?.primaryColor || arch.wall || '#e6ccb2';
                const roof = def?.roofColor || arch.roof || '#9b2226';
                ctx.fillStyle = '#1b1d24';
                ctx.fillRect(px + 1, py + 4, 14, 11);
                ctx.fillStyle = wall;
                ctx.fillRect(px + 2, py + 5, 12, 9);
                ctx.fillStyle = 'rgba(0,0,0,0.18)';
                ctx.fillRect(px + 9, py + 5, 5, 9); // top-left sunlit right-side shade
                // Pitched tiled roof with trim & sunlit left slope
                ctx.fillStyle = '#1b1d24';
                ctx.fillRect(px, py + 1, 16, 5);
                ctx.fillRect(px + 2, py - 1, 12, 3);
                ctx.fillStyle = roof;
                ctx.fillRect(px + 1, py + 2, 14, 3);
                ctx.fillRect(px + 3, py, 10, 2);
                ctx.fillStyle = 'rgba(255,250,225,0.22)';
                ctx.fillRect(px + 1, py + 2, 7, 1);
                ctx.fillStyle = '#2b201b';
                ctx.fillRect(px + 6, py + 10, 4, 4); // arched doorway
                ctx.fillStyle = winColor;
                ctx.fillRect(px + 3, py + 7, 2, 2);
                ctx.fillRect(px + 11, py + 7, 2, 2);
                break;
            }
        }
    }

    _drawVessels(ctx, ai, elapsedTime = 0) {
        if (!ai?.vessels || ai.vessels.length === 0) return;
        const ts = this.world.tileSize;
        for (const s of ai.vessels) {
            const spec = VESSEL_SPECS[s.race] || VESSEL_SPECS.human;
            const bob = Math.sin(elapsedTime * 3.8 + s.id * 1.7) * 1.0;
            const sx = Math.round(s.x * ts);
            const sy = Math.round(s.y * ts + bob);
            const f = s.facing >= 0 ? 1 : -1;

            if (s.isLarge) {
                // GRAND Ocean Galleon / Explorer Ship (~46x34 px, 3 masts, 2-deck stern castle, 5 cannon ports & crew!)
                if (s.state === 'outbound' || s.state === 'returning') {
                    ctx.fillStyle = 'rgba(224, 247, 250, 0.52)';
                    ctx.fillRect(sx - f * 22, sy + 5, 11, 2);
                    ctx.fillRect(sx - f * 29, sy + 7, 7, 1);
                    ctx.fillRect(sx - f * 25, sy + 2, 6, 1);
                }
                // Heavy deep-water hull shadow
                ctx.fillStyle = 'rgba(8, 22, 42, 0.45)';
                ctx.fillRect(sx - 20, sy + 6, 40, 5);
                // Multi-deck armored wooden/iron hull (3 tiers)
                ctx.fillStyle = spec.hullDark;
                ctx.fillRect(sx - 19, sy + 1, 38, 6);
                ctx.fillRect(sx - 22, sy - 3, 44, 5);
                ctx.fillStyle = spec.hull;
                ctx.fillRect(sx - 18, sy, 36, 5);
                ctx.fillRect(sx - 21, sy - 3, 42, 3);
                // Raised 2-story stern quarterdeck castle + ornate bowsprit figurehead
                const sternX = f > 0 ? sx - 21 : sx + 11;
                ctx.fillStyle = spec.hullDark;
                ctx.fillRect(sternX, sy - 9, 10, 6);
                ctx.fillStyle = spec.hull;
                ctx.fillRect(sternX + 1, sy - 8, 8, 5);
                ctx.fillStyle = '#ffe066'; // glowing stern cabin windows
                ctx.fillRect(sternX + 2, sy - 6, 2, 2);
                ctx.fillRect(sternX + 6, sy - 6, 2, 2);
                // Gilded deck trim & long bowsprit spar
                ctx.fillStyle = spec.trim;
                ctx.fillRect(sx - 20, sy - 3, 40, 1);
                ctx.fillRect(sx + f * 21, sy - 5, 6 * f, 2);
                ctx.fillRect(sx + f * 25, sy - 7, 2 * f, 2);
                // 5 cannon ports along lower gun deck
                ctx.fillStyle = '#181a20';
                for (let cp = -14; cp <= 14; cp += 7) {
                    ctx.fillRect(sx + cp, sy + 2, 2, 2);
                }
                // 3 tall masts & billowing multi-tier Renaissance sails!
                const masts = [
                    { x: sx - f * 10, h: 12, w: 6 },
                    { x: sx,          h: 16, w: 8 },
                    { x: sx + f * 10, h: 11, w: 6 },
                ];
                const sailColor = s.kind === 'expedition' ? '#ffd166' : spec.sail;
                for (let mi = 0; mi < masts.length; mi++) {
                    const m = masts[mi];
                    ctx.fillStyle = '#3b2416';
                    ctx.fillRect(m.x, sy - m.h - 5, 2, m.h + 5);
                    ctx.fillStyle = 'rgba(0,0,0,0.22)';
                    ctx.fillRect(m.x + (f > 0 ? 2 : -m.w - 1), sy - m.h - 3, m.w, m.h - 2);
                    ctx.fillStyle = sailColor;
                    ctx.fillRect(m.x + (f > 0 ? 1 : -m.w), sy - m.h - 4, m.w, m.h - 2);
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(m.x + (f > 0 ? 2 : -m.w + 2), sy - m.h - 3, 2, m.h - 4);
                    if (mi === 1) {
                        // Faction emblem stripe on main center sail!
                        ctx.fillStyle = spec.trim;
                        ctx.fillRect(m.x + (f > 0 ? 3 : -m.w + 3), sy - Math.floor(m.h * 0.6) - 3, 3, 3);
                    }
                }
                // Crimson pioneer pennant on main masthead
                if (s.kind === 'expedition') {
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(sx - f * 6, sy - 22, 6, 3);
                }
                // Visible crew head silhouettes on deck
                const crewDots = Math.min(8, s.passengers.length);
                for (let ci = 0; ci < crewDots; ci++) {
                    ctx.fillStyle = ci === 0 ? '#ffd166' : '#f4e0c8';
                    ctx.fillRect(sx - 14 + ci * 4, sy - 5, 2, 2);
                }
                // Crisp boarding progress badge (e.g. 7/10) while moored awaiting full 10-crew expedition!
                if (s.state === 'boarding') {
                    ctx.fillStyle = 'rgba(15, 20, 28, 0.88)';
                    ctx.fillRect(sx - 14, sy - 32, 28, 10);
                    ctx.fillStyle = s.readyToSail() ? '#80ed99' : '#ffd166';
                    ctx.font = 'bold 8px monospace';
                    ctx.textAlign = 'center';
                    ctx.fillText(`${s.passengers.length}/${s.minCrew}`, sx, sy - 24);
                    ctx.textAlign = 'left';
                }
            } else {
                // Crisp balanced Fishing / Scout Skiff (~18x13 px, curved 2-layer hull, triangular sail, oars & fish gleam)
                if (s.state !== 'docked') {
                    ctx.fillStyle = 'rgba(224, 247, 250, 0.5)';
                    ctx.fillRect(sx - f * 10, sy + 2, 5, 1);
                }
                ctx.fillStyle = 'rgba(8, 22, 42, 0.34)';
                ctx.fillRect(sx - 8, sy + 3, 16, 3);
                ctx.fillStyle = spec.hullDark;
                ctx.fillRect(sx - 8, sy, 16, 4);
                ctx.fillRect(sx - 9, sy - 1, 18, 2);
                ctx.fillStyle = spec.hull;
                ctx.fillRect(sx - 7, sy, 14, 3);
                ctx.fillStyle = spec.trim;
                ctx.fillRect(sx + f * 7, sy - 2, 2, 2);
                // Mast & triangular billowing sail
                ctx.fillStyle = '#3b2416';
                ctx.fillRect(sx, sy - 9, 1, 9);
                ctx.fillStyle = spec.sail;
                ctx.fillRect(sx + (f > 0 ? 1 : -5), sy - 8, 4, 6);
                ctx.fillRect(sx + (f > 0 ? 5 : -6), sy - 5, 1, 3);
                // Tiny fisher silhouette & silver catch gleam on return
                ctx.fillStyle = '#f4e0c8';
                ctx.fillRect(sx - f * 3, sy - 3, 2, 2);
                if (s.state === 'returning') {
                    ctx.fillStyle = '#72efdd';
                    ctx.fillRect(sx - f * 6, sy - 1, 3, 2);
                }
            }
        }
    }

    _drawEntities(ctx, ai, elapsedTime = 0, uiState = {}) {
        const ts = this.world.tileSize;
        const bounds = this.camera.getVisibleBounds();
        const visible = [];

        ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
        const nowTs = elapsedTime;
        const frameDt = Math.min(0.05, Math.max(0.008, this._lastInterpTime !== undefined ? (nowTs - this._lastInterpTime) : 0.016));
        this._lastInterpTime = nowTs;
        const blend = 1 - Math.exp(-frameDt * 12);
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
            visible.push(e);
            ctx.fillRect(wx - 4, wy + 2, 8, 2);
        }

        const hovered = uiState?.hoveredEntity ?? null;
        const focused = uiState?.followTarget ? uiState?.inspectedEntity ?? null : null;

        for (let i = 0; i < visible.length; i++) {
            const e = visible[i];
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
            const isSwimming = Boolean(onTile && onTile.isWater() && !onBridge && !e.canSail(ai) && e.race !== RaceId.CRAB && e.race !== RaceId.DRAGON && e.race !== RaceId.CRABZILLA);
            const isSailing = Boolean(onTile && onTile.isWater() && !onBridge && e.canSail(ai) && e.race !== RaceId.DRAGON && e.race !== RaceId.CRABZILLA);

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
                const pad = e.race === RaceId.CRABZILLA ? 42 : e.race === RaceId.KRAKEN ? 34 : (e.race === RaceId.DRAGON || e.race === RaceId.HYDRA || e.race === RaceId.FROSTWYRM) ? 26 : e.race === RaceId.GOLEM ? 16 : 7;
                const top = e.race === RaceId.CRABZILLA ? 34 : e.race === RaceId.KRAKEN ? 28 : (e.race === RaceId.DRAGON || e.race === RaceId.HYDRA || e.race === RaceId.FROSTWYRM) ? 24 : 11;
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

            if (mythicScale !== 1.0) {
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

        // Pixelated scale factor (smaller bosses zoomed slightly out so they fit cleanly)
        const scale = e.race === RaceId.CRABZILLA ? 1.15 : e.race === RaceId.DRAGON ? 1.85 : e.race === RaceId.GOLEM ? 2.3 : 3.2;
        actx.save();
        actx.translate(Math.round(w / 2), Math.round(h / 2 + (e.race === RaceId.CRABZILLA ? 6 : e.race === RaceId.CRAB ? 4 : 9)));
        actx.scale(scale, scale);
        this._drawSingleEntitySprite(actx, e, 0, 0, 0, 0, e.state === EntityState.DEFEND, ai, 0, performance.now() / 1000, true);
        actx.restore();
    }

    /**
     * Draws a single entity pixel sprite with:
     * - 6–8 frame smooth gait, cape wave & hit-flash
     * - Facing flip (left/right)
     * - Aging silver hair for elders (>75% maxAge)
     * - Crisp NPC faces & live expressions (blink, rest, angry combat, hurt)
     * - 4 visual variants per civilized race & royal Leader regalia
     */
    _drawSingleEntitySprite(ctx, e, wx, wy, bob, step, fighting, ai, lunge, elapsedTime = 0, forceRight = false) {
        const isSoldier = e.role === 'soldier' || e.role === 'leader';
        const isLeader = e.role === 'leader';
        const isElder = typeof e.isElder === 'function' ? e.isElder() : false;
        const v = (e.variant ?? 0) % 4;
        const vTier = e.villageId !== null ? (ai?.getVillage?.(e.villageId)?.techLevel ?? 1) : 1;
        const bladeColor = vTier >= 6 ? '#72efdd' : vTier >= 4 ? '#ffd166' : '#e9ecef';
        const facing = forceRight ? 1 : (e.facing ?? 1);
        const blink = !fighting && e.state !== EntityState.REST && Math.sin(elapsedTime * 1.9 + e.id * 3.1) > 0.96;
        const isHurt = (e.hitFlashTimer ?? 0) > 0;

        ctx.save();
        ctx.translate(wx, wy);
        if (facing < 0) ctx.scale(-1, 1);
        wx = 0;
        wy = 0;

        // Flowing 6-frame royal crimson-gold cape drawn behind Leaders of all civilized races
        if (isLeader) {
            const capeSway = Math.round(Math.sin(elapsedTime * 7 + e.id) * 1.4);
            ctx.fillStyle = '#3b080e';
            ctx.fillRect(wx - 5 - (capeSway > 0 ? 1 : 0), wy - 4 + bob, 10 + Math.abs(capeSway), 7 + Math.max(0, capeSway));
            ctx.fillStyle = '#b5172e';
            ctx.fillRect(wx - 4 - (capeSway > 0 ? 1 : 0), wy - 3 + bob, 8 + Math.abs(capeSway), 5 + Math.max(0, capeSway));
            ctx.fillStyle = '#ffd166'; // golden trim hem
            ctx.fillRect(wx - 4, wy + 1 + bob + Math.max(0, capeSway), 8, 1);
        }

        // Dynamic pixel face & expressions helper
        const drawFace = (headY, eyeColor, isElf = false, isOrc = false) => {
            if (isElf) {
                ctx.fillStyle = '#f7e1c4';
                ctx.fillRect(wx - 3, headY + 1, 1, 2); // pointed ear
            }
            if (isHurt || e.state === EntityState.REST || blink) {
                ctx.fillStyle = '#2b1d12';
                ctx.fillRect(wx - 1, headY + 2, 1, 1);
                ctx.fillRect(wx + 1, headY + 2, 1, 1);
                return;
            }
            ctx.fillStyle = eyeColor;
            ctx.fillRect(wx, headY + 1, 1, 1);
            ctx.fillRect(wx + 2, headY + 1, 1, 1);
            if (fighting) {
                ctx.fillStyle = '#1b1613';
                ctx.fillRect(wx, headY, 1, 1);
                ctx.fillRect(wx + 2, headY, 1, 1);
                if (isOrc) {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(wx, headY + 3, 1, 1);
                    ctx.fillRect(wx + 2, headY + 3, 1, 1);
                }
            }
        };

        switch (e.race) {
            case RaceId.HUMAN: {
                const tunics = ['#3a86ff', '#4f772d', '#8c2d4b', '#a96b3f'];
                const hairs = isElder ? ['#d8dee4', '#cfd6dc', '#e5e9f0', '#b8c0c8'] : ['#5c3d28', '#e9c46a', '#adb5bd', '#2d241f'];
                ctx.fillStyle = '#14100d';
                ctx.fillRect(wx - 3, wy - 7 + bob, 6, 9);
                ctx.fillRect(wx - 2, wy + 1 + step, 2, 2);
                ctx.fillRect(wx + 1, wy + 2 - step, 2, 2);
                ctx.fillStyle = isHurt ? '#ffffff' : (isLeader ? '#9b2226' : tunics[v]);
                ctx.fillRect(wx - 2, wy - 2 + bob, 4, 4);
                if (isLeader) {
                    ctx.fillStyle = '#ffd166'; // golden sash
                    ctx.fillRect(wx - 1, wy - 2 + bob, 2, 3);
                } else if (v === 3) {
                    ctx.fillStyle = '#5c3d28'; // leather smith apron
                    ctx.fillRect(wx - 2, wy + bob, 4, 2);
                }
                ctx.fillStyle = isHurt ? '#ffccd5' : '#f2cc8f';
                ctx.fillRect(wx - 2, wy - 6 + bob, 4, 4);
                drawFace(wy - 6 + bob, '#2b1d12', false, false);
                ctx.fillStyle = isSoldier && !isLeader ? '#ced4da' : hairs[v];
                ctx.fillRect(wx - 2, wy - 7 + bob, 4, 2);
                // Variant 1 worker wears a charming wide straw sun hat
                if (!isSoldier && v === 1) {
                    ctx.fillStyle = '#e9c46a';
                    ctx.fillRect(wx - 4, wy - 7 + bob, 8, 2);
                    ctx.fillStyle = '#f4d35e';
                    ctx.fillRect(wx - 2, wy - 8 + bob, 4, 1);
                }
                // Soldier red knight crest plume
                if (isSoldier && !isLeader) {
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(wx - 1, wy - 9 + bob, 2, 2);
                }
                if (isSoldier || fighting) {
                    ctx.fillStyle = isLeader ? '#ffd166' : bladeColor;
                    ctx.fillRect(wx + 3 + lunge, wy - 6 + bob, 1, 5);
                    if (isLeader) {
                        ctx.fillStyle = '#e63946'; // ruby scepter gem
                        ctx.fillRect(wx + 3 + lunge, wy - 7 + bob, 1, 1);
                    }
                    if (fighting && lunge > 0) {
                        ctx.fillStyle = 'rgba(255, 248, 210, 0.85)';
                        ctx.fillRect(wx + 4, wy - 7 + bob, 3, 2);
                        ctx.fillRect(wx + 5, wy - 5 + bob, 2, 2);
                    }
                    ctx.fillStyle = isLeader ? '#ffd166' : '#8d5524';
                    ctx.fillRect(wx - 4, wy - 2 + bob, 2, 4);
                }
                break;
            }

            case RaceId.ELF: {
                const cloaks = ['#2ec4b6', '#386641', '#7b2cbf', '#6a994e'];
                const hairs = isElder ? ['#e9ecef', '#dee2e6', '#f8f9fa', '#ced4da'] : ['#ffd166', '#8d5524', '#e9ecef', '#bc6c25'];
                ctx.fillStyle = '#11291e';
                ctx.fillRect(wx - 3, wy - 8 + bob, 6, 10);
                ctx.fillRect(wx - 2, wy + 1 + step, 2, 2);
                ctx.fillRect(wx + 1, wy + 2 - step, 2, 2);
                ctx.fillStyle = isHurt ? '#ffffff' : (isLeader ? '#0f766e' : cloaks[v]);
                ctx.fillRect(wx - 2, wy - 3 + bob, 4, 5);
                if (isLeader) {
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(wx - 2, wy - 3 + bob, 4, 1);
                }
                ctx.fillStyle = isHurt ? '#ffccd5' : '#f7e1c4';
                ctx.fillRect(wx - 2, wy - 7 + bob, 4, 4);
                drawFace(wy - 7 + bob, '#0f766e', true, false);
                ctx.fillStyle = hairs[v];
                ctx.fillRect(wx - 2, wy - 8 + bob, 4, 2);
                // Druid hood for variant 1
                if (!isLeader && v === 1) {
                    ctx.fillStyle = '#2d6a4f';
                    ctx.fillRect(wx - 3, wy - 8 + bob, 6, 2);
                }
                // Quiver on back for variant 3 ranger
                if (v === 3) {
                    ctx.fillStyle = '#7f5539';
                    ctx.fillRect(wx - 4, wy - 4 + bob, 1, 4);
                }
                if (isSoldier || fighting) {
                    ctx.fillStyle = isLeader ? '#72efdd' : '#b08968';
                    ctx.fillRect(wx + 3 + lunge, wy - 6 + bob, 1, 5);
                }
                break;
            }

            case RaceId.DWARF: {
                const tunics = ['#c86d51', '#495057', '#9b2226', '#2b4c7e'];
                const beards = isElder ? ['#e9ecef', '#dee2e6', '#ced4da', '#f1f3f5'] : ['#8d5524', '#ced4da', '#d95d39', '#2b2d42'];
                ctx.fillStyle = '#14100d';
                ctx.fillRect(wx - 4, wy - 6 + bob, 8, 8);
                ctx.fillRect(wx - 3, wy + 1 + step, 2, 2);
                ctx.fillRect(wx + 1, wy + 2 - step, 2, 2);
                ctx.fillStyle = isLeader ? '#b5172e' : tunics[v];
                ctx.fillRect(wx - 3, wy - 2 + bob, 6, 4);
                ctx.fillStyle = v === 3 ? '#ffd166' : '#adb5bd';
                ctx.fillRect(wx - 3, wy - 5 + bob, 6, 2);
                // Gold horns for variants 0, 3 or leader
                if (v === 0 || v === 3 || isLeader) {
                    ctx.fillStyle = '#ffd166';
                    ctx.fillRect(wx - 4, wy - 6 + bob, 1, 2);
                    ctx.fillRect(wx + 3, wy - 6 + bob, 1, 2);
                }
                // Glowing miner headlamp for variant 1
                if (v === 1 && !isLeader) {
                    ctx.fillStyle = '#ffe066';
                    ctx.fillRect(wx - 1, wy - 5 + bob, 2, 1);
                }
                ctx.fillStyle = beards[v];
                ctx.fillRect(wx - 3, wy - 3 + bob, 6, 3);
                // Dwarf piercing eyes peeking above thick beard
                ctx.fillStyle = '#14100d';
                ctx.fillRect(wx - 1, wy - 4 + bob, 1, 1);
                ctx.fillRect(wx + 1, wy - 4 + bob, 1, 1);
                if (isSoldier || fighting) {
                    ctx.fillStyle = isLeader ? '#ffd166' : '#dee2e6';
                    ctx.fillRect(wx + 4 + lunge, wy - 5 + bob, 2, 2);
                    ctx.fillRect(wx + 4 + lunge, wy - 3 + bob, 1, 4);
                }
                break;
            }

            case RaceId.ORC: {
                const warpaint = ['#d62828', '#b08968', '#343a40', '#ca6702'];
                const skins = ['#7cb518', '#5c8a14', '#94d23c', '#52b788'];
                ctx.fillStyle = '#14100d';
                ctx.fillRect(wx - 4, wy - 8 + bob, 8, 10);
                ctx.fillRect(wx - 3, wy + 1 + step, 2, 2);
                ctx.fillRect(wx + 1, wy + 2 - step, 2, 2);
                ctx.fillStyle = isLeader ? '#6a040f' : warpaint[v];
                ctx.fillRect(wx - 3, wy - 3 + bob, 6, 5);
                ctx.fillStyle = isHurt ? '#ffccd5' : skins[v];
                ctx.fillRect(wx - 3, wy - 7 + bob, 6, 4);
                drawFace(wy - 7 + bob, '#ffd166', false, true);
                // Tusks
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(wx - 2, wy - 4 + bob, 1, 1);
                ctx.fillRect(wx + 1, wy - 4 + bob, 1, 1);
                // Mohawk crest for variant 2 berserker
                if (v === 2 && !isLeader) {
                    ctx.fillStyle = '#e63946';
                    ctx.fillRect(wx - 1, wy - 9 + bob, 2, 2);
                }
                // Skull pauldron for variant 1
                if (v === 1) {
                    ctx.fillStyle = '#e9ecef';
                    ctx.fillRect(wx - 4, wy - 3 + bob, 2, 2);
                }
                if (isSoldier || fighting) {
                    ctx.fillStyle = v === 3 ? '#72efdd' : '#adb5bd';
                    ctx.fillRect(wx + 4 + lunge, wy - 6 + bob, 2, 4);
                }
                break;
            }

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

        // Routed white surrender/retreat pennant when soldier's morale breaks!
        if (e.routedTimer > 0) {
            ctx.fillStyle = '#495057';
            ctx.fillRect(wx + 3, wy - 13 + bob, 1, 7);
            ctx.fillStyle = '#f8f9fa';
            ctx.fillRect(wx + 4, wy - 13 + bob, 4, 3);
        }

        // Tall jeweled royal crown on top of Leaders
        if (isLeader) {
            ctx.fillStyle = '#78500a';
            ctx.fillRect(wx - 3, wy - 10 + bob, 6, 3);
            ctx.fillStyle = '#ffd166';
            ctx.fillRect(wx - 3, wy - 10 + bob, 6, 2);
            ctx.fillRect(wx - 3, wy - 12 + bob, 1, 2);
            ctx.fillRect(wx, wy - 13 + bob, 1, 3);
            ctx.fillRect(wx + 2, wy - 12 + bob, 1, 2);
            // Center ruby gem
            ctx.fillStyle = '#e63946';
            ctx.fillRect(wx, wy - 10 + bob, 1, 1);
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
