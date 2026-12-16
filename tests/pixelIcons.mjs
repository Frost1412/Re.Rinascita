// 32px icon pipeline: spawn icons are drawn from the in-game sprites. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TOOLS } from '../js/config.js';
import { ICON_SIZE, ICON_IDS, compileIcon, registerIconRecipe } from '../js/art/sprites/icons.js';
import { getIcon, iconDataUrl, ICONS, eventIcon, EVENT_ICON_GROUPS } from '../js/icons.js';
import { DICTIONARY } from '../js/i18n.js';
import { PixelGrid } from '../js/art/pixelKit.js';
import { ICON_RECIPES } from '../js/art/sprites/iconRecipes.js';

const opaque = (px) => {
    let n = 0;
    for (let i = 3; i < px.data.length; i += 4) if (px.data[i] > 0) n++;
    return n;
};

const NEW_EVENT_ICONS = ['event_trade', 'event_birth', 'event_death', 'event_raid', 'event_naval', 'event_monster',
    'event_relic', 'event_tech', 'event_festival', 'event_disaster', 'event_nature', 'event_diplomacy'];
/** Every icon drawn by an authored recipe: the old SVG set minus sprite-sourced ones, plus the new event groups. */
const AUTHORED = Object.keys(ICONS).filter((k) => !k.startsWith('spawn:') && k !== 'crabzilla').concat(NEW_EVENT_ICONS);
const colours = (px) => {
    const set = new Set();
    for (let i = 0; i < px.data.length; i += 4) if (px.data[i + 3] > 0) set.add((px.data[i] << 16) | (px.data[i + 1] << 8) | px.data[i + 2]);
    return set;
};
const INK_RGB = (0x2b << 16) | (0x1d << 8) | 0x14;

export default function register(test) {
    test('icons: every TOOLS id and every old SVG icon key compiles to a 32x32 icon with content', () => {
        const ids = new Set([...TOOLS.map((t) => t.id), ...Object.keys(ICONS)]);
        assert.ok(ids.size > 90);
        for (const id of ids) {
            const px = compileIcon(id);
            assert.ok(px, `no icon for ${id}`);
            assert.equal(px.w, 32, id);
            assert.equal(px.h, 32, id);
            assert.ok(opaque(px) >= 60, `${id} has too few opaque pixels (${opaque(px)})`);
        }
    });

    test('icons: authored icons are ink-outlined, shaded with 3+ colours, within 30x30 and all distinct', () => {
        assert.ok(AUTHORED.length >= 76);
        const seen = new Map();
        for (const id of AUTHORED) {
            const px = compileIcon(id);
            assert.ok(px, `no authored icon for ${id}`);
            assert.ok(opaque(px) >= 60, `${id} has too few opaque pixels (${opaque(px)})`);
            const cols = colours(px);
            assert.ok(cols.has(INK_RGB), `${id} lacks the #2b1d14 ink outline`);
            assert.ok(cols.size >= 7, `${id} uses only ${cols.size} colours (want 3 ramps + ink)`);
            let x0 = 32, x1 = -1, y0 = 32;
            for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (px.data[(y * 32 + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); }
            assert.ok(x0 >= 1 && x1 <= 30 && y0 >= 1, `${id} overflows the 30px box`);
            const key = Array.from(px.data).join(',');
            assert.ok(!seen.has(key), `${id} is identical to ${seen.get(key)}`);
            seen.set(key, id);
        }
    });

    test('icons: every authored recipe shades with at least 3 materials of 3-step ramps', () => {
        for (const id of AUTHORED) assert.ok(ICON_RECIPES[id], `${id} has no recipe in iconRecipes.js`);
        for (const [id, draw] of Object.entries(ICON_RECIPES)) {
            const g = new PixelGrid(32);
            g.cx = 0;
            g.cy = 0;
            draw(g);
            const ramps = [...g.mats.values()].filter((m) => new Set(m.chars).size === 3).length;
            assert.ok(ramps >= 3, `${id} has only ${ramps} three-step materials`);
        }
    });

    test('icons: every event.* key maps through EVENT_ICON_GROUPS to a compilable icon', () => {
        const keys = Object.keys(DICTIONARY.en).filter((k) => k.startsWith('event.'));
        assert.ok(keys.length >= 50);
        for (const k of keys) {
            const id = EVENT_ICON_GROUPS[k];
            assert.ok(id, `${k} has no icon group`);
            assert.ok(compileIcon(id), `${k} -> ${id} does not compile`);
            assert.equal(typeof eventIcon(k), 'string');
        }
        assert.equal(EVENT_ICON_GROUPS['event.rulerDied'], 'event_death');
        assert.equal(EVENT_ICON_GROUPS['event.stateFuneral'], 'event_death');
        const used = new Set(Object.values(EVENT_ICON_GROUPS));
        for (const id of NEW_EVENT_ICONS) assert.ok(used.has(id), `${id} is never used by an event`);
        assert.equal(typeof eventIcon('event.unknown-key'), 'string');
    });

    test('icons: every spawn tool and crabzilla compile to a 32x32 sprite with content', () => {
        const ids = TOOLS.filter((t) => String(t.id).startsWith('spawn:')).map((t) => t.id).concat('crabzilla');
        assert.ok(ids.length > 30);
        for (const id of ids) {
            const px = compileIcon(id);
            assert.ok(px, `no icon for ${id}`);
            assert.equal(ICON_SIZE, 32);
            assert.equal(px.w, 32, id);
            assert.equal(px.h, 32, id);
            assert.ok(opaque(px) >= 60, `${id} has too few opaque pixels (${opaque(px)})`);
            assert.ok(ICON_IDS.includes(id), `${id} missing from ICON_IDS`);
        }
    });

    test('icons: different creatures give different icons; unknown ids give null', () => {
        assert.notDeepEqual(Array.from(compileIcon('spawn:dragon').data), Array.from(compileIcon('spawn:wolf').data));
        assert.equal(compileIcon('nope'), null);
    });

    test('icons: content is bottom-aligned with a 1px margin', () => {
        const px = compileIcon('spawn:human');
        let lastRow = -1;
        for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (px.data[(y * 32 + x) * 4 + 3]) lastRow = y;
        assert.equal(lastRow, 30);
    });

    test('icons: tall people and big creatures fit by nearest resample, not a half-size filter', () => {
        const extent = (px) => {
            let y0 = 32, y1 = -1, x0 = 32, x1 = -1;
            for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (px.data[(y * 32 + x) * 4 + 3]) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
            return { h: y1 - y0 + 1, w: x1 - x0 + 1 };
        };
        for (const id of ['spawn:elf', 'spawn:orc']) assert.ok(extent(compileIcon(id)).h >= 28, id);
        const g = extent(compileIcon('spawn:golem'));
        assert.ok(g.w <= 30 && g.h <= 30);
    });

    test('icons: registerIconRecipe adds an authored icon and getIcon falls back to SVG in Node', () => {
        registerIconRecipe('test:blob', (g) => { g.mat('red', '#ff0000'); g.rect(8, 8, 16, 16, 'red'); });
        assert.ok(ICON_IDS.includes('test:blob'));
        const px = compileIcon('test:blob');
        assert.equal(px.w, 32);
        assert.ok(opaque(px) >= 60);
        assert.equal(iconDataUrl('nope'), null);
        assert.equal(getIcon('inspect'), ICONS.inspect);
        assert.equal(getIcon('definitely-missing'), ICONS.inspect);
    });
}
