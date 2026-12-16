/**
 * 32px toolbar / HUD icons (pure; no DOM). Every icon is a PixelSprite exactly 32x32, content
 * centred horizontally and bottom-aligned (last row y=30, one transparent row below).
 *
 * Sources: spawn icons are the in-game sprites (creatures: east idle frame; people: south idle),
 * shrunk by box-filter halving until they fit. Everything else is an authored recipe registered
 * through registerIconRecipe(id, (g: PixelGrid) => void), drawn on a 32x32 grid; the built-in set
 * lives in ./iconRecipes.js (a plain id -> draw table, registered below, so there is no import cycle).
 */
import { PixelGrid } from '../pixelKit.js';
import { compileSprite, downsamplePixels } from '../spriteCompiler.js';
import { compileCreature, CREATURE_IDS } from './creatures.js';
import { compilePerson, PERSON_RACES } from './people.js';
import { resolvePalette } from '../palettes.js';
import { TOOLS } from '../../config.js';
import { ICON_RECIPES } from './iconRecipes.js';

export const ICON_SIZE = 32;
const FIT = ICON_SIZE - 2; // content must fit in 30px
const BOTTOM_Y = ICON_SIZE - 2; // last content row

const recipes = new Map();
const cache = new Map();

/** Registers an authored icon: `draw` paints onto a fresh 32x32 PixelGrid (origin top-left, x/y 0..31). */
export function registerIconRecipe(id, draw) {
    recipes.set(id, draw);
    cache.delete(id);
    addId(id);
}

/** Every id compileIcon supports. */
export const ICON_IDS = [];
function addId(id) {
    if (!ICON_IDS.includes(id)) ICON_IDS.push(id);
}
for (const id of CREATURE_IDS) addId(`spawn:${id}`);
for (const r of PERSON_RACES) addId(`spawn:${r}`);
addId('crabzilla');
for (const [id, draw] of Object.entries(ICON_RECIPES)) registerIconRecipe(id, draw);

const swatchOf = (id) => TOOLS.find((t) => t.id === id)?.swatch ?? '#ffd166';

/** Kingdom ramps resolvePalette knows; other people races borrow the human one (as in-game). */
const PALETTE_RACES = ['human', 'elf', 'dwarf', 'orc'];

/** Look of a spawn icon: an adult tribal worker of `race` in village colour `color`. */
function iconLook(race, color) {
    return { race, era: 'tribal', color, role: 'worker', outfit: 'laborer', age: 'adult', variant: 0, gender: 'm', weapon: null, militia: false };
}

/** Nearest-neighbour resample by factor s (<1); alpha untouched. */
function resampleNearest(px, s) {
    const w = Math.max(1, Math.round(px.w * s));
    const h = Math.max(1, Math.round(px.h * s));
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
        const sy = Math.min(px.h - 1, Math.floor((y + 0.5) / s));
        for (let x = 0; x < w; x++) {
            const sx = Math.min(px.w - 1, Math.floor((x + 0.5) / s));
            const i = (sy * px.w + sx) * 4;
            data.set(px.data.subarray(i, i + 4), (y * w + x) * 4);
        }
    }
    return { w, h, ax: px.ax * s, ay: px.ay * s, scale: (px.scale ?? 1) / s, data };
}

function fit(px) {
    while (Math.max(px.w, px.h) > FIT * 2) px = downsamplePixels(px);
    if (Math.max(px.w, px.h) > FIT) px = resampleNearest(px, FIT / Math.max(px.w, px.h));
    const out = new Uint8ClampedArray(ICON_SIZE * ICON_SIZE * 4);
    const ox = (ICON_SIZE - px.w) >> 1;
    const oy = BOTTOM_Y + 1 - px.h;
    for (let y = 0; y < px.h; y++) {
        const dy = oy + y;
        if (dy < 0 || dy >= ICON_SIZE) continue;
        for (let x = 0; x < px.w; x++) {
            const dx = ox + x;
            if (dx < 0 || dx >= ICON_SIZE) continue;
            const s = (y * px.w + x) * 4;
            out.set(px.data.subarray(s, s + 4), (dy * ICON_SIZE + dx) * 4);
        }
    }
    return { w: ICON_SIZE, h: ICON_SIZE, ax: ICON_SIZE / 2, ay: BOTTOM_Y + 1, scale: 1, data: out };
}

function source(id) {
    const draw = recipes.get(id);
    if (draw) {
        const g = new PixelGrid(ICON_SIZE);
        g.cx = 0; // recipes use plain canvas coordinates: (0,0) top-left, (31,31) bottom-right
        g.cy = 0;
        draw(g);
        return compileSprite(g.toDef(1));
    }
    const name = id === 'crabzilla' ? id : id.startsWith('spawn:') ? id.slice(6) : null;
    if (!name) return null;
    if (PERSON_RACES.includes(name)) {
        const look = iconLook(name, swatchOf(id));
        const base = resolvePalette(PALETTE_RACES.includes(name) ? name : 'human', look.era, look.color);
        return compilePerson(look, { anim: 'idle', frame: 0, dir: 's' }, base);
    }
    return CREATURE_IDS.includes(name) ? compileCreature(name, 'e', 'idle', 0) : null;
}

/** 32x32 PixelSprite for an icon id, or null when the id has no icon. Cached. */
export function compileIcon(id) {
    if (cache.has(id)) return cache.get(id);
    const px = source(id);
    const out = px && px.w && px.h ? fit(px) : null;
    cache.set(id, out);
    return out;
}
