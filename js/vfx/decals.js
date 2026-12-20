/**
 * Ground decal layer (scorch marks, craters, splats, quake cracks, claw prints, magic circles): drawn on
 * the ground under everything that stands up, fades out over its life, capped (the entry closest to
 * expiring is replaced when full). A decal re-asked at nearly the same spot refreshes instead of
 * stacking (dragging a power over one place). Preallocated slots: no allocation per add or per frame.
 *
 * Purely cosmetic: positions are world pixels, Math.random only, never touches the simulation.
 */

import { PX } from './pixelSprites.js';

const snap = (v) => Math.round(v * 2) * 0.5;
/** Share of a decal's life spent fading out (quantised alpha steps). */
const FADE_SHARE = 0.4;
const ALPHA_STEPS = 5;

export class DecalLayer {
    /** @param {number} [cap=140] */
    constructor(cap = 140) {
        this.cap = cap;
        this.slots = new Array(cap);
        for (let i = 0; i < cap; i++) {
            this.slots[i] = { active: false, frame: 0, x: 0, y: 0, life: 0, maxLife: 1, alpha: 1 };
        }
        this.count = 0;
    }

    /**
     * Adds (or refreshes) a decal. frame = atlas frame id; (x, y) = its centre in world px.
     * Returns the slot.
     */
    add(frame, x, y, life = 30, alpha = 1, w = 16) {
        const slots = this.slots;
        const near = Math.max(2, w * PX * 0.22);
        let free = -1;
        let oldest = 0;
        for (let i = 0; i < this.cap; i++) {
            const d = slots[i];
            if (!d.active) {
                if (free < 0) free = i;
                continue;
            }
            if (d.frame === frame && Math.abs(d.x - x) < near && Math.abs(d.y - y) < near) {
                d.life = Math.max(d.life, life);
                d.maxLife = Math.max(d.maxLife, d.life);
                return d;
            }
            if (d.life < slots[oldest].life || !slots[oldest].active) oldest = i;
        }
        const k = free >= 0 ? free : oldest;
        const d = slots[k];
        if (!d.active) this.count++;
        d.active = true;
        d.frame = frame;
        d.x = x;
        d.y = y;
        d.life = life;
        d.maxLife = life;
        d.alpha = alpha;
        return d;
    }

    update(dt) {
        if (this.count === 0) return;
        const slots = this.slots;
        for (let i = 0; i < this.cap; i++) {
            const d = slots[i];
            if (!d.active) continue;
            d.life -= dt;
            if (d.life <= 0) {
                d.active = false;
                this.count--;
            }
        }
    }

    clear() {
        for (let i = 0; i < this.cap; i++) this.slots[i].active = false;
        this.count = 0;
    }

    /**
     * Draws visible decals from the atlas (frames = Int16Array [sx, sy, w, h]). Without an atlas canvas
     * (headless) draws nothing. Returns the number drawn.
     */
    render(ctx, atlas, l, t, r, b) {
        if (this.count === 0 || !atlas || !atlas.canvas) return 0;
        const fr = atlas.frames;
        const img = atlas.canvas;
        const slots = this.slots;
        let drawn = 0;
        let lastA = -1;
        for (let i = 0; i < this.cap; i++) {
            const d = slots[i];
            if (!d.active) continue;
            const o = d.frame * 4;
            const w = fr[o + 2] * PX;
            const h = fr[o + 3] * PX;
            const x = d.x - w * 0.5;
            const y = d.y - h * 0.5;
            if (x > r || y > b || x + w < l || y + h < t) continue;
            const ratio = d.life / d.maxLife;
            let a = ratio >= FADE_SHARE ? 1 : Math.ceil((ratio / FADE_SHARE) * ALPHA_STEPS) / ALPHA_STEPS;
            a *= d.alpha;
            if (a !== lastA) {
                ctx.globalAlpha = a;
                lastA = a;
            }
            ctx.drawImage(img, fr[o], fr[o + 1], fr[o + 2], fr[o + 3], snap(x), snap(y), w, h);
            drawn++;
        }
        ctx.globalAlpha = 1;
        return drawn;
    }
}
