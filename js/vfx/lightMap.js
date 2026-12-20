/**
 * Night light map: a low-resolution offscreen buffer aligned to the world grid. Each frame it is filled
 * with the ambient light (deep blue at night, warm at dusk, grey under storms), radial lights are added
 * into it ('lighter': fires, lava, windows, campfires, forges, magic, explosions, lightning), and the
 * result is multiplied over the drawn world. Darkness reads as darkness and light pools as light; the
 * additive glow pass on top then adds the bloom.
 *
 * Lights are plain numbers in a preallocated Float32Array (no allocation per light), culled to the view
 * and capped. Texels are world-aligned (1, 2, 4… world units) so pools stay still while the camera pans
 * and keep the pixel-art banding. Without a canvas (headless) lights are still collected (tests) but
 * nothing is drawn.
 */

import { makeCanvas, paintLight, imgToCanvas } from './pixelSprites.js';

const STRIDE = 7; // x, y, radius, r, g, b, intensity

/** Light sprite falloff at distance d (0 centre .. 1 edge), as painted by paintLight(size, bands). */
export function lightFalloff(d, bands = 6) {
    if (d >= 1) return 0;
    const v = (1 - d) * (1 - d) * 0.6 + (1 - d) * 0.4;
    return Math.ceil(v * bands) / bands;
}

/** sRGB channel (0..1) to linear light. */
export function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
/** Max light-map width in texels at quality 1 (scaled down with quality). */
const MAX_TEXELS = 480;

export class LightMap {
    /** @param {number} [maxLights=200] */
    constructor(maxLights = 200) {
        this.maxLights = maxLights;
        this.data = new Float32Array(maxLights * STRIDE);
        this.count = 0;
        this.dropped = 0;
        this.active = false;
        this.ambient = [1, 1, 1];
        this.l = 0;
        this.t = 0;
        this.r = 0;
        this.b = 0;
        this.texel = 1;
        this.quality = 1;
        this._canvas = null;
        this._ctx = null;
        this._base = null; // white banded light sprite
        this._tints = new Map();
        this._ambientCss = 'rgb(255,255,255)';
        this._ambientKey = -1;
    }

    /**
     * Starts a frame. ambient = [r, g, b] in 0..1 (1,1,1 = no darkening). active = false skips the pass
     * (bright day, no storm); add() then only counts.
     */
    begin(l, t, r, b, ambient, active, quality = 1) {
        this.l = l;
        this.t = t;
        this.r = r;
        this.b = b;
        this.count = 0;
        this.dropped = 0;
        this.active = !!active;
        this.quality = quality;
        this.ambient[0] = ambient[0];
        this.ambient[1] = ambient[1];
        this.ambient[2] = ambient[2];
        const ar = Math.round(ambient[0] * 255);
        const ag = Math.round(ambient[1] * 255);
        const ab = Math.round(ambient[2] * 255);
        const key = (ar << 16) | (ag << 8) | ab;
        if (key !== this._ambientKey) {
            this._ambientKey = key; // the css string only changes with the light (no string per frame)
            this._ambientCss = `rgb(${ar},${ag},${ab})`;
        }
    }

    /** Adds a radial light (world px, colour 0..255, intensity 0..1+). Culled to the view; capped. */
    add(x, y, radius, r, g, b, intensity = 1) {
        if (!(radius > 0) || !(intensity > 0.01)) return false;
        if (x + radius < this.l || x - radius > this.r || y + radius < this.t || y - radius > this.b) return false;
        if (this.count >= this.maxLights) {
            this.dropped++;
            return false;
        }
        const o = this.count * STRIDE;
        const d = this.data;
        d[o] = x;
        d[o + 1] = y;
        d[o + 2] = radius;
        d[o + 3] = r;
        d[o + 4] = g;
        d[o + 5] = b;
        d[o + 6] = intensity;
        this.count++;
        return true;
    }

    /**
     * CPU-side sample of the light map at a world point, as render() would composite it (ambient, then
     * every light added, the over-bright second pass, clamped): writes the multiplier per channel (0..1)
     * into out and returns it. For tests and tools (photosensitivity checks), not used per frame.
     */
    sample(x, y, out = [0, 0, 0]) {
        let r = this.ambient[0];
        let g = this.ambient[1];
        let b = this.ambient[2];
        const d = this.data;
        for (let i = 0; i < this.count; i++) {
            const o = i * STRIDE;
            const rad = d[o + 2];
            const dist = Math.hypot(x - d[o], y - d[o + 1]);
            if (dist >= rad) continue;
            const I = d[o + 6];
            let v = Math.min(1, I) * lightFalloff(dist / rad);
            if (I > 1) v += Math.min(1, I - 1) * lightFalloff(dist / (rad * 0.6));
            r += v * ((d[o + 3] & 0xf0) | 8) / 255;
            g += v * ((d[o + 4] & 0xf0) | 8) / 255;
            b += v * ((d[o + 5] & 0xf0) | 8) / 255;
        }
        out[0] = Math.min(1, r);
        out[1] = Math.min(1, g);
        out[2] = Math.min(1, b);
        return out;
    }

    _sprite(r, g, b) {
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        let s = this._tints.get(key);
        if (s !== undefined) return s;
        if (!this._base) this._base = imgToCanvas(paintLight(64, 6)) || false;
        if (!this._base) return null;
        if (this._tints.size > 48) this._tints.clear();
        s = makeCanvas(64, 64);
        if (s) {
            const g2 = s.getContext('2d');
            g2.drawImage(this._base, 0, 0);
            g2.globalCompositeOperation = 'source-in';
            g2.fillStyle = `rgb(${r & 0xf0 | 8},${g & 0xf0 | 8},${b & 0xf0 | 8})`;
            g2.fillRect(0, 0, 64, 64);
        }
        this._tints.set(key, s);
        return s;
    }

    /** Texel size (world units) for a view width: 1, 2, 4, … keeping the buffer under MAX_TEXELS × quality. */
    texelFor(viewW) {
        const max = Math.max(160, MAX_TEXELS * this.quality);
        let t = 1;
        while (viewW / t > max && t < 64) t *= 2;
        return t;
    }

    /** Multiplies the light map over the world (call inside the world transform). */
    render(ctx) {
        if (!this.active) return false;
        const tex = this.texelFor(this.r - this.l);
        this.texel = tex;
        const ox = Math.floor(this.l / tex) * tex;
        const oy = Math.floor(this.t / tex) * tex;
        const w = Math.ceil((this.r - ox) / tex) + 1;
        const h = Math.ceil((this.b - oy) / tex) + 1;
        if (!this._canvas || this._canvas.width < w || this._canvas.height < h) {
            this._canvas = makeCanvas(Math.max(w, this._canvas?.width ?? 0), Math.max(h, this._canvas?.height ?? 0));
            this._ctx = this._canvas ? this._canvas.getContext('2d') : null;
        }
        const lc = this._ctx;
        if (!lc) return false;
        lc.globalCompositeOperation = 'source-over';
        lc.globalAlpha = 1;
        lc.imageSmoothingEnabled = false;
        lc.fillStyle = this._ambientCss;
        lc.fillRect(0, 0, w, h);
        lc.globalCompositeOperation = 'lighter';
        const d = this.data;
        const inv = 1 / tex;
        for (let i = 0; i < this.count; i++) {
            const o = i * STRIDE;
            const s = this._sprite(d[o + 3] | 0, d[o + 4] | 0, d[o + 5] | 0);
            if (!s) continue;
            const rad = d[o + 2];
            lc.globalAlpha = Math.min(1, d[o + 6]);
            const size = Math.max(1, Math.round(rad * 2 * inv));
            lc.drawImage(s, Math.round((d[o] - rad - ox) * inv), Math.round((d[o + 1] - rad - oy) * inv), size, size);
            if (d[o + 6] > 1) {
                // over-bright light: a second, tighter pass
                lc.globalAlpha = Math.min(1, d[o + 6] - 1);
                const s2 = Math.max(1, Math.round(size * 0.6));
                lc.drawImage(s, Math.round((d[o] - ox) * inv - s2 / 2), Math.round((d[o + 1] - oy) * inv - s2 / 2), s2, s2);
            }
        }
        lc.globalAlpha = 1;
        lc.globalCompositeOperation = 'source-over';
        const prevOp = ctx.globalCompositeOperation;
        const prevSmooth = ctx.imageSmoothingEnabled;
        ctx.globalCompositeOperation = 'multiply';
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this._canvas, 0, 0, w, h, ox, oy, w * tex, h * tex);
        ctx.globalCompositeOperation = prevOp || 'source-over';
        ctx.imageSmoothingEnabled = prevSmooth;
        return true;
    }
}
