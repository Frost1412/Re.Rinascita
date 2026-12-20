/**
 * Main Game Engine managing the requestAnimationFrame loop, delta time,
 * fixed 20 Hz simulation tick accumulator, time scaling, tool state, and UI hooks.
 */

import { CONFIG, TileType } from './config.js';
import { World } from './world.js?v=33.0';
import { Camera } from './camera.js';
import { Input } from './input.js';
import { Renderer } from './renderer.js?v=35.0';
import { AISystem } from './simulationAI.js?v=34.0';
import { ParticleSystem } from './vfx.js?v=28.0';
import { GodPowers } from './godPowers.js?v=28.0';
import { AudioEngine } from './audio.js?v=28.0';
import { MusicStateTracker } from './musicState.js';

/** God powers that put the score into its cataclysm scene. */
const CATACLYSM_TOOLS = new Set(['meteor', 'nuke', 'earthquake', 'crabzilla', 'ufo', 'tnt']);

export class Engine {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} [options]
     * @param {number} [options.worldWidth=CONFIG.WORLD_WIDTH]
     * @param {number} [options.worldHeight=CONFIG.WORLD_HEIGHT]
     * @param {number} [options.tileSize=CONFIG.TILE_SIZE]
     * @param {(stats: object) => void} [options.onStatsUpdate]
     * @param {(tile: import('./world.js').Tile | null) => void} [options.onInspectTile]
     * @param {(speed: number) => void} [options.onSpeedChange]
     * @param {(showGrid: boolean) => void} [options.onGridChange]
     */
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.onStatsUpdate = options.onStatsUpdate ?? null;
        this.onInspectTile = options.onInspectTile ?? null;
        this.onSpeedChange = options.onSpeedChange ?? null;
        this.onGridChange = options.onGridChange ?? null;
        this.onFollowChange = options.onFollowChange ?? null;
        this.onTargetLost = options.onTargetLost ?? null;

        this.world = new World(
            options.worldWidth ?? CONFIG.WORLD_WIDTH,
            options.worldHeight ?? CONFIG.WORLD_HEIGHT,
            options.tileSize ?? CONFIG.TILE_SIZE
        );
        this.audio = new AudioEngine();
        this.audio.attachAutoUnlock();
        this.ai = new AISystem(this.world, this.audio);
        this.ai.seedStarterWorld();
        this.vfx = new ParticleSystem();
        this.ai.vfx = this.vfx;
        this.godPowers = new GodPowers(this.world, this.ai, this.vfx, this.audio);
        // World chronicle → event sound cues (positional when the entry has a place) and civ-event visuals
        // (each consumer on its own: a failing sound cue must not cost the visual, nor the other way round)
        this.world.onEvent = (entry) => {
            try {
                this.audio.onWorldEvent(entry);
            } catch (err) {
                console.warn('[RE.Rinascita] audio world event failed:', err);
            }
            try {
                this.vfx.onWorldEvent?.(entry, this.world.tileSize);
            } catch (err) {
                console.warn('[RE.Rinascita] VFX world event failed:', err);
            }
        };
        // Per-frame audio inputs, reused (no allocation in the loop)
        this._listener = { x: 0, y: 0, halfW: 1, halfH: 1, zoom: 1, tileSize: this.world.tileSize };
        this._ambOpts = { night: 0, paused: false, bounds: null };
        // Music scene inputs, sampled 4x a second (musicState.js); main.js sets isTitleActive
        this._music = new MusicStateTracker();
        this._musicOpts = { elapsed: 0, nightFactor: 0, title: false, paused: false, cataclysmAt: -Infinity };
        this._musicTimer = 0;
        this.isTitleActive = null;
        this.camera = new Camera(this.world.pixelWidth, this.world.pixelHeight, this.world.tileSize);
        this.renderer = new Renderer(this.canvas, this.world, this.camera);

        // Simulation loop state
        this.running = false;
        this.rafId = null;
        this.lastTimestamp = 0;
        this.elapsedTime = 0;
        this.accumulator = 0;
        this.tickInterval = 1 / CONFIG.TICK_RATE;

        // Time scale state (0 = paused, 1 = 1x, 2 = 2x, 5 = 5x)
        this.speed = CONFIG.SPEED_PRESETS.NORMAL;
        this.lastNonZeroSpeed = CONFIG.SPEED_PRESETS.NORMAL;

        // Active tool state
        this.activeTool = TileType.GRASS;
        this.brushSize = CONFIG.BRUSH_SIZES[1]; // Default 3x3 round brush
        this.inspectedTile = null;
        this.inspectedEntity = null;
        this.hoveredEntity = null;
        this.followTarget = false; // Smoothly track inspected entity or village when enabled

        // FPS & telemetry
        this._frameCount = 0;
        this._fpsTimer = 0;
        this.fps = 60;
        this._hudTimer = 0;

        this.input = new Input(this.canvas, this.camera, {
            onApplyTool: (tx, ty) => this._handleToolApply(tx, ty),
            onSetSpeed: (s) => this.setSpeed(s),
            onTogglePause: () => this.togglePause(),
            onToggleGrid: () => this.toggleGrid(),
            onResetCamera: () => this.camera.fitToWorld(),
            onCancelInspect: () => this.setTool('inspect'),
            onPanMode: () => this.setTool('pan'),
            onManualPan: () => {
                if (this.followTarget) {
                    this.followTarget = false;
                    this.onFollowChange?.(false);
                }
            },
        });

        this._boundResize = () => this.handleResize();
        window.addEventListener('resize', this._boundResize);

        this.handleResize();
        this.camera.fitToWorld();
    }

    /**
     * Quick console benchmark tool: `window.worldBoxMini.runBenchmark(200, 100)`
     * Measures simulation + staggered AI + spatial hash tick performance.
     */
    runBenchmark(entityCount = 200, ticks = 100) {
        const races = ['human', 'elf', 'dwarf', 'orc', 'sheep', 'wolf'];
        const prevMax = this.ai.maxEntities;
        this.ai.maxEntities = Math.max(prevMax, entityCount);
        while (this.ai.entities.length < entityCount) {
            const tx = 10 + Math.random() * (this.world.width - 20);
            const ty = 10 + Math.random() * (this.world.height - 20);
            this.ai.spawnEntity(races[Math.floor(Math.random() * races.length)], tx, ty);
        }
        const t0 = performance.now();
        for (let i = 0; i < ticks; i++) {
            this.world.step();
            this.ai.step(this.tickInterval);
            this.vfx.update(this.tickInterval);
        }
        const totalMs = performance.now() - t0;
        this.ai.maxEntities = prevMax;
        return {
            entities: this.ai.entities.length,
            ticks,
            totalMs: Number(totalMs.toFixed(2)),
            avgMsPerTick: Number((totalMs / ticks).toFixed(3)),
            budgetHeadroomPct: Number(((1 - totalMs / ticks / 16.67) * 100).toFixed(1)),
        };
    }

    /** Starts the game loop. */
    start() {
        if (this.running) return;
        this.running = true;
        this.lastTimestamp = performance.now();
        this.rafId = requestAnimationFrame((ts) => this._loop(ts));
    }

    /** Stops the game loop and removes listeners. */
    destroy() {
        this.running = false;
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        window.removeEventListener('resize', this._boundResize);
        this.input.destroy();
    }

    /** Handles viewport resize events. */
    handleResize() {
        this.renderer.resize(window.innerWidth, window.innerHeight);
    }

    /** Regenerates a fresh procedural world for the given preset. */
    regenerateWorld(preset = this.world.preset, seed) {
        this.world.generate(preset, seed);
        this.vfx.resetWorld?.();
        this.ai.seedStarterWorld();
        this.inspectedTile = null;
        this.inspectedEntity = null;
        this.hoveredEntity = null;
        this.followTarget = false; // Smoothly track inspected entity or village when enabled
        this.onInspectTile?.(null);
        this.camera.fitToWorld();
        this._emitStats();
    }

    /** Clears all entities, villages, buildings, fires, and lava, resetting terrain to shallow ocean. */
    clearAll() {
        this.ai.reset();
        this.vfx.resetWorld?.();
        this.world.burningTiles.clear();
        this.world.lavaTiles.clear();
        this.world.tickCount = 0;
        for (let y = 0; y < this.world.height; y++) {
            for (let x = 0; x < this.world.width; x++) {
                const t = this.world.tiles[y][x];
                t.type = TileType.DEEP_WATER;
                t.elevation = 0.18;
                t.moisture = 1;
                t.temperature = 0.5;
                t.vegetation = 0;
                t.fireDuration = 0;
                t.isBurning = false;
                t.zoneOwner = null;
            }
        }
        this.world.needsFullRedraw = true;
        this.inspectedTile = null;
        this.inspectedEntity = null;
        this.hoveredEntity = null;
        this.followTarget = false; // Smoothly track inspected entity or village when enabled
        this.onInspectTile?.(null);
        this._emitStats();
    }

    /** Sets simulation speed (0, 1, 2, or 5). */
    setSpeed(speed) {
        if (speed > 0) {
            this.lastNonZeroSpeed = speed;
        }
        this.speed = speed;
        this.onSpeedChange?.(this.speed);
        this._emitStats();
    }

    /** Toggles pause while remembering the previous active speed. */
    togglePause() {
        if (this.speed === 0) {
            this.setSpeed(this.lastNonZeroSpeed || 1);
        } else {
            this.setSpeed(0);
        }
    }

    /** Selects the active painting, free-pan (hand), or target/inspect tool. */
    setTool(toolId) {
        this.activeTool = toolId;
        this.input.panMode = toolId === 'pan';
        this.canvas.classList.toggle('space-pan-ready', toolId === 'pan');
        if (toolId !== 'inspect' && toolId !== 'pan') {
            this.inspectedTile = null;
            this.inspectedEntity = null;
            this.followTarget = false;
            this.onInspectTile?.(null);
        }
        this.onToolChange?.(toolId);
    }

    /** Toggles live camera tracking on the currently targeted entity or village. */
    toggleFollowTarget() {
        this.followTarget = !this.followTarget;
        this.onFollowChange?.(this.followTarget);
        return this.followTarget;
    }

    /** Smoothly lerps camera position & close-up zoom onto the pinned entity/village. */
    _updateFollowCamera(dt) {
        if (!this.followTarget) return;

        // Auto-cancel lock-on immediately when the pinned entity dies!
        if (this.inspectedEntity && !this.inspectedEntity.isAlive()) {
            this.followTarget = false;
            this.inspectedEntity = null;
            this.onFollowChange?.(false);
            this.onTargetLost?.();
            this.onInspectTile?.(this.inspectedTile, null);
            return;
        }

        if (!this.inspectedEntity && !this.inspectedTile) return;
        let tx = null;
        let ty = null;
        let targetZoom = this.camera.zoom;

        if (this.inspectedEntity && this.inspectedEntity.isAlive()) {
            const vx = this.inspectedEntity.visualX ?? this.inspectedEntity.x;
            const vy = this.inspectedEntity.visualY ?? this.inspectedEntity.y;
            tx = vx * this.world.tileSize;
            ty = vy * this.world.tileSize;
            targetZoom = 2.6; // Close-up cinematic portrait zoom!
        } else if (this.inspectedTile) {
            tx = (this.inspectedTile.x + 0.5) * this.world.tileSize;
            ty = (this.inspectedTile.y + 0.5) * this.world.tileSize;
            targetZoom = Math.max(this.camera.zoom, 1.5);
        }
        if (tx !== null && ty !== null) {
            const lerpAmt = Math.min(1, dt * 6);
            this.camera.x += (tx - this.camera.x) * lerpAmt;
            this.camera.y += (ty - this.camera.y) * lerpAmt;
            this.camera.zoom += (targetZoom - this.camera.zoom) * Math.min(1, dt * 4.5);
            this.camera.clamp();
        }
    }

    /** Sets the brush radius in tiles. */
    setBrushSize(radius) {
        this.brushSize = radius;
    }

    /** Toggles coordinate grid visibility. */
    toggleGrid() {
        this.renderer.showGrid = !this.renderer.showGrid;
        this.onGridChange?.(this.renderer.showGrid);
    }

    /** Toggles village territory border visibility. */
    toggleZones() {
        this.renderer.showZones = !this.renderer.showZones;
        this.world.needsFullRedraw = true;
    }

    _handleToolApply(tileX, tileY) {
        if (!this.world.inBounds(tileX, tileY)) return;

        if (this.activeTool === 'inspect') {
            const tile = this.world.getTile(tileX, tileY);
            const pt = this.camera.screenToWorld(this.input.mouseScreen.x, this.input.mouseScreen.y);
            const wx = pt.x / this.world.tileSize;
            const wy = pt.y / this.world.tileSize;
            const entity = this.hoveredEntity && this.hoveredEntity.isAlive()
                ? this.hoveredEntity
                : this.ai.findNearestEntityAt(wx, wy, 1.8);
            this.inspectedTile = tile;
            this.inspectedEntity = entity;
            if (entity && entity.isAlive()) {
                this.followTarget = true; // Auto-zoom & lock onto clicked character!
                this.onFollowChange?.(true);
            } else {
                this.followTarget = false;
                this.onFollowChange?.(false);
            }
            this.onInspectTile?.(tile, entity);
            return;
        }

        if (this.godPowers.handles(this.activeTool)) {
            const used = this.godPowers.apply(this.activeTool, tileX, tileY, this.brushSize);
            if (used && CATACLYSM_TOOLS.has(this.activeTool)) this._musicOpts.cataclysmAt = this.elapsedTime;
            return;
        }

        const changed = this.world.applyBrush(tileX, tileY, this.brushSize, this.activeTool);
        if (changed > 0) {
            if (this.activeTool === 'fire' || this.activeTool === 'lava') {
                this.audio.playFire();
            } else {
                this.audio.playPaint();
            }
        }
    }

    _loop(timestamp) {
        if (!this.running) return;

        const rawDt = (timestamp - this.lastTimestamp) / 1000;
        this.lastTimestamp = timestamp;
        const dt = Math.min(Math.max(rawDt, 0), CONFIG.MAX_FRAME_DT);

        this.elapsedTime += dt;

        // Smooth keyboard camera panning independent of pause/time-scale
        this.input.updateCameraKeyboardPan(dt);

        // Smooth camera tracking & close-up zoom when following a targeted NPC or Village
        this._updateFollowCamera(dt);

        try {
            // VFX view culling (world px), set before the sim ticks so their spawns are culled to the view
            const vb = this.camera.getVisibleBounds();
            this.vfx.setView(vb.left, vb.top, vb.right, vb.bottom, this.camera.zoom);

            // Fixed-timestep simulation ticks scaled by time speed
            if (this.speed > 0) {
                this.accumulator += dt * this.speed;
                let ticksProcessed = 0;
                while (this.accumulator >= this.tickInterval && ticksProcessed < CONFIG.MAX_TICKS_PER_FRAME) {
                    this.world.step();
                    this.ai.step(this.tickInterval);
                    this.accumulator -= this.tickInterval;
                    ticksProcessed++;
                }
                if (ticksProcessed >= CONFIG.MAX_TICKS_PER_FRAME) {
                    this.accumulator = 0; // Prevent backlog spiral on low-end devices
                }
            }

            // Update VFX & ambient environment/creature sounds
            this.vfx.update(dt);
            const nightFactor = this.renderer.getNightFactor(this.elapsedTime);
            this.vfx.updateAmbient(dt, this.world, this.ai, nightFactor, this.elapsedTime);

            // Audio listener follows the camera; ambience beds and the music mood follow the view
            const lis = this._listener;
            lis.x = this.camera.x;
            lis.y = this.camera.y;
            lis.halfW = (vb.right - vb.left) * 0.5;
            lis.halfH = (vb.bottom - vb.top) * 0.5;
            lis.zoom = this.camera.zoom;
            lis.tileSize = this.world.tileSize;
            this.audio.setListener(lis);
            const amb = this._ambOpts;
            amb.night = nightFactor;
            amb.paused = this.speed === 0;
            amb.bounds = vb;
            this.audio.updateAmbience(dt, this.world, this.ai, amb);
            this._musicTimer -= dt;
            if (this._musicTimer <= 0) {
                this._musicTimer = 0.25;
                const mo = this._musicOpts;
                mo.elapsed = this.elapsedTime;
                mo.nightFactor = nightFactor;
                mo.title = Boolean(this.isTitleActive?.());
                mo.paused = this.speed === 0;
                this._music.update(this.world, this.ai, vb, mo);
            }
            this.audio.updateMusic(dt, this._music.state);

            // Detect hovered entity under cursor for crisp pixel outline highlight
            if (this.input.isPointerInside && !this.input.isPanning) {
                const worldPt = this.camera.screenToWorld(this.input.mouseScreen.x, this.input.mouseScreen.y);
                this.hoveredEntity = this.ai.findNearestEntityAt(
                    worldPt.x / this.world.tileSize,
                    worldPt.y / this.world.tileSize,
                    1.25
                );
                if (this.activeTool === 'inspect') {
                    this.canvas.style.cursor = this.hoveredEntity ? 'pointer' : 'crosshair';
                }
            } else {
                this.hoveredEntity = null;
            }

            // Render frame at display refresh rate (60fps target)
            this.renderer.render(
                this.elapsedTime,
                {
                    hoverTile: this.input.isPointerInside ? this.input.hoverTile : null,
                    hoveredEntity: this.hoveredEntity,
                    inspectedEntity: this.inspectedEntity,
                    followTarget: this.followTarget,
                    brushSize: this.brushSize,
                    activeTool: this.activeTool,
                },
                this.ai,
                this.vfx
            );

            // Update FPS and throttled HUD metrics
            this._frameCount++;
            this._fpsTimer += dt;
            this._hudTimer += dt;

            if (this._fpsTimer >= 0.5) {
                this.fps = Math.round(this._frameCount / this._fpsTimer);
                this.vfx.updateQualityFromFps(this.fps); // adaptive VFX emission (1 at >=55 fps, 0.5 under 40)
                this._frameCount = 0;
                this._fpsTimer = 0;
            }

            if (this._hudTimer >= 0.1) {
                this._hudTimer = 0;
                this._emitStats();
            }
        } catch (err) {
            if (!this._lastLoopErr || Date.now() - this._lastLoopErr > 2000) {
                this._lastLoopErr = Date.now();
                console.error('[RE.Rinascita] Frame error recovered:', err);
            }
        } finally {
            if (this.running) {
                this.rafId = requestAnimationFrame((ts) => this._loop(ts));
            }
        }
    }

    _emitStats() {
        if (!this.onStatsUpdate) return;
        const ht = this.input.hoverTile;
        const tile = this.world.inBounds(ht.x, ht.y) ? this.world.getTile(ht.x, ht.y) : null;

        this.onStatsUpdate({
            fps: this.fps,
            tick: this.world.tickCount,
            year: Math.floor(this.world.tickCount / 120) + 1,
            age: this.world.currentAge,
            speed: this.speed,
            zoom: this.camera.zoom,
            seed: this.world.seed,
            preset: this.world.preset,
            fires: this.world.burningTiles.size,
            lava: this.world.lavaTiles.size,
            entities: this.ai.entities.length,
            popByRace: this.ai.getPopulationByRace(),
            villages: this.ai.villages.length,
            events: this.world.events,
            hoverTile: tile,
        });
    }
}
