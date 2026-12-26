/**
 * What the music needs to know about the game, sampled a few times per second (pure, Node-testable).
 *
 * MusicStateTracker.update(world, ai, bounds, opts) fills `state`:
 *   title, paused             title screen up / simulation paused
 *   night, dawn               0..1 from the day cycle the renderer draws
 *   winter, water             share of the view in winter / over water (sea / exploration)
 *   era, race                 tech tier and civilised race of the realms in or near the view
 *                             (population-weighted; the whole world when none is near)
 *   war                       realms near the view at war (or a world at war), unrest
 *   battle                    fighters trading blows in the view
 *   mourning                  plague in the view, famine, a sharp fall of the population
 *   festival                  0 here (world events pulse it in the director)
 *   cataclysm                 a cataclysmic power just used, a mythic boss / lava / wildfire in the view
 *   nearNames                 names of the villages and realms near the view (a Set): the director
 *                             places world events logged without a tile by the names in their text
 *
 * Reads the simulation only; never writes to it, never draws random numbers.
 */

import { TileType } from './config.js';

const WATER = new Set([TileType.DEEP_WATER, TileType.SHALLOW_WATER]);
/**
 * Mythic bosses: only the player brings these (Myths & Terrors, the Crabzilla power). Sea serpents and
 * reef sharks are not here: the sim keeps a few alive as ambient ocean fauna.
 */
const GIANTS = new Set(['crabzilla', 'dragon', 'kraken', 'hydra', 'frostwyrm']);
const GRID_X = 8;
const GRID_Y = 5;
const SET_SCAN_CAP = 400;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Dawn 0..1 from the renderer's day cycle (renderer.getNightFactor: cycle = elapsed * 0.055 rad/s,
 * night where (1 - cos c) / 2 > 0.58): the end of the night and the first light after it.
 */
export function dawnFactor(elapsed) {
    const c = (elapsed * 0.055) % (Math.PI * 2);
    // night ends near c = 4.55; dawn spans 4.2 .. 5.35 with soft edges
    const rise = clamp01((c - 4.2) / 0.3);
    const fall = clamp01((5.35 - c) / 0.35);
    return Math.min(rise, fall);
}

export class MusicStateTracker {
    constructor() {
        this.state = {
            title: false, paused: false, night: 0, dawn: 0, winter: 0, water: 0,
            era: 1, race: 'wild', war: 0, battle: 0, mourning: 0, festival: 0, cataclysm: 0,
            nearNames: new Set(),
        };
        this._pop = []; // [seconds, civilised population] history (deaths)
    }

    /**
     * @param {object} world   World (tiles, seasons, burning / lava sets)
     * @param {object} ai      AISystem (villages, entities)
     * @param {{left:number, top:number, right:number, bottom:number}} bounds visible world pixels
     * @param {object} opts { elapsed (s), nightFactor, title, paused, cataclysmAt (elapsed s of the last
     *                       cataclysmic power, or -Infinity) }
     */
    update(world, ai, bounds, opts = {}) {
        const s = this.state;
        const t = opts.elapsed ?? 0;
        s.title = Boolean(opts.title);
        s.paused = Boolean(opts.paused);
        s.night = clamp01(opts.nightFactor ?? 0);
        s.dawn = s.night > 0.6 ? 0 : dawnFactor(t);
        if (!world || !bounds) return s;
        const ts = world.tileSize;

        // ---- terrain in view (coarse grid)
        let water = 0;
        let winter = 0;
        let n = 0;
        for (let gy = 0; gy < GRID_Y; gy++) {
            const wy = bounds.top + ((gy + 0.5) / GRID_Y) * (bounds.bottom - bounds.top);
            for (let gx = 0; gx < GRID_X; gx++) {
                const wx = bounds.left + ((gx + 0.5) / GRID_X) * (bounds.right - bounds.left);
                const tile = world.getTile?.(Math.floor(wx / ts), Math.floor(wy / ts));
                n++;
                if (!tile) {
                    water++;
                    continue;
                }
                if (WATER.has(tile.type)) water++;
                if (world.getEffectiveSeason?.(tile) === 'winter' || tile.type === TileType.SNOW) winter++;
            }
        }
        s.water = n ? water / n : 0;
        s.winter = n ? winter / n : 0;

        // ---- realms near the view
        const padX = (bounds.right - bounds.left) * 0.5;
        const padY = (bounds.bottom - bounds.top) * 0.5;
        const near = (px, py) => px >= bounds.left - padX && px <= bounds.right + padX && py >= bounds.top - padY && py <= bounds.bottom + padY;
        const villages = ai?.villages ?? [];
        const names = s.nearNames;
        names.clear();
        const raceW = {};
        const raceAll = {};
        let eraW = 0;
        let eraSum = 0;
        let eraMax = 1;
        let nearWar = 0;
        let atWar = 0;
        let unrest = 0;
        let famine = 0;
        for (const v of villages) {
            const pop = Math.max(1, v.population ?? 1);
            const lvl = Math.max(1, Math.min(6, Math.round(v.techLevel ?? 1)));
            eraMax = Math.max(eraMax, lvl);
            raceAll[v.race] = (raceAll[v.race] ?? 0) + pop;
            const war = typeof v.isAtWar === 'function' ? v.isAtWar() : false;
            if (war) atWar++;
            if (!near((v.centerX + 0.5) * ts, (v.centerY + 0.5) * ts)) continue;
            if (v.name) names.add(v.name);
            if (v.kingdomName) names.add(v.kingdomName);
            raceW[v.race] = (raceW[v.race] ?? 0) + pop;
            eraSum += lvl * pop;
            eraW += pop;
            if (war) nearWar++;
            const stab = v.stability ?? 75;
            if (stab < 25) unrest = Math.max(unrest, (25 - stab) / 25);
            if (pop >= 6 && (v.resources?.food ?? 99) < pop * 0.3) famine++;
        }
        const top = (m) => {
            let best = null;
            let bw = 0;
            for (const [r, w] of Object.entries(m)) {
                if (w > bw) {
                    bw = w;
                    best = r;
                }
            }
            return best;
        };
        s.race = top(raceW) ?? top(raceAll) ?? 'wild';
        if (!['human', 'elf', 'dwarf', 'orc'].includes(s.race)) s.race = 'wild';
        s.era = eraW > 0 ? Math.max(1, Math.min(6, Math.round(eraSum / eraW))) : villages.length ? eraMax : 1;
        const worldWar = villages.length >= 3 && atWar / villages.length > 0.3 ? 0.6 : 0;
        s.war = Math.max(worldWar, nearWar ? Math.min(1, 0.65 + 0.12 * nearWar) : 0, unrest * 0.8);

        // ---- people in view: fights, plague, giants
        const ents = ai?.entities ?? [];
        let fighters = 0;
        let infected = 0;
        let giants = 0;
        let civ = 0;
        for (let i = 0; i < ents.length; i++) {
            const e = ents[i];
            if (!e || e.dead || (e.isAlive && !e.isAlive())) continue;
            const civilised = Boolean(e.raceDef?.isCivilized);
            if (civilised) civ++;
            const px = e.x * ts;
            const py = e.y * ts;
            if (px < bounds.left || px > bounds.right || py < bounds.top || py > bounds.bottom) continue;
            if (GIANTS.has(e.race)) giants++;
            if (civilised && e.infected) infected++;
            if ((e.attackCooldown ?? 0) > 0) {
                if (civilised ? e.state === 'defend' && e.target?.kind !== 'hunt' : e.combatTargetId != null) fighters++;
            }
        }
        s.battle = clamp01((fighters - 2) / 8);

        // deaths: the civilised population falling fast over the last ~25 s
        const hist = this._pop;
        hist.push([t, civ]);
        while (hist.length > 2 && t - hist[0][0] > 25) hist.shift();
        const peak = hist.reduce((m, h) => Math.max(m, h[1]), 0);
        const drop = peak > 0 ? (peak - civ) / peak : 0;
        const deaths = peak - civ >= 6 && drop >= 0.1 ? clamp01(drop * 4) : 0;
        s.mourning = Math.max(deaths, infected >= 3 ? clamp01(0.5 + infected * 0.05) : 0, clamp01(famine * 0.35));

        // ---- cataclysm
        const since = t - (opts.cataclysmAt ?? -Infinity);
        let cat = since >= 0 && since < 30 ? 1 - since / 30 : 0;
        if (giants > 0) cat = Math.max(cat, 0.8);
        const lava = countInBounds(world.lavaTiles, bounds, ts);
        const fires = countInBounds(world.burningTiles, bounds, ts);
        if (lava > 24) cat = Math.max(cat, 0.7);
        if (fires > 60) cat = Math.max(cat, 0.65);
        s.cataclysm = clamp01(cat);
        s.festival = 0;
        return s;
    }
}

/** Tiles of `set` inside bounds; scans at most SET_SCAN_CAP entries and extrapolates the rest. */
function countInBounds(set, bounds, ts) {
    if (!set || !set.size) return 0;
    let seen = 0;
    let inside = 0;
    for (const t of set) {
        const px = (t.x + 0.5) * ts;
        const py = (t.y + 0.5) * ts;
        if (px >= bounds.left && px <= bounds.right && py >= bounds.top && py <= bounds.bottom) inside++;
        if (++seen >= SET_SCAN_CAP) break;
    }
    return seen < set.size ? Math.round((inside * set.size) / seen) : inside;
}
