/**
 * Creature sprites: every non-civilised race in js/race.js (animals, monsters, mythic bosses).
 *
 * 32px-per-tile art (scale 0.5), anchor = feet. Each species is a recipe (archetype + parameters)
 * drawn on a PixelGrid (js/art/pixelKit.js), so one recipe yields every facing and frame:
 *   views:  's' (toward the viewer), 'n' (away), 'e' (side, facing right); 'w' = flipped 'e'.
 *   anims:  idle, move, attack, death (frame counts per size class, see ANIM_FRAMES).
 * Light comes from the top-left, outlines are brown ink, drop shadows fall to the bottom-right.
 *
 * Size classes follow the art direction (tiles = largest visible extent):
 *   small 0.3-0.6, medium 0.7-1.2, large 1.5-2.5, giant 3-5.
 * Sprites are compiled lazily (js/render/creatureSprites.js caches them in the world atlas).
 */

import { PixelGrid } from '../pixelKit.js';
import { compileSprite } from '../spriteCompiler.js';
import { mixHex } from '../palettes.js';

export const TILE_PX = 32;

export const SIZE_CLASSES = Object.freeze({
    small: { min: 0.3, max: 0.6 },
    medium: { min: 0.7, max: 1.2 },
    large: { min: 1.5, max: 2.5 },
    giant: { min: 3, max: 5 },
});

/** Frames per animation by size class (spec: small = 2 move frames, giants get extra idle frames for wing flaps). */
export const ANIM_FRAMES = Object.freeze({
    small: { idle: 2, move: 2, attack: 3, death: 3 },
    medium: { idle: 2, move: 4, attack: 3, death: 3 },
    large: { idle: 2, move: 4, attack: 3, death: 3 },
    giant: { idle: 4, move: 4, attack: 3, death: 3 },
});

export const ANIMS = Object.freeze(['idle', 'move', 'attack', 'death']);
export const VIEWS = Object.freeze(['s', 'n', 'e']);

// --- colour helpers -----------------------------------------------------------------------

const INK = '#2b1d14';
const WARM_LIGHT = '#fff1d0';

/** [light, mid, dark] ramp from a base colour (warm highlight, ink-leaning shadow). */
export function ramp(base, l = 0.32, d = 0.38) {
    return [mixHex(base, WARM_LIGHT, l), base, mixHex(base, INK, d)];
}
/** Darker ramp for far limbs. */
function farRamp(base) {
    return ramp(mixHex(base, INK, 0.28), 0.2, 0.35);
}

/** Gait phase: 4-frame cycles hit contact / passing poses; 2-frame cycles get both stride extremes. */
function gaitPhase(f, n) {
    return ((n >= 4 ? f : f + 0.5) / n) * Math.PI * 2;
}

// --- shared parts ---------------------------------------------------------------------------

function ear(g, type, x, y, size, dirX, mat) {
    switch (type) {
        case 'pointy':
            g.poly([[x - size * 0.55, y + 1], [x + dirX * size * 0.15, y - size], [x + size * 0.55, y + 1]], mat);
            break;
        case 'round':
            g.ellipse(x, y - size * 0.3, size * 0.6, size * 0.55, mat);
            break;
        case 'long':
            g.capsule(x, y + 1, x - dirX * size * 0.25, y - size * 1.6, size * 0.38, size * 0.32, mat);
            break;
        case 'floppy':
            g.capsule(x, y, x - dirX * size * 0.6, y + size * 0.6, size * 0.4, size * 0.3, mat);
            break;
        default:
            break;
    }
}

/**
 * Wing (bat / bird / feathered) for side and front views. root = shoulder, span = length,
 * up = flap amount (-1 down .. 1 up), sx = +1 right / -1 left.
 */
function wing(g, rx, ry, span, up, sx, kind, mem, bone) {
    const tipY = ry - span * (0.55 + up * 0.45);
    const tipX = rx + sx * span * (0.92 - Math.abs(up) * 0.12);
    if (kind === 'bat') {
        const midX = rx + sx * span * 0.5;
        const midY = ry - span * (0.35 + up * 0.35);
        const pts = [
            [rx, ry - 1],
            [midX, midY],
            [tipX, tipY],
            [tipX - sx * span * 0.06, ry + span * 0.15 - up * span * 0.2],
            [rx + sx * span * 0.66, ry + span * 0.08 - up * span * 0.12],
            [rx + sx * span * 0.45, ry + span * 0.26 - up * span * 0.15],
            [rx + sx * span * 0.2, ry + span * 0.18],
            [rx, ry + span * 0.2],
        ];
        g.poly(pts, mem);
        g.line(rx, ry - 1, midX, midY, bone, 1);
        g.line(midX, midY, tipX, tipY, bone, 1);
        g.line(midX, midY, rx + sx * span * 0.66, ry + span * 0.08 - up * span * 0.12, bone, 2);
        g.line(midX, midY, rx + sx * span * 0.45, ry + span * 0.26 - up * span * 0.15, bone, 2);
    } else {
        // feathered: leading edge to the tip, scalloped trailing edge of primaries, covert band
        const back = ry + span * 0.22 - up * span * 0.1;
        const pts = [[rx, ry - 1.5], [rx + sx * span * 0.45, tipY + span * 0.12], [tipX, tipY]];
        const nF = 4;
        for (let k = 1; k <= nF; k++) {
            const t = k / nF;
            const ex = tipX + (rx + sx * span * 0.1 - tipX) * t;
            const ey = tipY + (back - tipY) * t;
            pts.push([ex - sx * span * 0.04, ey + span * 0.06]);
            pts.push([ex - sx * span * 0.07, ey - span * 0.03]);
        }
        pts.push([rx, ry + span * 0.18]);
        g.poly(pts, mem);
        g.capsule(rx, ry, rx + sx * span * 0.45, tipY + span * 0.18, span * 0.09, span * 0.06, bone);
    }
}

// --- archetype: quadruped ---------------------------------------------------------------------

/**
 * P: len (body half-length), h (body half-height), leg, legR, stride, lift,
 *    head: { r, dx, dy, snout, snoutR, snoutDY, ear, earSize, neckR }
 *    tail: { type, len, r, dy }
 *    mats: body, far, belly?, leg?, snout?, nose, eye, tail? (+ species extras)
 *    extra(g, c) hook for horns, wool, wings...
 */
function quadruped(g, P, pose) {
    const { dir, anim, f, n } = pose;
    const L = P.len, H = P.h;
    const t = gaitPhase(f, n);
    const moving = anim === 'move';
    const gait = moving ? Math.sin(t) : 0;
    const lift = moving ? Math.max(0, Math.cos(t)) * P.lift : 0;
    const lift2 = moving ? Math.max(0, -Math.cos(t)) * P.lift : 0;
    const breathe = anim === 'idle' && f % 2 === 1 ? 1 : 0;
    const bob = moving ? -Math.round(Math.abs(Math.sin(t)) * (P.bob ?? 1)) : 0;
    const lunge = anim === 'attack' ? [-1, 3, 1][f] : 0;
    const rear = anim === 'attack' ? [1, -1, 0][f] : 0;
    const by = -(P.leg + H) + bob - (P.hop && moving ? Math.round(Math.abs(Math.sin(t)) * P.hop) : 0);
    const hd = P.head;
    const legMat = P.mats.leg ? 'leg' : 'body';
    const farLegMat = 'far';
    const c = { dir, anim, f, n, t, by, L, H, gait, lunge, rear, breathe, bob, moving };

    if (dir === 'e') {
        const fx = L * 0.58, rx = -L * 0.58;
        const top = by + H * 0.25;
        const s = P.stride * gait;
        const leg = (x, off, up, mat) => {
            g.capsule(x, top, x + off, -up - 0.5, P.legR, P.legR * 0.85, mat);
            if (P.hoof) g.rect(x + off - P.legR + 0.5, -up - 1, Math.max(2, P.legR * 2), 1.5, 'hoof');
        };
        // far legs (behind), tail
        leg(fx + 1.5, -s, lift2, farLegMat);
        leg(rx + 1.5, s, lift, farLegMat);
        if (P.extraBack) P.extraBack(g, c);
        if (P.tail) {
            const tl = P.tail;
            const wag = moving ? Math.round(Math.sin(t * 2)) : breathe;
            const x0 = -L * 0.9, y0 = by - H * 0.2 + (tl.dy ?? 0);
            const tmat = P.mats.tail ? 'tail' : 'body';
            if (tl.type === 'bushy') {
                g.capsule(x0, y0, x0 - tl.len, y0 + tl.len * 0.45 + wag, tl.r * 0.7, tl.r, tmat);
                if (P.mats.tip) g.ellipse(x0 - tl.len - tl.r * 0.2, y0 + tl.len * 0.45 + wag, tl.r * 0.7, tl.r * 0.7, 'tip');
            } else if (tl.type === 'thin') {
                g.capsule(x0, y0, x0 - tl.len, y0 + tl.len * 0.8 + wag, tl.r, tl.r * 0.6, tmat);
            } else if (tl.type === 'whip') {
                g.capsule(x0, y0, x0 - tl.len * 0.6, y0 + tl.len * 0.3, tl.r, tl.r * 0.7, tmat);
                g.capsule(x0 - tl.len * 0.6, y0 + tl.len * 0.3, x0 - tl.len, y0 + tl.len * 0.1 + wag * 2, tl.r * 0.7, tl.r * 0.3, tmat);
            } else if (tl.type === 'mane') {
                g.capsule(x0, y0 - 1, x0 - tl.len * 0.5, y0 + tl.len * 0.9 + wag, tl.r, tl.r * 0.8, tmat);
            } else if (tl.type === 'puff') {
                g.ellipse(x0 + 0.5, y0, tl.r, tl.r, tmat);
            } else if (tl.type === 'stub') {
                g.capsule(x0, y0, x0 - tl.len, y0 - tl.len * 0.4 + wag, tl.r, tl.r * 0.6, tmat);
            }
        }
        // body
        g.ellipse(rear * 0.5, by + breathe * 0.3, L, H + breathe * 0.3, 'body');
        if (P.mats.belly) g.ellipse(0, by + H * 0.55, L * 0.7, H * 0.38, 'belly');
        // near legs
        leg(fx, s, lift, legMat);
        leg(rx, -s, lift2, legMat);
        // neck + head
        const hx = L * 0.85 + hd.dx + lunge;
        const hy = by - H * 0.55 + hd.dy + (anim === 'attack' && f === 1 ? 2 : 0) + (P.grazes && anim === 'idle' && f === 1 ? 2 : 0);
        c.hx = hx; c.hy = hy;
        if (P.extraMid) P.extraMid(g, c);
        if (P.extra && !hd.r) { P.extra(g, c); return; }
        if (hd.neckR) g.capsule(L * 0.5, by - H * 0.2, hx - hd.r * 0.3, hy + hd.r * 0.2, hd.neckR, hd.neckR * 0.8, 'body');
        if (hd.ear) ear(g, hd.ear, hx - hd.r * 0.35, hy - hd.r * 0.7, hd.earSize, 1, hd.earMat ?? 'body');
        g.ellipse(hx, hy, hd.r * (hd.rx ?? 1.05), hd.r, hd.mat ?? 'body');
        if (hd.snout) {
            const mouthOpen = anim === 'attack' && f === 1 && hd.snoutR >= 1.5;
            g.capsule(hx + hd.r * 0.3, hy + (hd.snoutDY ?? 0) * 0.3, hx + hd.r * 0.4 + hd.snout, hy + (hd.snoutDY ?? 0), hd.snoutR * 1.1, hd.snoutR * 0.85, P.mats.snout ? 'snout' : (hd.mat ?? 'body'));
            const nx = hx + hd.r * 0.4 + hd.snout + hd.snoutR * 0.6;
            g.dot(Math.round(nx - 0.5), Math.round(hy + (hd.snoutDY ?? 0) - hd.snoutR * 0.5), 'nose', 1);
            if (mouthOpen) {
                g.line(hx + hd.r * 0.5, hy + (hd.snoutDY ?? 0) + hd.snoutR * 0.4, nx, hy + (hd.snoutDY ?? 0) + hd.snoutR * 0.6, 'mouth', 1);
            }
        }
        const er = hd.eyeR ?? 1;
        const ex = Math.round(hx + hd.r * 0.25), ey = Math.round(hy - hd.r * 0.3);
        g.dot(ex, ey, 'eye', 1);
        if (er > 1) { g.dot(ex + 1, ey, 'eye', 1); g.dot(ex, ey + 1, 'eye', 1); g.dot(ex + 1, ey + 1, 'eye', 1); }
        if (P.extra) P.extra(g, c);
        return;
    }

    // front ('s') / back ('n')
    const W = P.wFront ?? H * 1.05;
    const front = dir === 's';
    const legTop = by + H * 0.2;
    const fl = (x, up, mat, short = 0) => {
        g.capsule(x, legTop, x, -up - 0.5 - short, P.legR, P.legR * 0.85, mat);
        if (P.hoof) g.rect(x - P.legR + 0.5, -up - 1 - short, Math.max(2, P.legR * 2), 1.5, 'hoof');
    };
    const hx = 0;
    const hy = front ? by - H * 0.35 + hd.dy * 0.6 + (anim === 'attack' && f === 1 ? 2 : 0) + (P.grazes && anim === 'idle' && f === 1 ? 2 : 0) : by - H * 0.75 + hd.dy * 0.5;
    c.hx = hx; c.hy = hy; c.W = W;
    const head = () => {
        if (!hd.r) return;
        if (hd.ear) {
            ear(g, hd.ear, -hd.r * 0.75, hy - hd.r * 0.55, hd.earSize, -1, hd.earMat ?? 'body');
            ear(g, hd.ear, hd.r * 0.75, hy - hd.r * 0.55, hd.earSize, 1, hd.earMat ?? 'body');
        }
        g.ellipse(hx, hy, hd.r * (hd.rxFront ?? 1), hd.r, hd.mat ?? 'body');
        if (front) {
            if (hd.snout) {
                const sm = P.mats.snout ? 'snout' : (hd.mat ?? 'body');
                const sy = hy + hd.r * 0.5 + Math.min(2, hd.snout * 0.2);
                g.ellipse(hx, sy, hd.snoutR * 1.15, hd.snoutR * 0.95, sm);
                g.dot(-0.5, Math.round(sy - hd.snoutR * 0.45), 'nose', 1);
                if (hd.snoutR >= 2) g.dot(0.5, Math.round(sy - hd.snoutR * 0.45), 'nose', 1);
                if (anim === 'attack' && f === 1 && hd.snoutR >= 1.5) g.line(-1, sy + hd.snoutR * 0.5, 1, sy + hd.snoutR * 0.5, 'mouth', 1);
            }
            const ex = Math.max(1, Math.round(hd.r * 0.45));
            const ey = Math.round(hy - hd.r * 0.2);
            g.dot(-ex - 1, ey, 'eye', 1);
            g.dot(ex, ey, 'eye', 1);
            if ((hd.eyeR ?? 1) > 1) { g.dot(-ex - 1, ey + 1, 'eye', 1); g.dot(ex, ey + 1, 'eye', 1); }
        }
    };
    // rear legs (short, far), then body; front legs; head in front (or behind, from the back)
    const lA = moving ? lift : 0, lB = moving ? lift2 : 0;
    fl(-W * 0.42, lB, farLegMat, 1);
    fl(W * 0.42, lA, farLegMat, 1);
    if (!front) {
        if (P.extraBack) P.extraBack(g, c);
        head();
    } else if (P.tail && P.tail.type === 'bushy') {
        const tl = P.tail;
        const wag = moving ? Math.round(Math.sin(t * 2) * 2) : breathe;
        g.capsule(W * 0.4, by - H * 0.2, W * 0.6 + tl.len * 0.4 + wag, by - H * 0.9, tl.r * 0.7, tl.r * 0.8, P.mats.tail ? 'tail' : 'body');
        if (P.extraBack) P.extraBack(g, c);
    } else if (P.extraBack) P.extraBack(g, c);
    g.ellipse(0, by + breathe * 0.3, W, H + breathe * 0.3, 'body');
    if (front && P.mats.belly) g.ellipse(0, by + H * 0.25, W * 0.55, H * 0.55, 'belly');
    fl(-W * 0.5, lA, legMat);
    fl(W * 0.5, lB, legMat);
    if (P.extraMid) P.extraMid(g, c);
    if (front) {
        if (hd.neckR) g.capsule(0, by - H * 0.3, 0, hy, hd.neckR * 1.1, hd.neckR, 'body');
        head();
    } else if (P.tail) {
        const tl = P.tail;
        const wag = moving ? Math.round(Math.sin(t * 2) * 2) : breathe;
        const tmat = P.mats.tail ? 'tail' : 'body';
        if (tl.type === 'puff') g.ellipse(0, by - H * 0.1, tl.r, tl.r, tmat);
        else if (tl.type === 'bushy') {
            g.capsule(0, by - H * 0.2, wag, by + H * 0.9, tl.r * 0.7, tl.r, tmat);
            if (P.mats.tip) g.ellipse(wag, by + H * 0.9 + tl.r * 0.3, tl.r * 0.65, tl.r * 0.65, 'tip');
        } else g.capsule(0, by - H * 0.3, wag, by + H * 0.3 + tl.len * 0.4, tl.r, tl.r * 0.6, tmat);
    }
    if (P.extra) P.extra(g, c);
}

// --- archetype: biped ---------------------------------------------------------------------------

/**
 * P: hip (leg length), legR, legGap, torsoH, torsoW, headR, armR, armLen, hunch, mats: body, far, head?, eye
 */
function biped(g, P, pose) {
    const { dir, anim, f, n } = pose;
    const t = gaitPhase(f, n);
    const moving = anim === 'move';
    const gait = moving ? Math.sin(t) : 0;
    const bob = moving ? -Math.round(Math.abs(Math.sin(t))) : (anim === 'idle' && f % 2 ? 1 : 0);
    const hipY = -P.hip + Math.max(0, bob);
    const shY = hipY - P.torsoH + bob;
    const hx0 = (P.hunch ?? 0);
    const c = { dir, anim, f, n, t, hipY, shY, gait, bob, moving };
    const legM = P.mats.leg ? 'leg' : 'body';
    const armM = P.mats.arm ? 'arm' : 'body';
    const atk = anim === 'attack' ? f : -1;

    if (dir === 'e') {
        const s = gait * P.stride;
        const up1 = moving ? Math.max(0, Math.cos(t)) * 1.5 : 0;
        const up2 = moving ? Math.max(0, -Math.cos(t)) * 1.5 : 0;
        g.capsule(-1, hipY, -1 - s, -0.5 - up2, P.legR, P.legR * 0.9, 'far');
        // far arm
        g.capsule(hx0 - 1, shY + 1, hx0 - 1 - s * 0.8 + (P.armsForward ? P.armLen * 0.7 : 0), shY + P.armLen * (P.armsForward ? 0.3 : 1), P.armR, P.armR * 0.85, 'far');
        if (P.extraBack) P.extraBack(g, c);
        g.capsule(0, hipY, s, -0.5 - up1, P.legR, P.legR * 0.9, legM);
        g.capsule(0, hipY - P.legR * 0.5, hx0, shY + P.torsoW * 0.35, P.torsoW * 0.5, P.torsoW * 0.55, 'body');
        if (P.extraMid) P.extraMid(g, c);
        const hy = shY - P.headR * 0.7 + (P.headDY ?? 0);
        const hxx = hx0 + (P.headDX ?? 1) + (atk === 1 ? 1 : 0);
        c.hx = hxx; c.hy = hy;
        g.ellipse(hxx, hy, P.headR * 0.95, P.headR, P.mats.head ? 'head' : 'body');
        g.dot(Math.round(hxx + P.headR * 0.4), Math.round(hy - P.headR * 0.15), 'eye', 1);
        // near arm (attack: raise & strike)
        let ax = hx0 + 1 + s * 0.8 + (P.armsForward ? P.armLen * 0.8 : 0), ay = shY + P.armLen * (P.armsForward ? 0.3 : 1);
        if (atk === 0) { ax = hx0 - 1; ay = shY - P.armLen * 0.8; }
        if (atk === 1) { ax = hx0 + P.armLen * 1.05; ay = shY + P.armLen * 0.15; }
        if (atk === 2) { ax = hx0 + P.armLen * 0.7; ay = shY + P.armLen * 0.7; }
        c.handX = ax; c.handY = ay;
        g.capsule(hx0 + 1, shY + 1, ax, ay, P.armR, P.armR * 0.85, armM);
        if (P.extra) P.extra(g, c);
        return;
    }
    const front = dir === 's';
    const lx = P.legGap;
    const l1 = moving ? Math.max(0, Math.sin(t)) * 2 : 0;
    const l2 = moving ? Math.max(0, -Math.sin(t)) * 2 : 0;
    g.capsule(-lx, hipY, -lx, -0.5 - l1, P.legR, P.legR * 0.9, legM);
    g.capsule(lx, hipY, lx, -0.5 - l2, P.legR, P.legR * 0.9, legM);
    if (P.extraBack) P.extraBack(g, c);
    const hy = shY - P.headR * 0.7 + (P.headDY ?? 0);
    c.hx = 0; c.hy = hy;
    if (!front) g.ellipse(0, hy, P.headR, P.headR, P.mats.head ? 'head' : 'body');
    g.capsule(0, hipY - P.legR * 0.3, 0, shY + P.torsoW * 0.3, P.torsoW * 0.62, P.torsoW * 0.72, 'body');
    if (P.extraMid) P.extraMid(g, c);
    // arms at the sides (attack: both raised / forward)
    const sw = P.torsoW * 0.72 + P.armR * 0.6;
    const raise = atk === 0 ? -P.armLen * 0.9 : atk === 1 ? P.armLen * 0.2 : P.armLen * 0.6;
    for (const sx of [-1, 1]) {
        const swing = moving ? Math.sin(t) * sx * 1.2 : 0;
        const ey = atk >= 0 ? shY + raise : shY + P.armLen + swing;
        const ex = sx * (sw + (atk === 1 ? -1 : 0.5));
        g.capsule(sx * sw, shY + 1, ex, ey, P.armR, P.armR * 0.85, armM);
        if (sx > 0) { c.handX = ex; c.handY = ey; }
        else { c.handXL = ex; c.handYL = ey; }
    }
    if (front) {
        g.ellipse(0, hy, P.headR, P.headR, P.mats.head ? 'head' : 'body');
        const ex = Math.max(1, Math.round(P.headR * 0.4));
        g.dot(-ex - 1, Math.round(hy - P.headR * 0.1), 'eye', 1);
        g.dot(ex, Math.round(hy - P.headR * 0.1), 'eye', 1);
        if (P.eyeR > 1) { g.dot(-ex - 1, Math.round(hy - P.headR * 0.1) + 1, 'eye', 1); g.dot(ex, Math.round(hy - P.headR * 0.1) + 1, 'eye', 1); }
    }
    if (P.extra) P.extra(g, c);
}

// --- archetype: crab / scorpion -----------------------------------------------------------------

function arthropod(g, P, pose) {
    const { dir, anim, f, n } = pose;
    const t = gaitPhase(f, n);
    const moving = anim === 'move';
    const by = -P.legH - P.h + (anim === 'idle' && f % 2 ? 0.5 : 0);
    const W = dir === 'e' && !P.sideways ? P.w * 0.8 : P.w;
    const snap = anim === 'attack' ? [2, -2, 0][f] : (anim === 'idle' ? (f % 2 ? 1 : 0) : 0);
    const c = { dir, anim, f, n, t, by, W, moving };
    // legs (3-4 per side), alternating lift
    for (let k = 0; k < P.legs; k++) {
        const ph = moving ? Math.sin(t + k * 2.1) : 0;
        for (const sx of [-1, 1]) {
            const up = Math.max(0, ph * sx) * 1.5;
            const x0 = sx * W * (0.55 + k * 0.1);
            const kneeX = sx * (W * 0.95 + k * P.legSpread);
            const kneeY = by - P.h * 0.4 - 1 + k * 0.5 - up;
            const footX = sx * (W * 1.05 + k * P.legSpread * 1.3) + (dir === 'e' ? 1 : 0);
            g.capsule(x0, by + P.h * 0.2, kneeX, kneeY, P.legR, P.legR * 0.8, 'far');
            g.capsule(kneeX, kneeY, footX, -0.5 - up, P.legR * 0.8, P.legR * 0.6, 'far');
        }
    }
    if (P.tail && dir !== 's') {
        // scorpion tail: segmented arc over the back, stinger forward
        const seg = P.tail.seg;
        const strike = anim === 'attack' ? [0, 3, 1][f] : 0;
        let px = dir === 'e' ? -W * 0.8 : 0, py = by;
        for (let k = 0; k < seg; k++) {
            const a = (k / (seg - 1)) * Math.PI * 0.95;
            const nx = (dir === 'e' ? -W * 0.8 - Math.sin(a) * P.tail.r * 0.6 + (1 - Math.cos(a)) * P.tail.r * 0.4 + strike * (k / seg) : 0);
            const ny = by - Math.sin(a) * P.tail.r * 1.3 - (1 - Math.cos(a)) * P.tail.r * 0.3 - (dir === 'n' ? k * 0.5 : 0);
            g.ellipse(nx, ny, P.tail.w * (1 - k * 0.08), P.tail.w * (1 - k * 0.08), 'body');
            px = nx; py = ny;
        }
        g.capsule(px, py, px + (dir === 'e' ? 2.5 + strike : 0), py + 2.5, 1.2, 0.5, 'sting');
    }
    // claws
    for (const sx of [-1, 1]) {
        const open = (sx > 0 ? snap : -snap) * 0.5;
        const cx = (dir === 'e' && !P.sideways ? (sx > 0 ? W * 1.25 : W * 0.95) : sx * (W + P.clawR * 0.9));
        const cy = by - P.h * 0.5 - P.clawR * 0.6 + open - (anim === 'attack' && f === 0 ? 2 : 0);
        if (dir === 'e' && !P.sideways && sx < 0) {
            g.capsule(W * 0.6, by, cx, cy + 1, P.armR, P.armR, 'far');
            g.ellipse(cx + 1, cy, P.clawR * 0.9, P.clawR * 0.75, 'far');
            continue;
        }
        g.capsule(sx * W * 0.6 * (dir === 'e' && !P.sideways ? 0 : 1) + (dir === 'e' && !P.sideways ? W * 0.6 : 0), by, cx, cy + P.clawR * 0.5, P.armR, P.armR, 'body');
        g.ellipse(cx, cy, P.clawR, P.clawR * 0.85, 'claw');
        // pincer gap
        const gx = cx + (dir === 'e' && !P.sideways ? P.clawR * 0.4 : sx * P.clawR * 0.1);
        g.clear(Math.round(gx), Math.round(cy - P.clawR * 0.85));
        g.clear(Math.round(gx), Math.round(cy - P.clawR * 0.85) + 1);
        if (P.clawR >= 4) {
            g.clear(Math.round(gx) + 1, Math.round(cy - P.clawR * 0.85));
            g.clear(Math.round(gx), Math.round(cy - P.clawR * 0.85) + 2);
        }
    }
    // shell
    g.ellipse(dir === 'e' && !P.sideways ? -W * 0.1 : 0, by, dir === 'e' && P.segmented ? W * 0.95 : W, P.h, 'body');
    if (P.segmented && dir !== 's') {
        for (let k = -2; k <= 2; k++) g.line(k * W * 0.3, by - P.h * 0.6, k * W * 0.3, by + P.h * 0.4, 'body', 2);
    }
    if (P.extraMid) P.extraMid(g, c);
    // eyes on stalks (front / side)
    if (dir !== 'n') {
        const es = P.eyeStalk;
        for (const sx of dir === 'e' && !P.sideways ? [1] : [-1, 1]) {
            const ex = dir === 'e' && !P.sideways ? W * 0.7 : sx * Math.max(1.5, W * 0.3);
            g.capsule(ex, by - P.h * 0.6, ex, by - P.h - es, 0.6, 0.6, 'claw');
            g.ellipse(ex, by - P.h - es, P.eyeR, P.eyeR, 'eyeball');
            g.dot(Math.round(ex - 0.5 + (dir === 'e' ? 0.5 : 0)), Math.round(by - P.h - es - 0.5), 'eye', 1);
        }
    }
    if (P.extra) P.extra(g, c);
}

// --- archetype: bird (chicken, penguin) ------------------------------------------------------

function bird(g, P, pose) {
    const { dir, anim, f, n } = pose;
    const t = gaitPhase(f, n);
    const moving = anim === 'move';
    const peck = (anim === 'idle' && f === 1 && P.pecks) || (anim === 'attack' && f === 1);
    const s = moving ? Math.sin(t) * P.stride : 0;
    const waddle = moving && P.waddle ? Math.round(Math.sin(t)) : 0;
    const by = -P.leg - P.ry + (moving ? -Math.round(Math.abs(Math.sin(t))) : 0);
    const c = { dir, anim, f, n, by };
    if (dir === 'e') {
        g.capsule(-0.5, by + P.ry * 0.5, -0.5 - s, -0.5, 0.6, 0.6, 'leg');
        if (P.tail) g.poly([[-P.rx * 0.6, by - 1], [-P.rx - P.tail, by - P.ry - P.tail * 0.6], [-P.rx - P.tail * 0.4, by + 1]], P.mats.tail ? 'tail' : 'body');
        g.ellipse(0, by, P.rx, P.ry, 'body');
        if (P.mats.belly) g.ellipse(P.rx * 0.35, by + P.ry * 0.2, P.rx * 0.55, P.ry * 0.75, 'belly');
        g.capsule(0.5, by + P.ry * 0.5, 0.5 + s, -0.5, 0.6, 0.6, 'leg');
        if (P.mats.foot) { g.rect(-1 - s, -1, 2, 1, 'foot'); g.rect(s, -1, 3, 1, 'foot'); }
        // wing
        const flap = anim === 'attack' && f !== 1 ? -2 : 0;
        g.ellipse(-P.rx * 0.15, by - 0.5 + flap * 0.5, P.rx * 0.55, P.ry * 0.55, 'wing');
        const hx = P.rx * 0.55 + (peck ? 2 : 0) + (P.headDX ?? 0);
        const hy = by - P.ry - P.headR * 0.4 + (peck ? 3 : 0) + (P.headDY ?? 0);
        if (P.headR) g.ellipse(hx, hy, P.headR, P.headR, P.mats.head ? 'head' : 'body');
        if (P.comb) g.poly([[hx - 1.5, hy - P.headR + 0.5], [hx - 0.5, hy - P.headR - 2], [hx + 0.5, hy - P.headR - 0.5], [hx + 1.5, hy - P.headR - 1.5], [hx + 1.5, hy - P.headR + 0.5]], 'comb', false);
        g.poly([[hx + P.headR - 0.5, hy - 1], [hx + P.headR + P.beak, hy + 0.3], [hx + P.headR - 0.5, hy + 1.2]], 'beak', false);
        if (P.comb) g.dot(Math.round(hx + P.headR - 1), Math.round(hy + 1.5), 'comb', 1);
        g.dot(Math.round(hx + 0.5), Math.round(hy - 0.8), 'eye', 1);
        if (P.extra) P.extra(g, c);
        return;
    }
    const front = dir === 's';
    const l1 = moving ? Math.max(0, Math.sin(t)) : 0, l2 = moving ? Math.max(0, -Math.sin(t)) : 0;
    g.capsule(-1.2, by + P.ry * 0.5, -1.2, -0.5 - l1, 0.6, 0.6, 'leg');
    g.capsule(1.2, by + P.ry * 0.5, 1.2, -0.5 - l2, 0.6, 0.6, 'leg');
    if (P.mats.foot) { g.rect(-2.5, -1 - l1, 2, 1, 'foot'); g.rect(1, -1 - l2, 2, 1, 'foot'); }
    if (!front && P.tail) g.ellipse(0, by - P.ry * 0.6, P.rx * 0.6, P.tail * 0.8, P.mats.tail ? 'tail' : 'body');
    const wx = P.rxFront ?? P.rx * 0.8;
    const flap = anim === 'attack' && f !== 1 ? 2 : 0;
    g.ellipse(-wx + 0.5 - flap * 0.5, by + waddle * 0.5 - flap, P.ry * 0.38, P.ry * 0.7, 'wing');
    g.ellipse(wx - 0.5 + flap * 0.5, by - waddle * 0.5 - flap, P.ry * 0.38, P.ry * 0.7, 'wing');
    g.ellipse(0, by, wx, P.ry, 'body');
    if (front && P.mats.belly) g.ellipse(0, by + P.ry * 0.2, wx * 0.62, P.ry * 0.75, 'belly');
    const hy = by - P.ry - P.headR * 0.4 + (peck ? 2 : 0) + (P.headDY ?? 0);
    if (P.headR) g.ellipse(0, hy, P.headR, P.headR, P.mats.head ? 'head' : 'body');
    if (P.comb) g.poly([[-1.5, hy - P.headR + 0.5], [-0.5, hy - P.headR - 2], [0.5, hy - P.headR - 0.5], [1.5, hy - P.headR - 2], [1.8, hy - P.headR + 0.5]], 'comb', false);
    if (front) {
        g.poly([[-1.2, hy + 0.2], [1.2, hy + 0.2], [0, hy + 1 + P.beak * 0.5]], 'beak', false);
        g.dot(-2, Math.round(hy - 0.8), 'eye', 1);
        g.dot(1, Math.round(hy - 0.8), 'eye', 1);
    }
    if (P.extra) P.extra(g, c);
}

// --- archetype: blob (slime, wisp) ---------------------------------------------------------------

function blob(g, P, pose) {
    const { dir, anim, f } = pose;
    const squash = anim === 'move' ? [1.25, 0.8][f % 2] : anim === 'attack' ? [0.75, 1.3, 1][f] : (f % 2 ? 1.08 : 1);
    const rx = P.r * Math.sqrt(squash);
    const ry = (P.r * P.ry) / Math.sqrt(squash);
    const hover = P.hover ? P.hover + (f % 2) : 0;
    const by = -ry - hover;
    const c = { dir, anim, f, by, rx, ry, hover };
    if (P.aura) g.ellipse(0, by, rx + P.aura, ry + P.aura, 'aura');
    g.ellipse(0, by, rx, ry, 'body');
    if (P.mats.core) g.ellipse(-rx * 0.15, by - ry * 0.1, rx * 0.5, ry * 0.5, 'core');
    if (P.mats.shine) { g.dot(Math.round(-rx * 0.5), Math.round(by - ry * 0.55), 'shine', 1); g.dot(Math.round(-rx * 0.5) + 1, Math.round(by - ry * 0.55), 'shine', 1); }
    if (dir !== 'n' && P.eyes) {
        const ex = dir === 'e' ? [Math.round(rx * 0.15), Math.round(rx * 0.55)] : [Math.round(-rx * 0.35) - 1, Math.round(rx * 0.35)];
        for (const x of ex) { g.dot(x, Math.round(by - ry * 0.05), 'eye', 1); g.dot(x, Math.round(by - ry * 0.05) + 1, 'eye', 1); }
    }
    if (P.extra) P.extra(g, c);
}

// --- species --------------------------------------------------------------------------------------

/**
 * SPECIES[raceId] = { cls, tiles, arch, P, mats, shadow?, water?, fly? }
 *   tiles  - nominal size in tiles (largest visible extent), checked against SIZE_CLASSES
 *   water  - drawn as a sea creature (no ground shadow, foam at the waterline)
 *   fly    - hovers (shadow detached below)
 */
export const SPECIES = {
    // ---- small ----
    chicken: {
        cls: 'small', tiles: 0.4, arch: bird,
        mats: { body: ramp('#f4ede0', 0.4, 0.28), wing: ramp('#e3d6c2', 0.3, 0.3), leg: '#e09f3e', foot: '#e09f3e', beak: '#f2b134', comb: '#d62828', eye: '#1a120c', tail: ramp('#ece2d0') },
        P: { rx: 4.5, ry: 3.5, leg: 2.5, stride: 1.2, headR: 2.3, beak: 2, comb: true, tail: 2.5, pecks: true },
    },
    rabbit: {
        cls: 'small', tiles: 0.45, arch: quadruped,
        mats: { body: ramp('#e9e1d6', 0.35, 0.3), far: farRamp('#d8cfc2'), tail: '#fbf8f2', nose: '#e5989b', eye: '#1a120c', earIn: '#f4b6c2', mouth: '#4a2f1d' },
        P: { len: 4.5, h: 3.2, leg: 1.5, legR: 1, stride: 1.5, lift: 1, hop: 2, bob: 0,
            head: { r: 2.6, dx: -0.5, dy: -0.5, ear: 'long', earSize: 3, snout: 0.8, snoutR: 1, snoutDY: 0.5 },
            tail: { type: 'puff', r: 1.4 } },
    },
    crab: {
        cls: 'small', tiles: 0.5, arch: arthropod,
        mats: { body: ramp('#e5533d', 0.35, 0.35), far: farRamp('#c8412f'), claw: ramp('#f06449', 0.3, 0.35), eyeball: '#f8f1e3', eye: '#1a120c', sting: '#000000' },
        P: { w: 4.5, h: 2.8, legH: 2, legs: 3, legR: 0.6, legSpread: 0.6, clawR: 2.1, armR: 0.8, eyeStalk: 1.5, eyeR: 1, sideways: true },
    },
    fox: {
        k: 0.7, cls: 'small', tiles: 0.6, arch: quadruped,
        mats: { body: ramp('#e07a1f', 0.35, 0.35), far: farRamp('#b85f16'), leg: ramp('#3b2416', 0.2, 0.3), belly: ramp('#f6ead8', 0.3, 0.2), tip: '#fbf6ee', snout: ramp('#f6ead8', 0.2, 0.2), nose: '#1a120c', eye: '#1a120c', mouth: '#4a2f1d' },
        P: { len: 5.5, h: 2.8, leg: 3, legR: 0.85, stride: 1.8, lift: 1,
            head: { r: 2.6, dx: 0.5, dy: -1, ear: 'pointy', earSize: 3, snout: 2.4, snoutR: 1.05, snoutDY: 0.8 },
            tail: { type: 'bushy', len: 6, r: 2.1, dy: 0 } },
    },
    penguin: {
        cls: 'small', tiles: 0.5, arch: bird,
        mats: { body: ramp('#24324d', 0.3, 0.35), belly: ramp('#f5f1e8', 0.3, 0.15), wing: ramp('#1b263b', 0.25, 0.35), leg: '#ff9f1c', foot: '#ff9f1c', beak: '#ff9f1c', eye: '#f8f1e3', head: ramp('#1f2a44', 0.25, 0.35) },
        P: { rx: 3.6, ry: 5.2, rxFront: 4, leg: 1, stride: 0.6, headR: 3, headDY: 3, headDX: -1, beak: 1.8, waddle: true },
    },
    scorpion: {
        cls: 'small', tiles: 0.55, arch: arthropod,
        mats: { body: ramp('#9c6644', 0.35, 0.4), far: farRamp('#7f5539'), claw: ramp('#a9744f', 0.3, 0.4), eyeball: '#1a120c', eye: '#ffd166', sting: ['#ffd166', '#ffd166', '#b8860b'] },
        P: { w: 4, h: 2.2, legH: 1.5, legs: 4, legR: 0.55, legSpread: 0.4, clawR: 1.8, armR: 0.7, eyeStalk: -1.2, eyeR: 0.6, segmented: true, tail: { seg: 5, r: 5, w: 1.3 } },
    },
    slime: {
        cls: 'small', tiles: 0.45, arch: blob,
        mats: { body: ['#9be7f6', '#48bfe3', '#2a7fa8'], core: ['#caf0f8', '#8fdcf0', '#5ab7d8'], shine: '#ffffff', eye: '#16324a' },
        P: { r: 5.5, ry: 0.78, eyes: true },
    },
    wisp: {
        k: 0.8, cls: 'small', tiles: 0.35, arch: blob, fly: true,
        mats: { aura: { c: ['rgba(114,239,221,0.28)'], glow: true }, body: { c: ['#c8fff4', '#72efdd', '#2ec4b6'], glow: true }, core: { c: ['#fffbe0', '#fff3b0', '#fff3b0'], glow: true }, eye: '#0f3b3a' },
        P: { r: 3, ry: 1.1, hover: 6, aura: 2, eyes: false,
            extra(g, c) {
                const tw = c.f % 2 ? 1 : -1;
                g.dot(tw * 3, Math.round(c.by + c.ry + 1), 'body', 1);
                g.dot(-tw * 2, Math.round(c.by + c.ry + 3), 'aura', 1);
                g.dot(tw * 4, Math.round(c.by - c.ry - 2), 'core', 1);
            } },
    },

    // ---- medium ----
    sheep: {
        k: 1.12, cls: 'medium', tiles: 0.75, arch: quadruped,
        mats: { body: ramp('#f3efe6', 0.4, 0.22), wool: ['#fffdf7', '#ece6da', '#c9c0b1'], far: farRamp('#3d3430'), leg: ramp('#3d3430', 0.25, 0.3), head: ramp('#3d3430', 0.3, 0.3), nose: '#1a120c', eye: '#f4e9d0', mouth: '#1a120c' },
        P: { len: 7.5, h: 5, leg: 3.5, legR: 1, stride: 1.5, lift: 1, grazes: true,
            head: { r: 2.8, dx: 0, dy: 2, mat: 'head', ear: 'floppy', earSize: 2.4, earMat: 'head', snout: 1, snoutR: 1.6, snoutDY: 1 },
            tail: { type: 'puff', r: 1.6 },
            extraMid(g, c) {
                // curly wool tufts over the body silhouette
                const pts = c.dir === 'e'
                    ? [[-5, -3.5], [-1, -4.5], [3, -4], [-6, 0], [5, -1], [0, 0.5], [-3, 3], [3, 3]]
                    : [[-4, -3.5], [0, -4.5], [4, -3.5], [-5, 0.5], [5, 0.5], [0, 0], [-2.5, 3], [2.5, 3]];
                for (const [x, y] of pts) g.ellipse(x, c.by + y, 2.6, 2.3, 'wool');
            } },
    },
    wolf: {
        cls: 'medium', tiles: 0.95, arch: quadruped,
        mats: { body: ramp('#8e979f', 0.35, 0.38), far: farRamp('#6c757d'), belly: ramp('#d5d9dc', 0.3, 0.2), back: ramp('#4b5157', 0.25, 0.3), snout: ramp('#c4c9cd', 0.3, 0.3), nose: '#1a120c', eye: '#ffd166', mouth: '#7a1f1f', tail: ramp('#7d868e') },
        P: { len: 8.5, h: 4.2, leg: 5, legR: 1.2, stride: 2.4, lift: 1.5,
            head: { r: 3.6, dx: 0.5, dy: -1.5, ear: 'pointy', earSize: 3.4, snout: 3.5, snoutR: 1.6, snoutDY: 1.2, neckR: 2.4 },
            tail: { type: 'bushy', len: 7, r: 2.2, dy: -1 },
            extraMid(g, c) { if (c.dir !== 's') g.ellipse(c.dir === 'e' ? -1 : 0, c.by - c.H * 0.55, c.dir === 'e' ? c.L * 0.75 : c.W * 0.6, c.H * 0.35, 'back'); } },
    },
    deer: {
        cls: 'medium', tiles: 1.05, arch: quadruped,
        mats: { body: ramp('#b07d4f', 0.35, 0.35), far: farRamp('#8a5f3b'), belly: ramp('#ead7bd', 0.3, 0.2), leg: ramp('#9a6a42', 0.3, 0.35), hoof: '#2b1d14', snout: ramp('#d9bf9c'), nose: '#1a120c', eye: '#1a120c', antler: ramp('#e8d6b0', 0.3, 0.35), spot: '#f5ead6', mouth: '#4a2f1d', tail: '#f5ead6' },
        P: { len: 7.5, h: 4, leg: 8, legR: 0.95, stride: 2.4, lift: 2, hoof: true, grazes: true,
            head: { r: 2.8, dx: 1, dy: -5, ear: 'pointy', earSize: 2.6, snout: 2.4, snoutR: 1.3, snoutDY: 1.2, neckR: 1.8 },
            tail: { type: 'stub', len: 2, r: 1.1, dy: -1 },
            extra(g, c) {
                const ax = c.hx, ay = c.hy - 2.4;
                for (const sx of c.dir === 'e' ? [0] : [-1, 1]) {
                    const bx = c.dir === 'e' ? ax - 0.5 : ax + sx * 1.6;
                    const d = c.dir === 'e' ? -1 : sx;
                    g.line(bx, ay, bx + d * 2, ay - 4, 'antler', 1);
                    g.line(bx + d * 2, ay - 4, bx + d * 1, ay - 8, 'antler', 0);
                    g.line(bx + d * 2, ay - 4, bx + d * 5, ay - 6, 'antler', 1);
                    g.line(bx + d * 1.5, ay - 6, bx + d * 3, ay - 9, 'antler', 0);
                }
                if (c.dir === 'e') for (const [x, y] of [[-3, -2.5], [0, -3], [3, -2.5], [-1, -1]]) g.dot(x, Math.round(c.by + y), 'spot', 1);
            } },
    },
    boar: {
        cls: 'medium', tiles: 0.85, arch: quadruped,
        mats: { body: ramp('#6b4226', 0.3, 0.38), far: farRamp('#523218'), mane: ramp('#3b2416', 0.25, 0.3), snout: ramp('#b5835a', 0.3, 0.3), nose: '#2b1d14', eye: '#1a120c', tusk: ['#fbf6ec', '#f1e6d0', '#cbbd9f'], mouth: '#2b1d14', tail: ramp('#5a3820') },
        P: { len: 8, h: 4.6, leg: 3, legR: 1.3, stride: 1.8, lift: 1,
            head: { r: 3.4, dx: -1, dy: 2, ear: 'pointy', earSize: 2.2, snout: 3, snoutR: 1.8, snoutDY: 1.5 },
            tail: { type: 'thin', len: 2.5, r: 0.6, dy: -2 },
            extraMid(g, c) {
                if (c.dir === 'e') {
                    for (let k = -5; k <= 5; k += 2) g.capsule(k, c.by - c.H + 0.5, k - 1, c.by - c.H - 1.8 + (k > 2 ? 0.5 : 0), 1, 0.4, 'mane');
                } else if (c.dir === 'n') {
                    g.capsule(0, c.by - c.H, 0, c.by + c.H * 0.4, 1.4, 1, 'mane');
                }
            },
            extra(g, c) {
                if (c.dir === 'e') g.capsule(c.hx + 3.6, c.hy + 2.5, c.hx + 4.6, c.hy - 0.2, 0.7, 0.45, 'tusk');
                else if (c.dir === 's') for (const sx of [-1, 1]) g.capsule(sx * 2.2, c.hy + 3, sx * 3.4, c.hy + 0.8, 0.7, 0.45, 'tusk');
            } },
    },
    turtle: {
        k: 1.18, cls: 'medium', tiles: 0.8, arch: quadruped,
        mats: { body: ramp('#8aa86a', 0.3, 0.35), far: farRamp('#6f8f52'), shell: ramp('#2d6a4f', 0.35, 0.4), plate: ramp('#b7e4c7', 0.2, 0.45), rim: ramp('#c9a66b', 0.25, 0.35), nose: '#1a120c', eye: '#1a120c', mouth: '#1a120c' },
        P: { len: 6, h: 3, leg: 1.5, legR: 1.4, stride: 1, lift: 0.5, bob: 0,
            head: { r: 2.3, dx: 1.5, dy: 3, snout: 0.6, snoutR: 1.2, snoutDY: 0.4 },
            tail: { type: 'stub', len: 2, r: 0.9, dy: 2 },
            extraMid(g, c) {
                const w = c.dir === 'e' ? 8.5 : 7;
                const y = c.by - 1.5;
                g.ellipse(0, c.by + 1.5, w + 0.5, 1.8, 'rim');
                g.ellipse(0, y, w, 5.2, 'shell');
                const plates = c.dir === 'e' ? [[-4, -1.5], [0, -2.5], [4, -1.5], [-2, 1.5], [2.5, 1.5]] : [[-3.5, 0], [0, -2], [3.5, 0], [0, 2]];
                for (const [x, yy] of plates) g.ellipse(x, y + yy, 1.6, 1.2, 'plate');
            } },
    },
    skeleton: {
        cls: 'medium', tiles: 0.85, arch: biped,
        mats: { body: ['#fbf7ee', '#e9e2d0', '#b6ab92'], far: ['#c9c0aa', '#a89f88', '#7e7562'], head: ['#fffaf0', '#ece4d2', '#b9ae96'], eye: '#ff6b35', rib: '#5c5246', blade: ['#e8eef2', '#aab4bc', '#6c757d'], rust: ['#c08552', '#8b5a2b', '#5c3a1c'], hilt: '#5c3a21' },
        P: { hip: 11, legR: 1, legGap: 2, stride: 2.2, torsoH: 9, torsoW: 4.6, headR: 4, armR: 0.9, armLen: 8, eyeR: 2, headDY: 0,
            extraMid(g, c) {
                if (c.dir === 's' || c.dir === 'n') for (let k = 0; k < 3; k++) g.line(-1.5, c.shY + 3 + k * 2, 1.5, c.shY + 3 + k * 2, 'rib', 1);
                else for (let k = 0; k < 3; k++) g.line(-1, c.shY + 3 + k * 2, 1.5, c.shY + 3 + k * 2, 'rib', 1);
            },
            extra(g, c) {
                // rusty sword in the right hand
                if (c.dir === 'n') return;
                const hx = c.handX, hy = c.handY;
                const up = c.anim === 'attack' && c.f === 0;
                const dx = c.dir === 'e' ? (up ? -1 : 1) : 0.4, dy = up ? -1 : -1;
                g.line(hx, hy, hx + dx * 3, hy + dy * 8, 'blade', 0);
                g.line(hx + 1, hy, hx + 1 + dx * 3, hy + dy * 8, 'rust', 1);
                g.line(hx - 1.5, hy, hx + 1.5, hy, 'hilt', 1);
            } },
    },
    zombie: {
        cls: 'medium', tiles: 0.9, arch: biped,
        mats: { body: ramp('#5b7a4a', 0.3, 0.35), far: farRamp('#4a6340'), leg: ramp('#4a4e69', 0.25, 0.35), head: ramp('#8ab17d', 0.3, 0.35), arm: ramp('#8ab17d', 0.3, 0.35), eye: '#e9f542', rag: ramp('#6b5b4b', 0.25, 0.35), wound: '#7a1f1f' },
        P: { hip: 11, legR: 1.2, legGap: 2, stride: 1.4, torsoH: 9, torsoW: 5.4, headR: 4.2, armR: 1.1, armLen: 8, hunch: 1.5, headDX: 2, headDY: 1, armsForward: true,
            extraMid(g, c) {
                // torn shirt hem
                for (let k = -2; k <= 2; k += 2) g.dot(k, Math.round(c.hipY - 1), 'rag', 2);
                g.dot(1, Math.round(c.shY + 4), 'wound', 1);
                g.dot(2, Math.round(c.shY + 4), 'wound', 1);
            } },
    },
    reef_shark: {
        cls: 'medium', tiles: 1.15, arch: null, water: true,
        mats: { body: ramp('#5c6b73', 0.35, 0.38), belly: ramp('#e0fbfc', 0.2, 0.25), fin: ramp('#4a5760', 0.3, 0.38), eye: '#0b0b0b', foam: { c: ['rgba(240,252,255,0.85)'], glow: true }, under: { c: ['rgba(30,60,80,0.45)'], glow: true }, mouth: '#7a1f1f', tooth: '#ffffff' },
    },

    // ---- large ----
    bear: {
        k: 1.45, cls: 'large', tiles: 1.6, arch: quadruped,
        mats: { body: ramp('#6f4e37', 0.3, 0.38), far: farRamp('#563b29'), snout: ramp('#c49a6c', 0.25, 0.3), nose: '#1a120c', eye: '#1a120c', mouth: '#7a1f1f', earIn: '#c49a6c', claw: '#efe6d2' },
        P: { len: 13, h: 8.5, leg: 6, legR: 2.8, stride: 2.4, lift: 1.5, bob: 1,
            head: { r: 5.4, dx: 1, dy: -1, ear: 'round', earSize: 3.6, snout: 3.2, snoutR: 2.4, snoutDY: 1.6, eyeR: 1, neckR: 4.5 },
            tail: { type: 'puff', r: 2 },
            extra(g, c) {
                if (c.dir === 'e') { g.dot(c.L * 0.58 + 2, -1, 'claw', 1); g.dot(c.L * 0.58 + 1, -1, 'claw', 1); }
            } },
    },
    unicorn: {
        k: 1.1, cls: 'large', tiles: 1.7, arch: quadruped,
        mats: { body: ramp('#f6f2ec', 0.4, 0.22), far: farRamp('#d9d2c8'), hoof: '#d4a62a', mane: ['#ffd6e8', '#c8b6ff', '#8e7dd6'], tail: ['#ffd6e8', '#c8b6ff', '#8e7dd6'], horn: ['#fff3b0', '#ffd166', '#c9a227'], snout: ramp('#f0dfe0', 0.3, 0.2), nose: '#7a5c66', eye: '#3a2a4a', mouth: '#7a5c66' },
        P: { len: 11, h: 6, leg: 12, legR: 1.6, stride: 3.2, lift: 2.4, hoof: true,
            head: { r: 3.8, rx: 1.15, dx: 2, dy: -9, ear: 'pointy', earSize: 3, snout: 4, snoutR: 2, snoutDY: 2.5, neckR: 3.2 },
            tail: { type: 'mane', len: 10, r: 2.4, dy: -1 },
            extraMid(g, c) {
                if (c.dir === 'e') {
                    for (let k = 0; k < 5; k++) g.capsule(c.L * 0.45 + k * 1.6, c.by - c.H - 1 - k * 2.2, c.L * 0.2 + k * 1.2, c.by - c.H + 3 - k * 1.6, 2, 1.2, 'mane');
                } else if (c.dir === 'n') {
                    g.capsule(0, c.hy - 4, 0, c.by - c.H + 2, 2.6, 2, 'mane');
                }
            },
            extra(g, c) {
                if (c.dir === 'n') return;
                const hx = c.hx + (c.dir === 'e' ? 1.5 : 0), hy = c.hy - 3.4;
                g.capsule(hx, hy, hx + (c.dir === 'e' ? 3 : 0), hy - 8, 1.3, 0.3, 'horn');
                if (c.dir === 's') g.capsule(-2.5, c.hy - 4, 2.5, c.hy - 4.5, 1.6, 1.2, 'mane');
            } },
    },
    direwolf: {
        k: 1.12, cls: 'large', tiles: 1.5, arch: quadruped,
        mats: { body: ramp('#3a3d55', 0.3, 0.38), far: farRamp('#2b2d42'), belly: ramp('#5a5d78', 0.25, 0.25), back: ramp('#1f2033', 0.25, 0.3), snout: ramp('#6b6e8a', 0.3, 0.3), nose: '#0d0d14', eye: { c: ['#d0a8ff', '#c77dff', '#9b5de5'], glow: true }, mouth: '#9b2226', tail: ramp('#33364c'), fang: '#f8f1e3' },
        P: { len: 12, h: 5.8, leg: 7, legR: 1.7, stride: 3, lift: 2,
            head: { r: 4.8, dx: 0.5, dy: -2, ear: 'pointy', earSize: 4.6, snout: 4.6, snoutR: 2.1, snoutDY: 1.5, neckR: 3.4, eyeR: 2 },
            tail: { type: 'bushy', len: 9, r: 3, dy: -1 },
            extraMid(g, c) {
                if (c.dir === 'e') for (let k = -6; k <= 6; k += 3) g.poly([[k - 1.5, c.by - c.H + 1], [k - 2.5, c.by - c.H - 2.5], [k + 1.5, c.by - c.H + 1]], 'back');
                else if (c.dir === 'n') g.ellipse(0, c.by - c.H * 0.4, c.W * 0.6, c.H * 0.5, 'back');
            },
            extra(g, c) { if (c.dir === 'e') g.dot(Math.round(c.hx + 6), Math.round(c.hy + 3.5), 'fang', 1); } },
    },
    griffin: {
        k: 1.3, cls: 'large', tiles: 1.9, arch: quadruped,
        mats: { body: ramp('#d4a373', 0.3, 0.36), far: farRamp('#b08355'), head: ['#ffffff', '#f2ece0', '#c9bda8'], snout: ramp('#ffd166', 0.3, 0.35), nose: '#8a6514', eye: '#1a120c', mouth: '#1a120c', wing: ['#f7e3c0', '#d9b380', '#a67c4e'], feather: ['#fff3dc', '#ead2a8', '#b8925f'], tail: ramp('#c08f5e'), tip: '#6f4e37', leg: ramp('#e6b94f', 0.3, 0.35) },
        P: { len: 11, h: 6, leg: 7, legR: 1.7, stride: 2.6, lift: 1.8,
            head: { r: 4.2, dx: 1, dy: -5, mat: 'head', snout: 3, snoutR: 1.5, snoutDY: 2, neckR: 3.2, ear: 'pointy', earSize: 2.4, earMat: 'head' },
            tail: { type: 'whip', len: 10, r: 1.2, dy: -1 },
            extraBack(g, c) {
                const up = c.anim === 'move' ? Math.sin(c.t * 2) : c.anim === 'attack' ? [1, -0.6, 0][c.f] : (c.f % 2 ? 0.15 : 0);
                if (c.dir === 'e') wing(g, -2, c.by - c.H * 0.6, 18, up, -1, 'bird', 'wing', 'feather');
                else { wing(g, -3, c.by - c.H * 0.5, 17, up, -1, 'bird', 'wing', 'feather'); wing(g, 3, c.by - c.H * 0.5, 17, up, 1, 'bird', 'wing', 'feather'); }
            },
            extra(g, c) {
                if (c.dir === 'e') wing(g, 1, c.by - c.H * 0.7, 15, c.anim === 'move' ? Math.sin(c.t * 2) : (c.anim === 'attack' ? [1, -0.6, 0][c.f] : 0.1), -1, 'bird', 'feather', 'wing');
            } },
    },
    phoenix: {
        k: 1.1, cls: 'large', tiles: 1.9, arch: null, fly: true,
        mats: { body: ramp('#ff6d00', 0.35, 0.3), head: ramp('#ff9f1c', 0.35, 0.3), wing: ['#ffe066', '#ff9f1c', '#e85d04'], tip: ['#ff6b35', '#d62828', '#9d0208'], beak: '#ffd166', eye: '#1a120c', flame: { c: ['rgba(255,214,102,0.85)', 'rgba(255,159,28,0.7)', 'rgba(232,93,4,0.55)'], glow: true }, tail: ['#ffe066', '#ff9f1c', '#d62828'] },
    },
    demon: {
        cls: 'large', tiles: 1.7, arch: biped,
        mats: { body: ramp('#c1272d', 0.3, 0.4), far: farRamp('#9b1c22'), head: ramp('#d63a3f', 0.3, 0.4), leg: ramp('#4a1015', 0.25, 0.35), eye: { c: ['#fff3b0'], glow: true }, horn: ['#fff3b0', '#ffd166', '#a8790c'], wing: ['#6b1d24', '#4a0e14', '#2b060b'], bone: ['#8a2a30', '#6b1d24', '#3b0a0f'], fork: ['#ffe08a', '#ffd166', '#a8790c'], tail: ramp('#a51e24', 0.25, 0.35) },
        P: { hip: 21, legR: 2.4, legGap: 4, stride: 3, torsoH: 17, torsoW: 10, headR: 6, armR: 2.2, armLen: 15, eyeR: 1,
            extraBack(g, c) {
                const up = c.anim === 'idle' ? (c.f % 2 ? 0.3 : 0) : c.anim === 'move' ? Math.sin(c.t) * 0.4 : (c.anim === 'attack' ? [1, -0.3, 0][c.f] : 0);
                if (c.dir === 'e') wing(g, -2, c.shY + 2, 20, up, -1, 'bat', 'wing', 'bone');
                else { wing(g, -3, c.shY + 3, 22, up, -1, 'bat', 'wing', 'bone'); wing(g, 3, c.shY + 3, 22, up, 1, 'bat', 'wing', 'bone'); }
                const tx = c.dir === 'e' ? -6 : 3;
                g.capsule(0, c.hipY - 2, tx - (c.dir === 'e' ? 5 : -4), c.hipY + 6, 1.4, 0.8, 'tail');
                g.poly([[tx - (c.dir === 'e' ? 5 : -4) - 2, c.hipY + 6], [tx - (c.dir === 'e' ? 5 : -4), c.hipY + 9], [tx - (c.dir === 'e' ? 5 : -4) + 2, c.hipY + 6]], 'tail');
            },
            extra(g, c) {
                const hy = c.hy, hx = c.hx;
                for (const sx of c.dir === 'e' ? [-1] : [-1, 1]) {
                    const bx = c.dir === 'e' ? hx - 1 : hx + sx * 4;
                    const d = c.dir === 'e' ? -1 : sx;
                    g.capsule(bx, hy - 4, bx + d * 3, hy - 9, 1.6, 0.4, 'horn');
                }
                if (c.dir !== 'n') {
                    // trident
                    const x = c.handX, y = c.handY;
                    g.line(x, y + 8, x, y - 14, 'fork', 1);
                    g.line(x - 3, y - 14, x + 3, y - 14, 'fork', 1);
                    for (const k of [-3, 0, 3]) g.line(x + k, y - 14, x + k, y - 18, 'fork', 0);
                }
            } },
    },
    yeti: {
        k: 1.04, cls: 'large', tiles: 1.75, arch: biped,
        mats: { body: ['#ffffff', '#e4ebef', '#a9b8c2'], far: ['#c9d4da', '#aebcc5', '#7f8f9a'], head: ['#ffffff', '#e9eff2', '#b2c0c9'], face: ramp('#6fb1d0', 0.3, 0.35), eye: '#0d2233', mouth: '#0d2233', claw: '#2b3a44' },
        P: { hip: 17, legR: 4, legGap: 5, stride: 3, torsoH: 18, torsoW: 17, headR: 7, armR: 3.6, armLen: 18, hunch: 2, headDY: 4, eyeR: 1,
            extra(g, c) {
                if (c.dir === 'n') return;
                if (c.dir === 'e') { g.ellipse(c.hx + 3, c.hy + 1, 3.5, 4, 'face'); g.dot(Math.round(c.hx + 4), Math.round(c.hy - 1), 'eye', 1); }
                else {
                    g.ellipse(0, c.hy + 1.5, 4.6, 4, 'face');
                    g.dot(-3, Math.round(c.hy), 'eye', 1); g.dot(2, Math.round(c.hy), 'eye', 1);
                    g.line(-1.5, c.hy + 3.5, 1.5, c.hy + 3.5, 'mouth', 1);
                }
            } },
    },
    ent: {
        cls: 'large', tiles: 2.2, arch: biped,
        mats: { body: ramp('#7a5236', 0.3, 0.42), far: farRamp('#5c4033'), leg: ramp('#6a452c', 0.28, 0.42), arm: ramp('#7a5236', 0.3, 0.4), head: ramp('#7a5236', 0.3, 0.42), leaf: ['#95d5b2', '#52b788', '#2d6a4f'], leaf2: ['#b7e4c7', '#74c69d', '#40916c'], eye: { c: ['#fff3b0'], glow: true }, bark: '#3b2416', moss: ['#a7c957', '#6a994e', '#386641'] },
        P: { hip: 18, legR: 4, legGap: 5, stride: 2, torsoH: 26, torsoW: 13, headR: 5, armR: 2.6, armLen: 20, eyeR: 1, headDY: 7,
            extraMid(g, c) {
                for (let k = 0; k < 5; k++) g.line(-3 + k * 1.5, c.hipY - 2, -2 + k * 1.3, c.shY + 6, 'bark', 0);
                g.ellipse(-3, c.hipY - 8, 2.2, 1.4, 'moss');
            },
            extra(g, c) {
                // leafy crown and leaf tufts on branch hands
                const sway = c.anim === 'idle' ? (c.f % 2 ? 1 : 0) : Math.round(Math.sin(c.t || 0));
                const cy = c.shY - 5;
                const blobs = [[-9, 2, 8, 6], [9, 2, 8, 6], [0, -4, 10, 8], [-5, -9, 7, 5], [6, -9, 7, 5], [0, 4, 9, 5]];
                for (const [x, y, rx, ry] of blobs) g.ellipse(x + sway, cy + y, rx, ry, y < 0 ? 'leaf2' : 'leaf');
                if (c.handX != null) g.ellipse(c.handX, c.handY + 1, 3.5, 3, 'leaf');
                if (c.handXL != null) g.ellipse(c.handXL, c.handYL + 1, 3.5, 3, 'leaf');
                if (c.dir === 's') { g.dot(-3, Math.round(c.shY + 3), 'eye', 1); g.dot(2, Math.round(c.shY + 3), 'eye', 1); g.line(-2, c.shY + 7, 1, c.shY + 7, 'bark', 0); }
                else if (c.dir === 'e') g.dot(4, Math.round(c.shY + 3), 'eye', 1);
            } },
    },

    // ---- giant ----
    golem: {
        k: 1.08, cls: 'giant', tiles: 3, arch: biped,
        mats: { body: ['#a3aeb8', '#7d8893', '#525b64'], far: ['#6f7882', '#59616a', '#3c434a'], leg: ['#97a2ac', '#6f7a85', '#4a525a'], arm: ['#a3aeb8', '#7d8893', '#525b64'], head: ['#b5bfc8', '#8d99ae', '#5c6679'], moss: ['#95d5b2', '#52b788', '#2d6a4f'], rune: { c: ['#caf9f2', '#72efdd', '#2ec4b6'], glow: true }, eye: { c: ['#caf9f2'], glow: true }, crack: '#2f353b' },
        P: { hip: 34, legR: 8, legGap: 11, stride: 4, torsoH: 38, torsoW: 30, headR: 10, armR: 7.5, armLen: 38, headDY: 9, eyeR: 2,
            extraMid(g, c) {
                const y = c.shY + 12;
                if (c.dir !== 'n') {
                    g.ellipse(0, y, 5, 5, 'rune');
                    g.line(-9, y - 8, -3, y - 4, 'rune', 1); g.line(9, y - 8, 3, y - 4, 'rune', 1);
                    g.line(-6, y + 10, 6, y + 10, 'rune', 2);
                } else {
                    g.line(0, y - 10, 0, y + 14, 'crack', 0);
                }
                g.ellipse(-10, c.shY + 3, 7, 4, 'moss');
                g.ellipse(12, c.hipY - 6, 4, 2.5, 'moss');
                g.line(6, c.shY + 18, 12, c.shY + 26, 'crack', 0);
            },
            extra(g, c) {
                if (c.dir === 'n') return;
                g.ellipse(c.dir === 'e' ? c.hx - 2 : -6, c.hy - 8, 6, 3, 'moss');
            } },
    },
    dragon: {
        k: 1.12, cls: 'giant', tiles: 4, arch: quadruped,
        mats: { body: ramp('#c1272d', 0.32, 0.42), far: farRamp('#8f1d22'), belly: ['#ffe8a3', '#f4c26b', '#c98d3a'], snout: ramp('#c1272d', 0.32, 0.42), wing: ['#e85d4a', '#a4161a', '#660708'], bone: ['#5a0b10', '#4a0408', '#2b0205'], horn: ['#fff3b0', '#ffd166', '#a8790c'], spike: ['#ffe08a', '#e0a83a', '#8a5a14'], nose: '#2b0205', eye: { c: ['#fff3b0'], glow: true }, mouth: '#ffb703', fire: { c: ['rgba(255,240,170,0.95)', 'rgba(255,159,28,0.85)', 'rgba(230,57,70,0.7)'], glow: true }, tail: ramp('#b0232a', 0.3, 0.42) },
        P: { len: 22, h: 13, leg: 9, legR: 4.5, stride: 4, lift: 2.5, bob: 1,
            head: { r: 7, rx: 1.15, dx: 6, dy: -16, snout: 8, snoutR: 3.8, snoutDY: 2, neckR: 5.5, eyeR: 2 },
            tail: { type: 'whip', len: 30, r: 5, dy: 0 },
            extraBack(g, c) { dragonWings(g, c, 52, 'wing', 'bone', 'back'); },
            extraMid(g, c) { dragonSpikes(g, c); },
            extra(g, c) { dragonHead(g, c, 'horn'); dragonWings(g, c, 46, 'wing', 'bone', 'front'); } },
    },
    frostwyrm: {
        k: 1.1, cls: 'giant', tiles: 3.5, arch: quadruped,
        mats: { body: ramp('#48bfe3', 0.35, 0.42), far: farRamp('#2f8fb3'), belly: ['#f4fdff', '#caf0f8', '#90d4e8'], snout: ramp('#48bfe3', 0.35, 0.42), wing: ['#e3f7fd', '#a8e0f0', '#5fb3d0'], bone: ['#2a6f8f', '#1d5670', '#0f3447'], horn: ['#ffffff', '#e0f4fb', '#9cc9da'], spike: ['#ffffff', '#caf0f8', '#7fbcd2'], nose: '#0f3447', eye: { c: ['#ffffff'], glow: true }, mouth: '#caf0f8', fire: { c: ['rgba(255,255,255,0.95)', 'rgba(202,240,248,0.85)', 'rgba(144,224,239,0.7)'], glow: true }, tail: ramp('#3fb0d6', 0.3, 0.42) },
        P: { len: 20, h: 9, leg: 10, legR: 3, stride: 3.6, lift: 2, bob: 1,
            head: { r: 6, rx: 1.2, dx: 7, dy: -18, snout: 8, snoutR: 3, snoutDY: 1.5, neckR: 4.2, eyeR: 2 },
            tail: { type: 'whip', len: 32, r: 4, dy: 0 },
            extraBack(g, c) { dragonWings(g, c, 46, 'wing', 'bone', 'back'); },
            extraMid(g, c) { dragonSpikes(g, c); },
            extra(g, c) { dragonHead(g, c, 'horn'); dragonWings(g, c, 40, 'wing', 'bone', 'front'); } },
    },
    crabzilla: {
        cls: 'giant', tiles: 4.5, arch: arthropod,
        mats: { body: ['#ef6461', '#c1121f', '#6a040f'], far: ['#a4161a', '#800f1b', '#4a0408'], claw: ['#ff8a80', '#e5383b', '#8a0e16'], eyeball: '#fff8e1', eye: '#1a0204', sting: '#000000', magma: { c: ['#fff3b0', '#ffd166', '#ff6d00'], glow: true }, spike: ['#ffd8a8', '#f4a261', '#b5651d'] },
        P: { w: 26, h: 15, legH: 9, legs: 4, legR: 2.6, legSpread: 5, clawR: 13, armR: 4.5, eyeStalk: 7, eyeR: 3.2, sideways: true,
            extraMid(g, c) {
                const pulse = c.f % 2;
                for (const [x, y, r] of [[-12, -5, 3], [10, -7, 2.5], [-3, -10, 2], [4, 2, 2.5], [-14, 4, 1.8], [15, 3, 2]]) g.ellipse(x, c.by + y, r + pulse * 0.5, r * 0.7, 'magma');
                for (let k = -3; k <= 3; k++) g.poly([[k * 6 - 2.5, c.by - c.h * 0.85 + Math.abs(k)], [k * 6, c.by - c.h - 5 + Math.abs(k) * 1.2], [k * 6 + 2.5, c.by - c.h * 0.85 + Math.abs(k)]], 'spike');
            } },
    },
    kraken: {
        k: 1.15, cls: 'giant', tiles: 4, arch: null, water: true,
        mats: { body: ramp('#7b2cbf', 0.35, 0.42), far: farRamp('#5a189a'), sucker: ['#f3d9fa', '#e0aaff', '#b57edc'], eye: { c: ['#fff3b0', '#ffd166', '#ffd166'], glow: true }, pupil: '#1a0a2a', foam: { c: ['rgba(240,252,255,0.85)'], glow: true }, under: { c: ['rgba(40,20,70,0.45)'], glow: true } },
    },
    sea_serpent: {
        k: 1.1, cls: 'giant', tiles: 3.8, arch: null, water: true,
        mats: { body: ramp('#0077b6', 0.35, 0.42), belly: ['#d8f3dc', '#95d5b2', '#52b788'], fin: ['#b7f5c8', '#80ed99', '#38a169'], eye: { c: ['#fff3b0'], glow: true }, mouth: '#2b0a12', foam: { c: ['rgba(240,252,255,0.85)'], glow: true }, under: { c: ['rgba(10,40,70,0.42)'], glow: true } },
    },
    hydra: {
        k: 1.45, cls: 'giant', tiles: 3.4, arch: quadruped,
        mats: { body: ramp('#2d6a4f', 0.32, 0.42), far: farRamp('#1b5139'), belly: ['#d8f3dc', '#95d5b2', '#52b788'], snout: ramp('#2d6a4f', 0.32, 0.42), fin: ['#c7f9cc', '#80ed99', '#38a169'], nose: '#0b2318', eye: { c: ['#ffe066'], glow: true }, mouth: '#7a1f1f', tail: ramp('#2a5f47', 0.3, 0.42) },
        P: { len: 18, h: 12, leg: 8, legR: 4, stride: 2.4, lift: 1.5, bob: 1,
            head: { r: 0, dx: 0, dy: 0 },
            tail: { type: 'whip', len: 18, r: 4.5, dy: 2 },
            extra(g, c) { hydraNecks(g, c); } },
    },
};

// --- giant-specific helpers ---------------------------------------------------------------------

function wingPhase(c) {
    if (c.anim === 'idle') return [0.15, 0.55, 0.15, -0.35][c.f % 4];
    if (c.anim === 'move') return Math.sin(c.t);
    if (c.anim === 'attack') return [0.9, -0.5, 0.2][c.f];
    return 0;
}

/** Dragon wings: side view draws the far wing behind ('back') and the near wing in front ('front'). */
function dragonWings(g, c, span, mem, bone, layer) {
    const up = wingPhase(c);
    const ry = c.by - c.H * 0.55;
    if (c.dir === 'e') {
        if (layer === 'back') wing(g, 2, ry - 2, span * 0.85, Math.min(1, up + 0.2), -1, 'bat', 'far', bone);
        else wing(g, -1, ry, span * 0.75, up, -1, 'bat', mem, bone);
    } else if (layer === 'back') {
        wing(g, -4, ry, span * 0.8, up, -1, 'bat', mem, bone);
        wing(g, 4, ry, span * 0.8, up, 1, 'bat', mem, bone);
    }
}

function dragonSpikes(g, c) {
    if (c.dir === 'e') {
        for (let k = -3; k <= 3; k++) {
            const x = k * c.L * 0.24;
            const y = c.by - c.H * Math.sqrt(Math.max(0, 1 - (x / c.L) ** 2)) + 1;
            g.poly([[x - 2.5, y + 1], [x - 1, y - 4], [x + 2, y + 1]], 'spike');
        }
    } else if (c.dir === 'n') {
        for (let k = 0; k < 4; k++) g.poly([[-2, c.by - c.H + k * 5 + 1], [0, c.by - c.H + k * 5 - 3], [2, c.by - c.H + k * 5 + 1]], 'spike');
    }
}

function dragonHead(g, c, horn) {
    const hx = c.hx, hy = c.hy;
    if (c.dir === 'e') {
        g.capsule(hx - 3, hy - 4, hx - 10, hy - 10, 1.8, 0.5, horn);
        g.capsule(hx - 1, hy - 5, hx - 5, hy - 12, 1.6, 0.4, horn);
        if (c.anim === 'attack' && c.f >= 1) {
            const x0 = hx + 14;
            const len = c.f === 1 ? 22 : 12;
            g.capsule(x0, hy + 2, x0 + len, hy + 6, 2, 5, 'fire');
        }
    } else if (c.dir === 's') {
        for (const sx of [-1, 1]) g.capsule(sx * 4, hy - 5, sx * 9, hy - 12, 1.8, 0.4, horn);
        if (c.anim === 'attack' && c.f >= 1) g.ellipse(0, hy + 9, c.f === 1 ? 6 : 4, c.f === 1 ? 6 : 3, 'fire');
    } else {
        for (const sx of [-1, 1]) g.capsule(sx * 4, hy - 3, sx * 8, hy - 10, 1.8, 0.4, horn);
    }
}

function hydraNecks(g, c) {
    const heads = 5;
    for (let k = 0; k < heads; k++) {
        const a = (k / (heads - 1)) * 2 - 1; // -1 .. 1
        const sway = Math.sin((c.t || 0) + k * 1.3 + (c.anim === 'idle' ? c.f * 0.8 : 0)) * 2;
        const strike = c.anim === 'attack' && k % 2 === c.f % 2 ? 4 : 0;
        let x0, y0, x1, y1;
        if (c.dir === 'e') {
            x0 = c.L * 0.5; y0 = c.by - c.H * 0.4;
            x1 = c.L * 0.5 + 8 + a * 7 + strike + sway; y1 = c.by - c.H - 12 - (1 - Math.abs(a)) * 8 + a * 3;
        } else {
            x0 = a * 6; y0 = c.by - c.H * 0.4;
            x1 = a * 19 + sway; y1 = c.by - c.H - 12 - (1 - Math.abs(a)) * 8 + strike;
        }
        const mx = (x0 + x1) / 2 + (c.dir === 'e' ? -3 : a * 3), my = (y0 + y1) / 2 - 2;
        g.capsule(x0, y0, mx, my, 3.2, 2.6, 'body');
        g.capsule(mx, my, x1, y1, 2.6, 2.2, 'body');
        if (c.dir !== 'n') g.capsule(x0 + 1, y0 + 1, mx + 1, my + 1, 1.2, 1, 'belly');
        g.ellipse(x1, y1, 3.6, 3, 'body');
        if (c.dir === 'n') continue;
        const fwd = c.dir === 'e' ? 1 : 0;
        g.capsule(x1 + fwd * 2, y1 + 1, x1 + fwd * 6, y1 + 1.5 + (fwd ? 0 : 2), 1.8, 1.3, 'snout');
        g.dot(Math.round(x1 + (fwd ? 0.5 : -1.5)), Math.round(y1 - 1), 'eye', 1);
        if (!fwd) g.dot(Math.round(x1 + 1), Math.round(y1 - 1), 'eye', 1);
        g.poly([[x1 - 2, y1 - 2], [x1 - 3, y1 - 6], [x1, y1 - 2.5]], 'fin');
        if (c.anim === 'attack' && strike) g.dot(Math.round(x1 + fwd * 6), Math.round(y1 + 2.5), 'mouth', 1);
    }
}

// --- custom species (no archetype) ------------------------------------------------------------------

function drawShark(g, pose) {
    const { dir, anim, f, n } = pose;
    const t = gaitPhase(f, n);
    const sway = anim === 'move' ? Math.sin(t) * 1.5 : (f % 2 ? 0.5 : 0);
    const bite = anim === 'attack';
    const lunge = bite ? [0, 3, 1][f] : 0;
    // body just under the surface (translucent shape), dorsal fin above water
    if (dir === 'e') {
        g.ellipse(lunge - 1, -2, 15, 3.5, 'under');
        g.poly([[-15 + lunge, -2], [-21 + lunge, -6 + sway], [-20 + lunge, 1 + sway]], 'under');
        const fx = -1 + lunge;
        g.poly([[fx - 4, 0], [fx + 1, -10], [fx + 3.5, -9], [fx + 4, 0]], 'fin');
        g.poly([[-13 + lunge, 0], [-11 + lunge, -5 + sway], [-9.5 + lunge, 0]], 'fin');
        if (bite && f >= 1) {
            g.ellipse(13 + lunge, -3, 4.5, 3.5, 'body');
            g.ellipse(14 + lunge, -1.5, 3.5, 1.5, 'belly');
            g.line(11 + lunge, -2, 17 + lunge, -2, 'mouth', 1);
            g.dot(14 + lunge, -3, 'tooth', 1); g.dot(16 + lunge, -3, 'tooth', 1);
            g.dot(13 + lunge, -5, 'eye', 1);
        }
        for (const [x, w] of [[fx - 6, 3], [fx + 5, 3]]) g.rect(x, 0, w, 1, 'foam');
        g.rect(-24 + lunge, 0, 4, 1, 'foam');
    } else {
        // toward / away: narrow body, fin edge-on
        g.ellipse(sway * 0.5, -2, 4, 10, 'under');
        g.poly([[-1.5 + sway * 0.3, 0], [0 + sway * 0.3, -10], [1.5 + sway * 0.3, 0]], 'fin');
        if (dir === 's' && bite && f >= 1) {
            g.ellipse(0, -4, 4, 3.5, 'body');
            g.line(-2, -2, 2, -2, 'mouth', 1);
            g.dot(-2, -5, 'eye', 1); g.dot(1, -5, 'eye', 1);
        }
        g.rect(-4, 0, 3, 1, 'foam'); g.rect(2, 0, 3, 1, 'foam');
    }
}

function drawKraken(g, pose) {
    const { dir, anim, f, n } = pose;
    const t = gaitPhase(f, n);
    const rise = anim === 'attack' ? [2, -4, 0][f] : 0;
    const side = dir === 'e';
    g.ellipse(0, -2, 40, 9, 'under');
    // tentacles curling out of the water
    const arms = [[-34, 1], [-22, -1], [-10, 1], [12, 1], [24, -1], [36, 1]];
    arms.forEach(([x, s], k) => {
        const ph = t + k * 1.1 + (anim === 'idle' ? f * 0.9 : 0);
        const h = 18 + (k % 3) * 6 + Math.sin(ph) * 3 + (anim === 'attack' && k % 2 === f % 2 ? 8 : 0);
        const curl = s * (5 + Math.cos(ph) * 3);
        const bx = side ? x * 0.9 : x;
        g.capsule(bx, 1, bx + curl * 0.4, -h * 0.55, 3.6, 2.8, k % 2 ? 'body' : 'far');
        g.capsule(bx + curl * 0.4, -h * 0.55, bx + curl, -h, 2.8, 1.6, k % 2 ? 'body' : 'far');
        g.capsule(bx + curl, -h, bx + curl * 1.5, -h + 4, 1.6, 0.8, k % 2 ? 'body' : 'far');
        for (let j = 1; j <= 3; j++) g.dot(Math.round(bx + curl * 0.4 * (j / 3) + 1), Math.round(-h * 0.55 * (j / 3)), 'sucker', 1);
    });
    // mantle (head dome)
    const hx = side ? 4 : 0;
    g.ellipse(hx, -14 + rise, 15, 15, 'body');
    g.ellipse(hx - 4, -20 + rise, 5, 6, 'body');
    if (dir !== 'n') {
        for (const sx of side ? [1] : [-1, 1]) {
            const ex = side ? hx + 8 : sx * 6;
            g.ellipse(ex, -10 + rise, 3.6, 3, 'eye');
            g.rect(ex - (side ? 0 : 0.5), -11.5 + rise, 1, 3, 'pupil');
        }
    }
    for (const [x, w] of [[-38, 6], [-18, 8], [6, 8], [26, 7], [40, 4]]) g.rect(x, 0, w, 1, 'foam');
}

function drawSerpent(g, pose) {
    const { dir, anim, f, n } = pose;
    const t = (f / n) * Math.PI * 2 + (anim === 'idle' ? f * 0.7 : 0);
    const side = dir === 'e';
    const W = side ? 1 : 0.55;
    g.ellipse(0, -1, 40 * W + 6, 6, 'under');
    // three coil arches above the waterline, tail tip, then raised neck + head
    const coils = [[-30, 8], [-14, 11], [2, 10]];
    coils.forEach(([x, h], k) => {
        const hh = h + Math.sin(t + k) * 1.5;
        const cx = x * W;
        const pts = 9;
        let px = cx - 6 * W - 2, py = 0;
        for (let j = 1; j <= pts; j++) {
            const a = (j / pts) * Math.PI;
            const nx = cx - (6 * W + 2) * Math.cos(a);
            const ny = -Math.sin(a) * hh;
            g.capsule(px, py, nx, ny, 3.6, 3.6, 'body');
            px = nx; py = ny;
        }
        for (let j = 0; j < 3; j++) g.poly([[cx - 2 + (j - 1) * 3, -hh - 2.5 + Math.abs(j - 1)], [cx - 1 + (j - 1) * 3, -hh - 7 + Math.abs(j - 1) * 2], [cx + 1 + (j - 1) * 3, -hh - 2.5 + Math.abs(j - 1)]], 'fin');
    });
    g.capsule(-40 * W, 0, -46 * W, -6 + Math.sin(t) * 2, 2.6, 0.8, 'body');
    const strike = anim === 'attack' ? [-2, 5, 2][f] : 0;
    const nx0 = 16 * W, hx = (side ? 26 : 16 * W) + strike, hy = -22 + Math.sin(t) * 1.5 + (anim === 'attack' && f === 1 ? 4 : 0);
    g.capsule(nx0, 1, nx0 + 4 * W, -12, 4.2, 3.6, 'body');
    g.capsule(nx0 + 4 * W, -12, hx - 3, hy + 2, 3.6, 3.2, 'body');
    if (dir !== 'n') g.capsule(nx0 + 1.5, -1, nx0 + 5 * W + 1.5, -12, 1.6, 1.4, 'belly');
    g.ellipse(hx, hy, 5.5, 4.5, 'body');
    if (side) {
        g.capsule(hx + 3, hy + 1, hx + 9, hy + 2, 2.8, 2, 'body');
        g.dot(Math.round(hx + 1), Math.round(hy - 2), 'eye', 1);
        g.dot(Math.round(hx + 2), Math.round(hy - 2), 'eye', 1);
        if (anim === 'attack' && f === 1) g.line(hx + 3, hy + 3, hx + 10, hy + 3.5, 'mouth', 1);
    } else if (dir === 's') {
        g.dot(Math.round(hx - 3), Math.round(hy - 1), 'eye', 1);
        g.dot(Math.round(hx + 2), Math.round(hy - 1), 'eye', 1);
    }
    g.poly([[hx - 4, hy - 3], [hx - 7, hy - 10], [hx - 1, hy - 4]], 'fin');
    for (const [x, w] of [[-34, 5], [-18, 6], [-2, 5], [12, 6]]) g.rect(x * W, 0, w, 1, 'foam');
}

function drawPhoenix(g, pose) {
    const { dir, anim, f, n } = pose;
    const flap = anim === 'idle' ? [0.6, -0.2][f % 2] : anim === 'move' ? Math.sin((f / n) * Math.PI * 2) : anim === 'attack' ? [1, -0.8, 0][f] : 0;
    const hover = 12 + (anim === 'idle' ? f % 2 : 0);
    const by = -hover - 8;
    const side = dir === 'e';
    // flame tail streamers
    for (let k = 0; k < 3; k++) {
        const tx = side ? -10 - k * 3 : (k - 1) * 5;
        const ty = side ? by + 4 + k * 3 : by + 12 + k * 2;
        g.capsule(side ? -3 : (k - 1) * 2, by + 3, tx, ty + 6, 2.2, 0.8, k === 1 ? 'tail' : 'flame');
    }
    if (side) {
        wing(g, 0, by - 2, 22, Math.min(1, flap + 0.3), -1, 'bird', 'tip', 'wing');
        g.ellipse(0, by, 7, 4.5, 'body');
        g.ellipse(6, by - 6, 3.4, 3.2, 'head');
        g.poly([[8.5, by - 7], [12.5, by - 5.5], [8.5, by - 4.5]], 'beak', false);
        g.dot(7, by - 7, 'eye', 1);
        for (let k = 0; k < 3; k++) g.capsule(5 - k, by - 8, 2 - k * 2, by - 13 - k, 0.8, 0.4, 'flame');
        wing(g, -1, by - 1, 20, flap, -1, 'bird', 'wing', 'tip');
    } else {
        wing(g, -3, by - 1, 22, flap, -1, 'bird', 'wing', 'tip');
        wing(g, 3, by - 1, 22, flap, 1, 'bird', 'wing', 'tip');
        g.ellipse(0, by, 5, 6, 'body');
        g.ellipse(0, by - 8, 3.6, 3.4, 'head');
        if (dir === 's') {
            g.poly([[-1.2, by - 7], [1.2, by - 7], [0, by - 4.5]], 'beak', false);
            g.dot(-2, by - 9, 'eye', 1); g.dot(1, by - 9, 'eye', 1);
        }
        for (const k of [-1, 0, 1]) g.capsule(k * 1.5, by - 10, k * 3, by - 15 + Math.abs(k), 0.8, 0.4, 'flame');
    }
    if (anim === 'attack' && f === 1) g.ellipse(side ? 15 : 0, side ? by - 4 : by + 2, 4, 3, 'flame');
}

const CUSTOM_DRAW = { reef_shark: drawShark, kraken: drawKraken, sea_serpent: drawSerpent, phoenix: drawPhoenix };

// --- building frames ---------------------------------------------------------------------------

/** Size class of a race id ('small' | 'medium' | 'large' | 'giant'), or null for non-creatures. */
export function sizeClassOf(raceId) {
    return SPECIES[raceId]?.cls ?? null;
}

/** Number of frames for an animation of a species. */
export function frameCount(raceId, anim) {
    const cls = sizeClassOf(raceId);
    return cls ? ANIM_FRAMES[cls][anim] ?? 1 : 1;
}

function newGrid(sp) {
    const size = sp.cls === 'giant' ? 256 : sp.cls === 'large' ? 160 : 96;
    const g = new PixelGrid(size);
    g.k = sp.k ?? 1;
    for (const [name, v] of Object.entries(sp.mats)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) g.mat(name, v.c, { glow: v.glow, flat: v.flat });
        else g.mat(name, v);
    }
    return g;
}

function drawPose(g, id, sp, pose) {
    const custom = CUSTOM_DRAW[id];
    if (custom) custom(g, pose);
    else sp.arch(g, sp._P || (sp._P = { ...sp.P, mats: sp.mats }), pose);
}

function addShadow(g, sp) {
    if (sp.water) return;
    const b = g.bounds();
    if (!b) return;
    const rx = Math.max(3, (b.x1 - b.x0) * (sp.fly ? 0.25 : 0.42));
    const ry = Math.min(4, Math.max(1.2, rx * 0.22));
    g.shadow(rx * 0.08 + 1, sp.fly ? 1 : 0.5, rx, ry);
}

/**
 * Sprite definition for one frame (pure). view: 's' | 'n' | 'e'; anim: idle | move | attack | death.
 * Death frames reuse the side pose: 0 = staggering (sheared), 1-2 = lying on the side (frame 2 is the
 * same pose; the renderer fades it out).
 */
export function creatureDef(id, view = 's', anim = 'idle', frame = 0) {
    const sp = SPECIES[id];
    if (!sp) return null;
    const n = ANIM_FRAMES[sp.cls][anim] ?? 1;
    const f = ((frame % n) + n) % n;
    const g = newGrid(sp);
    if (anim === 'death') {
        drawPose(g, id, sp, { dir: sp.water ? view : 'e', anim: 'idle', f: 0, n: 1 });
        if (!sp.water) {
            const b = g.bounds();
            const tall = b && (b.y1 - b.y0) > (b.x1 - b.x0) * 0.9;
            if (f === 0) g.shear(tall ? -0.22 : -0.12);
            else if (tall) g.lieDown(-1);
            else g.flipUp();
        }
    } else {
        drawPose(g, id, sp, { dir: view, anim, f, n });
    }
    g.outline();
    addShadow(g, sp);
    return g.toDef(0.5);
}

/** Compiled pixels for one frame (pure). */
export function compileCreature(id, view = 's', anim = 'idle', frame = 0, flip = false) {
    const def = creatureDef(id, view, anim, frame);
    return def ? compileSprite(def, { flip }) : null;
}

/** Creature ids that have sprites. */
export const CREATURE_IDS = Object.freeze(Object.keys(SPECIES));
