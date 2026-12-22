/**
 * Input manager handling mouse, wheel, keyboard, and multi-touch gestures.
 * Converts screen positions into world grid tile coordinates and dispatches
 * smooth continuous tool strokes (with Bresenham interpolation) and camera controls.
 */

import { CONFIG } from './config.js';

export class Input {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {import('./camera.js').Camera} camera
     * @param {object} callbacks
     * @param {(tileX: number, tileY: number) => void} callbacks.onApplyTool
     * @param {(speed: number) => void} callbacks.onSetSpeed
     * @param {() => void} callbacks.onTogglePause
     * @param {() => void} callbacks.onToggleGrid
     * @param {() => void} callbacks.onResetCamera
     * @param {() => void} callbacks.onCancelInspect
     */
    constructor(canvas, camera, callbacks = {}) {
        this.canvas = canvas;
        this.camera = camera;
        this.callbacks = callbacks;

        // Pointer state
        this.mouseScreen = { x: 0, y: 0 };
        this.hoverTile = { x: -1, y: -1 };
        this.isPointerInside = false;
        this.panMode = false; // Free Mode (Hand tool): left-click drag pans directly!

        this.isPanning = false;
        this.panLastScreen = { x: 0, y: 0 };

        this.isPainting = false;
        this.lastPaintedTile = null;

        // Keyboard state
        this.keys = new Set();
        this.spaceHeld = false;

        // Multi-touch pinch/pan state
        this.activeTouches = new Map();
        this.lastPinchDist = null;
        this.lastPinchMid = null;
        this.touchMode = null; // 'pending' | 'pan' | 'paint' | 'pinch'
        this.touchStartScreen = null;
        this.touchStartTile = null;
        this.touchLastScreen = null;

        this._boundHandlers = {};
        this._attachListeners();
    }

    _attachListeners() {
        const c = this.canvas;

        this._boundHandlers.contextMenu = (e) => e.preventDefault();
        this._boundHandlers.mouseDown = (e) => this._onMouseDown(e);
        this._boundHandlers.mouseMove = (e) => this._onMouseMove(e);
        this._boundHandlers.mouseUp = () => this._onMouseUp();
        this._boundHandlers.mouseLeave = () => this._onMouseLeave();
        this._boundHandlers.mouseEnter = () => { this.isPointerInside = true; };
        this._boundHandlers.wheel = (e) => this._onWheel(e);

        this._boundHandlers.touchStart = (e) => this._onTouchStart(e);
        this._boundHandlers.touchMove = (e) => this._onTouchMove(e);
        this._boundHandlers.touchEnd = (e) => this._onTouchEnd(e);

        this._boundHandlers.keyDown = (e) => this._onKeyDown(e);
        this._boundHandlers.keyUp = (e) => this._onKeyUp(e);
        this._boundHandlers.blur = () => this._onWindowBlur();

        c.addEventListener('contextmenu', this._boundHandlers.contextMenu);
        c.addEventListener('mousedown', this._boundHandlers.mouseDown);
        window.addEventListener('mousemove', this._boundHandlers.mouseMove);
        window.addEventListener('mouseup', this._boundHandlers.mouseUp);
        c.addEventListener('mouseleave', this._boundHandlers.mouseLeave);
        c.addEventListener('mouseenter', this._boundHandlers.mouseEnter);
        c.addEventListener('wheel', this._boundHandlers.wheel, { passive: false });

        c.addEventListener('touchstart', this._boundHandlers.touchStart, { passive: false });
        c.addEventListener('touchmove', this._boundHandlers.touchMove, { passive: false });
        c.addEventListener('touchend', this._boundHandlers.touchEnd);
        c.addEventListener('touchcancel', this._boundHandlers.touchEnd);

        window.addEventListener('keydown', this._boundHandlers.keyDown);
        window.addEventListener('keyup', this._boundHandlers.keyUp);
        window.addEventListener('blur', this._boundHandlers.blur);
    }

    /** Detaches all event listeners cleanly. */
    destroy() {
        const c = this.canvas;
        const h = this._boundHandlers;
        c.removeEventListener('contextmenu', h.contextMenu);
        c.removeEventListener('mousedown', h.mouseDown);
        window.removeEventListener('mousemove', h.mouseMove);
        window.removeEventListener('mouseup', h.mouseUp);
        c.removeEventListener('mouseleave', h.mouseLeave);
        c.removeEventListener('mouseenter', h.mouseEnter);
        c.removeEventListener('wheel', h.wheel);

        c.removeEventListener('touchstart', h.touchStart);
        c.removeEventListener('touchmove', h.touchMove);
        c.removeEventListener('touchend', h.touchEnd);
        c.removeEventListener('touchcancel', h.touchEnd);

        window.removeEventListener('keydown', h.keyDown);
        window.removeEventListener('keyup', h.keyUp);
        window.removeEventListener('blur', h.blur);
    }

    _getCanvasPoint(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: clientX - rect.left,
            y: clientY - rect.top,
        };
    }

    _updateHover(screenX, screenY) {
        this.mouseScreen.x = screenX;
        this.mouseScreen.y = screenY;
        const tile = this.camera.screenToTile(screenX, screenY);
        this.hoverTile.x = tile.x;
        this.hoverTile.y = tile.y;
    }

    _onMouseDown(e) {
        const pt = this._getCanvasPoint(e.clientX, e.clientY);
        this._updateHover(pt.x, pt.y);
        this.isPointerInside = true;

        // Right click, middle click, Space + left click, OR Free Mode (panMode) => Pan
        if (e.button === 1 || e.button === 2 || (e.button === 0 && (this.spaceHeld || this.panMode))) {
            e.preventDefault();
            this.isPanning = true;
            this.panLastScreen.x = pt.x;
            this.panLastScreen.y = pt.y;
            this.canvas.classList.add('is-panning');
            this.callbacks.onManualPan?.();
            return;
        }

        // Left click => Apply tool
        if (e.button === 0) {
            this.isPainting = true;
            this.lastPaintedTile = { x: this.hoverTile.x, y: this.hoverTile.y };
            this.callbacks.onApplyTool?.(this.hoverTile.x, this.hoverTile.y);
        }
    }

    _onMouseMove(e) {
        const pt = this._getCanvasPoint(e.clientX, e.clientY);

        if (this.isPanning) {
            const dx = pt.x - this.panLastScreen.x;
            const dy = pt.y - this.panLastScreen.y;
            this.camera.panByScreenDelta(dx, dy);
            this.panLastScreen.x = pt.x;
            this.panLastScreen.y = pt.y;
        }

        this._updateHover(pt.x, pt.y);

        if (this.isPainting && !this.isPanning) {
            if (this.lastPaintedTile) {
                this._applyLine(
                    this.lastPaintedTile.x,
                    this.lastPaintedTile.y,
                    this.hoverTile.x,
                    this.hoverTile.y
                );
            } else {
                this.callbacks.onApplyTool?.(this.hoverTile.x, this.hoverTile.y);
            }
            this.lastPaintedTile = { x: this.hoverTile.x, y: this.hoverTile.y };
        }
    }

    _onMouseUp() {
        this.isPanning = false;
        this.isPainting = false;
        this.lastPaintedTile = null;
        this.canvas.classList.remove('is-panning');
    }

    _onMouseLeave() {
        this.isPointerInside = false;
        this.hoverTile.x = -1;
        this.hoverTile.y = -1;
    }

    _onWheel(e) {
        e.preventDefault();
        const pt = this._getCanvasPoint(e.clientX, e.clientY);
        const direction = e.deltaY < 0 ? 1 : -1;
        const factor = direction > 0 ? CONFIG.CAMERA.ZOOM_STEP : 1 / CONFIG.CAMERA.ZOOM_STEP;
        this.camera.zoomAt(factor, pt.x, pt.y);
        this._updateHover(pt.x, pt.y);
    }

    _onTouchStart(e) {
        e.preventDefault();
        for (const touch of e.changedTouches) {
            const pt = this._getCanvasPoint(touch.clientX, touch.clientY);
            this.activeTouches.set(touch.identifier, pt);
        }

        if (this.activeTouches.size === 1) {
            const only = this.activeTouches.values().next().value;
            this._updateHover(only.x, only.y);
            this.touchStartScreen = { x: only.x, y: only.y };
            this.touchLastScreen = { x: only.x, y: only.y };
            this.touchStartTile = { x: this.hoverTile.x, y: this.hoverTile.y };
            if (this.panMode) {
                this.touchMode = 'pan';
                this.isPanning = true;
                this.isPainting = false;
                this.lastPaintedTile = null;
                this.canvas.classList.add('is-panning');
                this.callbacks.onManualPan?.();
            } else {
                // Defer tool application until touchend (tap) or clear single-finger drag,
                // so a staggered second finger starting a pinch never fires a stray tool.
                this.touchMode = 'pending';
                this.isPainting = false;
                this.lastPaintedTile = null;
            }
        } else if (this.activeTouches.size >= 2) {
            // Switch to pinch-to-zoom + two-finger pan; cancel any pending tap/paint
            this.touchMode = 'pinch';
            this.isPainting = false;
            this.isPanning = false;
            this.lastPaintedTile = null;
            this.touchStartScreen = null;
            this.touchStartTile = null;
            this.canvas.classList.remove('is-panning');
            this.callbacks.onManualPan?.();
            const [a, b] = Array.from(this.activeTouches.values());
            this.lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
            this.lastPinchMid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
        }
    }

    _onTouchMove(e) {
        e.preventDefault();
        for (const touch of e.changedTouches) {
            if (this.activeTouches.has(touch.identifier)) {
                this.activeTouches.set(
                    touch.identifier,
                    this._getCanvasPoint(touch.clientX, touch.clientY)
                );
            }
        }

        if (this.activeTouches.size === 1) {
            const only = this.activeTouches.values().next().value;
            if (this.touchMode === 'pan') {
                if (this.touchLastScreen) {
                    this.camera.panByScreenDelta(only.x - this.touchLastScreen.x, only.y - this.touchLastScreen.y);
                }
                this.touchLastScreen = { x: only.x, y: only.y };
                this._updateHover(only.x, only.y);
                return;
            }
            if (this.touchMode === 'pending' && this.touchStartScreen) {
                const moved = Math.hypot(only.x - this.touchStartScreen.x, only.y - this.touchStartScreen.y);
                if (moved < 10) return;
                this.touchMode = 'paint';
                this.isPainting = true;
                this._updateHover(only.x, only.y);
                const start = this.touchStartTile ?? { x: this.hoverTile.x, y: this.hoverTile.y };
                this._applyLine(start.x, start.y, this.hoverTile.x, this.hoverTile.y);
                this.lastPaintedTile = { x: this.hoverTile.x, y: this.hoverTile.y };
                return;
            }
            if (this.touchMode === 'paint' && this.isPainting) {
                this._updateHover(only.x, only.y);
                if (this.lastPaintedTile) {
                    this._applyLine(
                        this.lastPaintedTile.x,
                        this.lastPaintedTile.y,
                        this.hoverTile.x,
                        this.hoverTile.y
                    );
                } else {
                    this.callbacks.onApplyTool?.(this.hoverTile.x, this.hoverTile.y);
                }
                this.lastPaintedTile = { x: this.hoverTile.x, y: this.hoverTile.y };
            }
        } else if (this.activeTouches.size >= 2) {
            const [a, b] = Array.from(this.activeTouches.values());
            const dist = Math.hypot(b.x - a.x, b.y - a.y);
            const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };

            if (this.lastPinchMid) {
                this.camera.panByScreenDelta(mid.x - this.lastPinchMid.x, mid.y - this.lastPinchMid.y);
            }
            if (this.lastPinchDist && this.lastPinchDist > 4) {
                const factor = dist / this.lastPinchDist;
                this.camera.zoomAt(factor, mid.x, mid.y);
            }

            this.lastPinchDist = dist;
            this.lastPinchMid = mid;
        }
    }

    _onTouchEnd(e) {
        for (const touch of e.changedTouches) {
            this.activeTouches.delete(touch.identifier);
        }
        if (e.type === 'touchcancel') {
            this.touchMode = this.activeTouches.size > 0 ? 'pinch' : null;
            this.touchStartScreen = null;
            this.touchStartTile = null;
            this.touchLastScreen = null;
            this.isPainting = false;
            this.isPanning = false;
            this.lastPaintedTile = null;
            this.lastPinchDist = null;
            this.lastPinchMid = null;
            this.canvas.classList.remove('is-panning');
            return;
        }
        if (this.activeTouches.size < 2) {
            this.lastPinchDist = null;
            this.lastPinchMid = null;
        }
        if (this.activeTouches.size === 0) {
            if (this.touchMode === 'pending' && this.touchStartScreen && this.touchStartTile) {
                this._updateHover(this.touchStartScreen.x, this.touchStartScreen.y);
                this.callbacks.onApplyTool?.(this.touchStartTile.x, this.touchStartTile.y);
            }
            this.touchMode = null;
            this.touchStartScreen = null;
            this.touchStartTile = null;
            this.touchLastScreen = null;
            this.isPainting = false;
            this.isPanning = false;
            this.lastPaintedTile = null;
            this.canvas.classList.remove('is-panning');
        }
    }

    _onKeyDown(e) {
        // Ignore shortcuts when typing inside inputs or when a modal/title overlay blocks shortcuts
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
        if (this.callbacks.shouldBlockShortcuts?.(e)) return;

        const key = e.key.toLowerCase();

        // Keyboard Zoom (+/-) centered on viewport for effortless city inspection
        if (key === '+' || key === '=' || key === '-' || key === '_') {
            const rect = this.canvas.getBoundingClientRect();
            const cx = rect.width * 0.5;
            const cy = rect.height * 0.5;
            const factor = (key === '+' || key === '=') ? CONFIG.CAMERA.ZOOM_STEP : 1 / CONFIG.CAMERA.ZOOM_STEP;
            this.camera.zoomAt(factor, cx, cy);
            return;
        }

        if (e.code === 'Space') {
            e.preventDefault();
            this.spaceHeld = true;
            this.canvas.classList.add('space-pan-ready');
            return;
        }

        if (key === 'arrowup' || key === 'arrowdown' || key === 'arrowleft' || key === 'arrowright') {
            e.preventDefault();
        }

        this.keys.add(key);

        if (e.repeat) return;

        switch (key) {
            case 'p':
                this.callbacks.onTogglePause?.();
                break;
            case '1':
                this.callbacks.onSetSpeed?.(CONFIG.SPEED_PRESETS.NORMAL);
                break;
            case '2':
                this.callbacks.onSetSpeed?.(CONFIG.SPEED_PRESETS.FAST);
                break;
            case '3':
                this.callbacks.onSetSpeed?.(CONFIG.SPEED_PRESETS.ULTRA);
                break;
            case 'g':
                this.callbacks.onToggleGrid?.();
                break;
            case 'r':
                this.callbacks.onResetCamera?.();
                break;
            case 'i':
                this.callbacks.onCancelInspect?.();
                break;
            case 'h':
                this.callbacks.onPanMode?.();
                break;
        }
    }

    _onKeyUp(e) {
        if (e.code === 'Space') {
            this.spaceHeld = false;
            this.canvas.classList.remove('space-pan-ready');
            return;
        }
        this.keys.delete(e.key.toLowerCase());
    }

    _onWindowBlur() {
        this.keys.clear();
        this.spaceHeld = false;
        this.isPanning = false;
        this.isPainting = false;
        this.lastPaintedTile = null;
        this.activeTouches.clear();
        this.touchMode = null;
        this.touchStartScreen = null;
        this.touchStartTile = null;
        this.touchLastScreen = null;
        this.lastPinchDist = null;
        this.lastPinchMid = null;
        this.canvas.classList.remove('space-pan-ready', 'is-panning');
    }

    /**
     * Smoothly pans the camera using WASD / Arrow keys each frame.
     * @param {number} dt - Unscaled delta time in seconds
     */
    updateCameraKeyboardPan(dt) {
        let moveX = 0;
        let moveY = 0;

        if (this.keys.has('w') || this.keys.has('arrowup')) moveY -= 1;
        if (this.keys.has('s') || this.keys.has('arrowdown')) moveY += 1;
        if (this.keys.has('a') || this.keys.has('arrowleft')) moveX -= 1;
        if (this.keys.has('d') || this.keys.has('arrowright')) moveX += 1;

        if (moveX === 0 && moveY === 0) return;
        this.callbacks.onManualPan?.();

        // Normalize diagonal speed
        const len = Math.hypot(moveX, moveY);
        const speed = CONFIG.CAMERA.PAN_SPEED / Math.sqrt(this.camera.zoom);
        this.camera.panByWorldDelta((moveX / len) * speed * dt, (moveY / len) * speed * dt);

        if (this.isPointerInside) {
            this._updateHover(this.mouseScreen.x, this.mouseScreen.y);
        }
    }

    /** Bresenham line interpolation so rapid drags leave unbroken painted strokes. */
    _applyLine(x0, y0, x1, y1) {
        let dx = Math.abs(x1 - x0);
        let dy = Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1;
        const sy = y0 < y1 ? 1 : -1;
        let err = dx - dy;

        while (true) {
            this.callbacks.onApplyTool?.(x0, y0);
            if (x0 === x1 && y0 === y1) break;
            const e2 = err * 2;
            if (e2 > -dy) {
                err -= dy;
                x0 += sx;
            }
            if (e2 < dx) {
                err += dx;
                y0 += sy;
            }
        }
    }
}
