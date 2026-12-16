// 32px icon pipeline: spawn icons are drawn from the in-game sprites. Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { TOOLS } from '../js/config.js';
import { ICON_SIZE, ICON_IDS, compileIcon, registerIconRecipe } from '../js/art/sprites/icons.js';
import { getIcon, iconDataUrl, ICONS } from '../js/icons.js';

const opaque = (px) => {
    let n = 0;
    for (let i = 3; i < px.data.length; i += 4) if (px.data[i] > 0) n++;
    return n;
};

export default function register(test) {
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
