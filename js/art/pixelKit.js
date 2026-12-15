/**
 * Pixel kit: a tiny procedural drawing surface that produces string sprites for spriteCompiler.
 *
 * Creatures and vessels are not hand-typed grids: each is a short recipe of shaded primitives
 * (ellipses, tapered capsules, polygons) on a char grid, so one recipe yields every facing and
 * animation frame. The kit applies the shared art direction mechanically:
 *   - light from the top-left: every primitive gets a light / mid / dark ramp by its surface
 *     normal (round shapes) or exposed edges (flat shapes);
 *   - a warm brown ink outline around the silhouette (never pure black);
 *   - a soft drop shadow toward the bottom-right, drawn only under the silhouette's free area.
 *
 * Coordinates are sprite pixels relative to the anchor (0, 0) = the creature's feet / the hull's
 * waterline centre; y grows downward, so things above the ground have negative y.
 *
 * Materials: grid.mat(name, colours, opts) registers a ramp of 1-3 colours ([light, mid, dark]);
 * the kit assigns sprite-local palette chars automatically. opts.glow = no ink outline around it
 * (fire, auras, foam), opts.flat = no shading.
 *
 * Pure data: runs in Node (unit tests) and in the browser.
 */

const CHAR_POOL = 'ABCDEFGHIJKLMNPQRSTUVWXYZbcdefghijklmnpqrstuvwxyz0123456789!#$%&*+-/:;<=>?@^_~|{}[]()';
const OUTLINE = 'o';
const SHADOW = 'a';
const EMPTY = 0;

export const INK_OUTLINE = '#2b1d14';
export const SHADOW_COLOR = 'rgba(43,29,20,0.32)';

export class PixelGrid {
    /**
     * @param {number} [size=256] - square working area; the anchor sits at (size/2, size*0.75)
     */
    constructor(size = 256) {
        this.W = size;
        this.H = size;
        this.cx = size >> 1;
        this.cy = Math.round(size * 0.75);
        this.cells = new Uint8Array(size * size);
        this.mats = new Map(); // name -> { chars: [l, m, d], glow, flat }
        this.palette = { [OUTLINE]: INK_OUTLINE, [SHADOW]: SHADOW_COLOR };
        this.glowCodes = new Set();
        this._next = 0;
        /** Drawing scale: primitive coordinates and radii are multiplied by k (fits a recipe to a size class). */
        this.k = 1;
    }

    /** Registers a material ramp. colours: string | [light, mid, dark] (1-3 entries). */
    mat(name, colours, opts = {}) {
        const list = Array.isArray(colours) ? colours : [colours];
        const ramp = list.length === 1 ? [list[0], list[0], list[0]] : list.length === 2 ? [list[0], list[0], list[1]] : list;
        const chars = [];
        const seen = new Map();
        for (const c of ramp) {
            if (seen.has(c)) { chars.push(seen.get(c)); continue; }
            const ch = CHAR_POOL[this._next++];
            if (!ch) throw new Error('pixelKit: too many colours in one sprite');
            this.palette[ch] = c;
            seen.set(c, ch);
            chars.push(ch);
            if (opts.glow) this.glowCodes.add(ch.charCodeAt(0));
        }
        this.mats.set(name, { chars, glow: !!opts.glow, flat: !!opts.flat });
        return this;
    }

    _m(name) {
        const m = this.mats.get(name);
        if (!m) throw new Error(`pixelKit: unknown material "${name}"`);
        return m;
    }

    _idx(x, y) {
        const gx = Math.floor(x) + this.cx;
        const gy = Math.floor(y) + this.cy;
        if (gx < 0 || gy < 0 || gx >= this.W || gy >= this.H) return -1;
        return gy * this.W + gx;
    }

    /** Raw char at (x, y) or 0. */
    get(x, y) {
        const i = this._idx(x, y);
        return i < 0 ? EMPTY : this.cells[i];
    }

    /** Sets one pixel to a material step (0 light, 1 mid, 2 dark). */
    dot(x, y, name, step = 1) {
        x *= this.k; y *= this.k;
        const i = this._idx(x, y);
        if (i >= 0) this.cells[i] = this._m(name).chars[step].charCodeAt(0);
        return this;
    }

    /** Clears one pixel (cut-outs: mouths, eye sockets in a silhouette). */
    clear(x, y) {
        x *= this.k; y *= this.k;
        const i = this._idx(x, y);
        if (i >= 0) this.cells[i] = EMPTY;
        return this;
    }

    _put(x, y, m, step) {
        const i = this._idx(x, y);
        if (i >= 0) this.cells[i] = m.chars[m.flat ? 1 : step].charCodeAt(0);
    }

    /** Shade step from a unit surface normal (nx, ny): light faces up-left, dark faces down-right. */
    static step(nx, ny) {
        const k = nx * 0.55 + ny * 0.83;
        if (k < -0.42) return 0;
        if (k > 0.5) return 2;
        return 1;
    }

    /** Filled, round-shaded ellipse centred at (cx, cy). */
    ellipse(cx, cy, rx, ry, name) {
        const m = this._m(name);
        const k = this.k;
        cx *= k; cy *= k; rx *= k; ry *= k;
        if (rx <= 0 || ry <= 0) return this;
        const x0 = Math.floor(cx - rx), x1 = Math.ceil(cx + rx);
        const y0 = Math.floor(cy - ry), y1 = Math.ceil(cy + ry);
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const nx = (x + 0.5 - cx) / rx;
                const ny = (y + 0.5 - cy) / ry;
                const d = nx * nx + ny * ny;
                if (d > 1) continue;
                const s = d < 0.18 ? 1 : PixelGrid.step(nx, ny);
                this._put(x, y, m, s);
            }
        }
        return this;
    }

    /** Tapered capsule from (x0, y0, radius r0) to (x1, y1, radius r1), round-shaded. */
    capsule(x0, y0, x1, y1, r0, r1 = r0, name) {
        const m = this._m(name);
        const k = this.k;
        x0 *= k; y0 *= k; x1 *= k; y1 *= k; r0 *= k; r1 *= k;
        const rmax = Math.max(r0, r1);
        const bx0 = Math.floor(Math.min(x0, x1) - rmax), bx1 = Math.ceil(Math.max(x0, x1) + rmax);
        const by0 = Math.floor(Math.min(y0, y1) - rmax), by1 = Math.ceil(Math.max(y0, y1) + rmax);
        const dx = x1 - x0, dy = y1 - y0;
        const L2 = dx * dx + dy * dy || 1e-9;
        for (let y = by0; y <= by1; y++) {
            for (let x = bx0; x <= bx1; x++) {
                const px = x + 0.5, py = y + 0.5;
                let t = ((px - x0) * dx + (py - y0) * dy) / L2;
                t = t < 0 ? 0 : t > 1 ? 1 : t;
                const qx = x0 + dx * t, qy = y0 + dy * t;
                const r = r0 + (r1 - r0) * t;
                const ox = px - qx, oy = py - qy;
                const dist = Math.hypot(ox, oy);
                if (dist > r + 0.0001) continue;
                const s = r < 1.2 ? 1 : dist < r * 0.45 ? 1 : PixelGrid.step(ox / (dist || 1), oy / (dist || 1));
                this._put(x, y, m, s);
            }
        }
        return this;
    }

    /** Axis-aligned rectangle with edge shading (top/left light, bottom/right dark). */
    rect(x, y, w, h, name) {
        const m = this._m(name);
        const k = this.k;
        x = Math.round(x * k); y = Math.round(y * k);
        w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
        for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
                let s = 1;
                if ((h >= 3 && j === 0) || (w >= 3 && i === 0)) s = 0;
                else if ((h >= 3 && j === h - 1) || (w >= 2 && i === w - 1)) s = 2;
                this._put(x + i, y + j, m, s);
            }
        }
        return this;
    }

    /** Filled polygon [[x, y], ...] with edge shading (exposed top/left light, bottom/right dark). */
    poly(pts, name, shade = true) {
        const m = this._m(name);
        if (this.k !== 1) pts = pts.map(([x, y]) => [x * this.k, y * this.k]);
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const inside = (px, py) => {
            let c = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [xi, yi] = pts[i];
                const [xj, yj] = pts[j];
                if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
            }
            return c;
        };
        for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
            for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
                if (!inside(x + 0.5, y + 0.5)) continue;
                let s = 1;
                if (shade) {
                    if (!inside(x + 0.5, y - 0.5) || !inside(x - 0.5, y + 0.5)) s = 0;
                    else if (!inside(x + 0.5, y + 1.5) || !inside(x + 1.5, y + 0.5)) s = 2;
                }
                this._put(x, y, m, s);
            }
        }
        return this;
    }

    /** 1px line (Bresenham) in one material step. */
    line(x0, y0, x1, y1, name, step = 1) {
        const m = this._m(name);
        const k = this.k;
        x0 *= k; y0 *= k; x1 *= k; y1 *= k;
        x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
        const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        let err = dx + dy;
        for (let n = 0; n < 512; n++) {
            this._put(x0, y0, m, step);
            if (x0 === x1 && y0 === y1) break;
            const e2 = 2 * err;
            if (e2 >= dy) { err += dy; x0 += sx; }
            if (e2 <= dx) { err += dx; y0 += sy; }
        }
        return this;
    }

    /** Recolours every pixel of material `from` inside a predicate region to material `to` (keeps step). */
    recolor(from, to, pred = null) {
        const a = this._m(from).chars.map((c) => c.charCodeAt(0));
        const b = this._m(to).chars.map((c) => c.charCodeAt(0));
        for (let gy = 0; gy < this.H; gy++) {
            for (let gx = 0; gx < this.W; gx++) {
                const i = gy * this.W + gx;
                const k = a.indexOf(this.cells[i]);
                if (k < 0) continue;
                if (pred && !pred(gx - this.cx, gy - this.cy)) continue;
                this.cells[i] = b[k];
            }
        }
        return this;
    }

    /** Pixel bounds of the drawn content (anchor-relative), or null when empty. */
    bounds() {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let gy = 0; gy < this.H; gy++) {
            for (let gx = 0; gx < this.W; gx++) {
                if (!this.cells[gy * this.W + gx]) continue;
                if (gx < x0) x0 = gx;
                if (gx > x1) x1 = gx;
                if (gy < y0) y0 = gy;
                if (gy > y1) y1 = gy;
            }
        }
        if (x1 < x0) return null;
        return { x0: x0 - this.cx, y0: y0 - this.cy, x1: x1 - this.cx, y1: y1 - this.cy };
    }

    /** Horizontal shear about the anchor row (topple pose): row y shifts by round(-y * k). */
    shear(k) {
        const out = new Uint8Array(this.cells.length);
        for (let gy = 0; gy < this.H; gy++) {
            const shift = Math.round(-(gy - this.cy) * k);
            for (let gx = 0; gx < this.W; gx++) {
                const c = this.cells[gy * this.W + gx];
                if (!c) continue;
                const nx = gx + shift;
                if (nx >= 0 && nx < this.W) out[gy * this.W + nx] = c;
            }
        }
        this.cells = out;
        return this;
    }

    /**
     * Rotates the drawing 90° so it lies on its side (death pose), resting on the ground line.
     * dir = 1 tips the top toward +x (falls forward), -1 toward -x.
     */
    lieDown(dir = 1) {
        const b = this.bounds();
        if (!b) return this;
        const out = new Uint8Array(this.cells.length);
        // Rotate about the anchor, then lift so the lowest pixel sits on y = 0.
        const pts = [];
        let maxY = -Infinity;
        for (let gy = 0; gy < this.H; gy++) {
            for (let gx = 0; gx < this.W; gx++) {
                const c = this.cells[gy * this.W + gx];
                if (!c) continue;
                const x = gx - this.cx, y = gy - this.cy;
                const nx = dir > 0 ? -y : y;
                const ny = dir > 0 ? x : -x;
                pts.push(nx, ny, c);
                if (ny > maxY) maxY = ny;
            }
        }
        for (let i = 0; i < pts.length; i += 3) {
            const gx = pts[i] + this.cx;
            const gy = pts[i + 1] - maxY + this.cy;
            if (gx >= 0 && gy >= 0 && gx < this.W && gy < this.H) out[gy * this.W + gx] = pts[i + 2];
        }
        this.cells = out;
        return this;
    }

    /** Upside down (legs in the air: death pose of long, low bodies), resting on the ground line. */
    flipUp() {
        const b = this.bounds();
        if (!b) return this;
        const out = new Uint8Array(this.cells.length);
        for (let y = b.y0; y <= b.y1; y++) {
            for (let x = b.x0; x <= b.x1; x++) {
                const c = this.get(x, y);
                if (!c) continue;
                const i = this._idx(x, b.y0 - y); // mirrored; the top row lands on y = 0
                if (i >= 0) out[i] = c;
            }
        }
        this.cells = out;
        return this;
    }

    /** Ink outline around the silhouette (4-neighbourhood); glow materials are not outlined. */
    outline() {
        const { W, H, cells } = this;
        const o = OUTLINE.charCodeAt(0);
        const sh = SHADOW.charCodeAt(0);
        const solid = (i) => cells[i] && cells[i] !== o && cells[i] !== sh && !this.glowCodes.has(cells[i]);
        const add = [];
        for (let gy = 0; gy < H; gy++) {
            for (let gx = 0; gx < W; gx++) {
                const i = gy * W + gx;
                if (cells[i] && !this.glowCodes.has(cells[i])) continue;
                if ((gx > 0 && solid(i - 1)) || (gx < W - 1 && solid(i + 1)) || (gy > 0 && solid(i - W)) || (gy < H - 1 && solid(i + W))) {
                    add.push(i);
                }
            }
        }
        for (const i of add) cells[i] = o;
        return this;
    }

    /** Soft drop shadow ellipse (only into empty pixels), offset toward the bottom-right. */
    shadow(cx, cy, rx, ry) {
        const sh = SHADOW.charCodeAt(0);
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
            for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
                const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
                if (nx * nx + ny * ny > 1) continue;
                const i = this._idx(x, y);
                if (i >= 0 && !this.cells[i]) this.cells[i] = sh;
            }
        }
        return this;
    }

    /** Sprite definition for compileSprite (trimmed to content). */
    toDef(scale = 0.5) {
        const b = this.bounds();
        if (!b) return { scale, palette: { ...this.palette }, layers: [] };
        const rows = [];
        for (let y = b.y0; y <= b.y1; y++) {
            let r = '';
            for (let x = b.x0; x <= b.x1; x++) {
                const c = this.get(x, y);
                r += c ? String.fromCharCode(c) : '.';
            }
            rows.push(r);
        }
        return { scale, palette: { ...this.palette }, layers: [{ ox: b.x0, oy: b.y0, rows }] };
    }
}
