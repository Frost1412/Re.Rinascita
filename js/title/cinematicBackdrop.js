/**
 * CinematicBackdrop — runs a real, living RE.Rinascita world behind the title
 * screen and directs the camera like a film crew: every few seconds it cuts to
 * a new "shot" (a village, a coastline, a mountain range, an old forest, or a
 * slow overview) with a gentle dolly, and cycles a time-of-day mood.
 */
import { CONFIG, TileType } from '../config.js';

const SHOT_KINDS = ['village', 'coast', 'village', 'mountain', 'forest', 'overview'];
const TIMES_OF_DAY = ['dawn', 'noon', 'dusk', 'night'];

const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const rand = (a, b) => a + Math.random() * (b - a);

export class CinematicBackdrop {
    /**
     * @param {import('../engine.js').Engine} engine - The game's own engine; the
     *   backdrop borrows its camera and input until detach().
     * @param {object} opts
     * @param {HTMLElement} opts.cover - Black cover element faded in/out on cuts
     * @param {(shot: {kind: string, name?: string, tod: string}) => void} [opts.onShot]
     * @param {boolean} [opts.reducedMotion]
     */
    constructor(engine, { cover, onShot, reducedMotion = false } = {}) {
        this.engine = engine;
        this.cover = cover;
        this.onShot = onShot ?? null;
        this.reducedMotion = reducedMotion;
        this.attached = false;

        this.shot = null;
        this.shotIndex = 0;
        this.todIndex = 0;
        this.cutting = false;
        this.locked = false; // true while a world swap is in progress
    }

    /**
     * Take over the camera and silence game shortcuts while the title screen is up.
     * Instance-level overrides shadow the prototype methods, so detach() can simply delete them.
     */
    attach() {
        if (this.attached) return;
        this.attached = true;
        const { engine } = this;
        engine.input.isPointerInside = false;
        engine.input._onKeyDown = () => {};
        engine.input.updateCameraKeyboardPan = () => {};
        // The follow-camera hook runs every frame right before rendering.
        engine._updateFollowCamera = (dt) => this._update(dt);
        engine.followTarget = false;
        engine.speed = 2;
        this._prewarm(420);
        this._nextShot();
        engine.start();
    }

    /** Hand the camera, input and normal speed back to the game. */
    detach() {
        if (!this.attached) return;
        this.attached = false;
        clearTimeout(this._swapTimer);
        this.locked = false;
        this._fadeCover(false);
        const { engine } = this;
        delete engine.input._onKeyDown;
        delete engine.input.updateCameraKeyboardPan;
        delete engine._updateFollowCamera;
        engine.setSpeed(CONFIG.SPEED_PRESETS.NORMAL);
    }

    /** Swap the living backdrop to a freshly generated world (Act III picker). */
    loadWorld(preset, seed) {
        this.locked = true;
        this._fadeCover(true);
        clearTimeout(this._swapTimer);
        this._swapTimer = setTimeout(() => {
            this.engine.world.generate(preset, seed);
            this.engine.ai.seedStarterWorld();
            this.engine._resetRuntimeState?.();
            this._prewarm(320);
            this._setShot(this._makeShot('overview', { flyover: true }));
            this._fadeCover(false);
            this.locked = false;
        }, 280);
    }

    /** Advance the simulation off-screen so villages exist before the first frame. */
    _prewarm(ticks) {
        const { world, ai, tickInterval } = this.engine;
        for (let i = 0; i < ticks; i++) {
            world.step();
            ai.step(tickInterval);
        }
    }

    _coverZoom() {
        const cam = this.engine.camera;
        return Math.max(cam.viewWidth / cam.worldWidth, cam.viewHeight / cam.worldHeight);
    }

    _findTiles(predicate, samples = 900) {
        const w = this.engine.world;
        const hits = [];
        const margin = 8;
        for (let i = 0; i < samples; i++) {
            const x = margin + Math.floor(Math.random() * (w.width - margin * 2));
            const y = margin + Math.floor(Math.random() * (w.height - margin * 2));
            if (predicate(w.tiles[y][x], x, y)) hits.push({ x, y });
        }
        return hits;
    }

    _pickTarget(kind) {
        const { world, ai } = this.engine;
        const isWater = (t) => t && (t.type === TileType.SHALLOW_WATER || t.type === TileType.DEEP_WATER);
        if (kind === 'village') {
            const villages = (ai.villages || []).filter((v) => v && v.centerX != null);
            if (villages.length) {
                const v = villages[Math.floor(Math.random() * villages.length)];
                return { x: v.centerX + 0.5, y: v.centerY + 0.5, name: v.name };
            }
            const folk = ai.entities.filter((e) => e.isAlive?.() && ['human', 'elf', 'dwarf', 'orc'].includes(e.race));
            if (folk.length) {
                const e = folk[Math.floor(Math.random() * folk.length)];
                return { x: e.x, y: e.y };
            }
            return null;
        }
        let hits = [];
        if (kind === 'coast') {
            hits = this._findTiles((t, x, y) => t.type === TileType.SAND
                && (isWater(world.tiles[y][x + 1]) || isWater(world.tiles[y][x - 1])
                    || isWater(world.tiles[y + 1]?.[x]) || isWater(world.tiles[y - 1]?.[x])));
        } else if (kind === 'mountain') {
            hits = this._findTiles((t) => t.type === TileType.MOUNTAIN || t.type === TileType.SNOW);
        } else if (kind === 'forest') {
            hits = this._findTiles((t) => t.type === TileType.FOREST);
        }
        return hits.length ? hits[Math.floor(Math.random() * hits.length)] : null;
    }

    _makeShot(kind, { flyover = false } = {}) {
        const cam = this.engine.camera;
        const ts = this.engine.world.tileSize;
        const cover = this._coverZoom();
        const duration = this.reducedMotion ? 11 : rand(7.5, 9.5);

        if (kind === 'overview') {
            const cx = cam.worldWidth / 2;
            const cy = cam.worldHeight / 2;
            const z0 = cover * (flyover ? 1.0 : 1.08);
            const z1 = cover * (flyover ? 1.55 : 1.22);
            return {
                kind, duration,
                from: { x: cx - 60, y: cy + 40, zoom: z0 },
                to: { x: cx + 60, y: cy - 30, zoom: this.reducedMotion ? z0 : z1 },
            };
        }

        const target = this._pickTarget(kind);
        if (!target) return this._makeShot('overview');

        const tx = target.x * ts;
        const ty = target.y * ts;
        const baseZoom = Math.max(cover * 1.35, kind === 'village' ? 1.75 : 1.4);
        const pushIn = Math.random() < 0.6;
        const angle = Math.random() * Math.PI * 2;
        const drift = this.reducedMotion ? 0 : rand(70, 150);
        const zA = baseZoom * (pushIn ? 0.86 : 1.08);
        const zB = this.reducedMotion ? zA : baseZoom * (pushIn ? 1.08 : 0.88);
        return {
            kind, duration, name: target.name,
            from: { x: tx - Math.cos(angle) * drift, y: ty - Math.sin(angle) * drift, zoom: zA },
            to: { x: tx + Math.cos(angle) * drift, y: ty + Math.sin(angle) * drift, zoom: zB },
        };
    }

    _setShot(shot) {
        this.shot = { ...shot, t: 0 };
        this.todIndex = (this.todIndex + 1) % TIMES_OF_DAY.length;
        this.shot.tod = TIMES_OF_DAY[this.todIndex];
        this._applyCamera(0);
        this.onShot?.({ kind: shot.kind, name: shot.name, tod: this.shot.tod });
    }

    _nextShot() {
        const kind = SHOT_KINDS[this.shotIndex++ % SHOT_KINDS.length];
        this._setShot(this._makeShot(kind));
    }

    _applyCamera(p) {
        const cam = this.engine.camera;
        const { from, to } = this.shot;
        const e = easeInOutSine(p);
        cam.zoom = Math.max(this._coverZoom(), from.zoom + (to.zoom - from.zoom) * e);
        cam.x = from.x + (to.x - from.x) * e;
        cam.y = from.y + (to.y - from.y) * e;
        cam.clamp();
    }

    _fadeCover(on) {
        this.cover?.classList.toggle('is-on', on);
    }

    _update(dt) {
        if (!this.shot) return;
        this.shot.t += dt;
        const p = Math.min(1, this.shot.t / this.shot.duration);
        this._applyCamera(p);

        if (this.locked) return;
        const remaining = this.shot.duration - this.shot.t;
        if (!this.cutting && remaining < 0.35) {
            this.cutting = true;
            this._fadeCover(true);
        }
        if (p >= 1) {
            this._nextShot();
            this._fadeCover(false);
            this.cutting = false;
        }
    }
}
