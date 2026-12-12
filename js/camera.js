/**
 * 2D Camera supporting smooth zoom (wheel + pinch centered on focal point),
 * panning (drag + WASD/Arrows), world-bounds clamping, and coordinate transforms.
 */

import { CONFIG } from './config.js';

export class Camera {
    /**
     * @param {number} worldPixelWidth
     * @param {number} worldPixelHeight
     * @param {number} tileSize
     */
    constructor(worldPixelWidth, worldPixelHeight, tileSize = CONFIG.TILE_SIZE) {
        this.worldWidth = worldPixelWidth;
        this.worldHeight = worldPixelHeight;
        this.tileSize = tileSize;

        // Viewport size in CSS pixels
        this.viewWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
        this.viewHeight = typeof window !== 'undefined' ? window.innerHeight : 720;

        // Camera center in world pixel coordinates
        this.x = worldPixelWidth * 0.5;
        this.y = worldPixelHeight * 0.5;
        this.zoom = 1.0;

        this.minZoom = CONFIG.CAMERA.MIN_ZOOM;
        this.maxZoom = CONFIG.CAMERA.MAX_ZOOM;
    }

    /** Updates viewport dimensions and re-clamps camera bounds. */
    setViewport(width, height) {
        this.viewWidth = Math.max(1, width);
        this.viewHeight = Math.max(1, height);
        this.clamp();
    }

    /** Fits the entire world nicely inside the viewport and centers it. */
    fitToWorld(paddingRatio = 0.92) {
        const zoomX = (this.viewWidth * paddingRatio) / this.worldWidth;
        const zoomY = (this.viewHeight * paddingRatio) / this.worldHeight;
        this.zoom = this._clampZoom(Math.min(zoomX, zoomY));
        this.x = this.worldWidth * 0.5;
        this.y = this.worldHeight * 0.5;
        this.clamp();
    }

    /** Moves the camera center by a delta in screen pixels. */
    panByScreenDelta(dx, dy) {
        this.x -= dx / this.zoom;
        this.y -= dy / this.zoom;
        this.clamp();
    }

    /** Moves the camera center by a delta in world pixels. */
    panByWorldDelta(dx, dy) {
        this.x += dx;
        this.y += dy;
        this.clamp();
    }

    /**
     * Zooms smoothly around a screen-space focal point (e.g., cursor or pinch midpoint).
     * @param {number} factor - Multiplicative zoom factor (>1 zooms in, <1 zooms out)
     * @param {number} screenX - Focal point X in CSS pixels
     * @param {number} screenY - Focal point Y in CSS pixels
     */
    zoomAt(factor, screenX, screenY) {
        const before = this.screenToWorld(screenX, screenY);
        const nextZoom = this._clampZoom(this.zoom * factor);
        if (nextZoom === this.zoom) return;

        this.zoom = nextZoom;
        const after = this.screenToWorld(screenX, screenY);

        // Shift center so the world point under the cursor stays stationary
        this.x += before.x - after.x;
        this.y += before.y - after.y;
        this.clamp();
    }

    _clampZoom(z) {
        return Math.max(this.minZoom, Math.min(this.maxZoom, z));
    }

    /** Clamps the camera center strictly inside world bounds. */
    clamp() {
        const halfViewW = (this.viewWidth * 0.5) / this.zoom;
        const halfViewH = (this.viewHeight * 0.5) / this.zoom;

        if (halfViewW * 2 >= this.worldWidth) {
            this.x = this.worldWidth * 0.5;
        } else {
            this.x = Math.max(halfViewW, Math.min(this.worldWidth - halfViewW, this.x));
        }

        if (halfViewH * 2 >= this.worldHeight) {
            this.y = this.worldHeight * 0.5;
        } else {
            this.y = Math.max(halfViewH, Math.min(this.worldHeight - halfViewH, this.y));
        }
    }

    /** Converts screen CSS coordinates to world pixel coordinates. */
    screenToWorld(screenX, screenY) {
        return {
            x: (screenX - this.viewWidth * 0.5) / this.zoom + this.x,
            y: (screenY - this.viewHeight * 0.5) / this.zoom + this.y,
        };
    }

    /** Converts world pixel coordinates to screen CSS coordinates. */
    worldToScreen(worldX, worldY) {
        return {
            x: (worldX - this.x) * this.zoom + this.viewWidth * 0.5,
            y: (worldY - this.y) * this.zoom + this.viewHeight * 0.5,
        };
    }

    /** Converts screen CSS coordinates directly to integer tile grid coordinates. */
    screenToTile(screenX, screenY) {
        const worldPos = this.screenToWorld(screenX, screenY);
        return {
            x: Math.floor(worldPos.x / this.tileSize),
            y: Math.floor(worldPos.y / this.tileSize),
        };
    }

    /** Returns the visible world-space rectangle for culling. */
    getVisibleBounds() {
        const halfW = (this.viewWidth * 0.5) / this.zoom;
        const halfH = (this.viewHeight * 0.5) / this.zoom;
        return {
            left: this.x - halfW,
            top: this.y - halfH,
            right: this.x + halfW,
            bottom: this.y + halfH,
        };
    }
}
