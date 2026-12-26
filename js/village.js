/**
 * Village system: territory ownership (zoneOwner), buildings, stockpile resources,
 * population cap, build planning, and basic Peace/War diplomacy.
 */

import { TileType } from './config.js';
import { RACES, RACE_CULTURE, PERSONALITY_DEFS, pickDoctrine } from './race.js';
import {
    Building, BUILDING_DEFS, BUILDING_ERA_RULES, BuildingType, isBuildingAllowedInTier,
    footprintOfType, getFootprint, footprintContains, buildingDoorTile, buildingDoorPoint,
    occupyFootprint, releaseFootprint, footprintTilesFree,
} from './building.js';
import { MAX_TECH_TIER, TECH_THRESHOLDS, getTechNode } from './techTree.js';
import { simRandom, nextSimId } from './simContext.js';
import { DECREE_TAX, decreeWeights, successionScore, TREASURY_RESERVE, ERA_PRODUCTIVITY } from './statecraft.js';
import { COUNCIL_ERA, BANDIT_ERA, decreeNeeds, scoreDecrees, pickScored, fixedChainPick } from './council.js';
import { createCulturalBrain, RL_BASE_TRANSFER, RL_INTENT_JOB_BONUS, RL_SCHOOL_MULT } from './rlBrain.js';

/** Ticks between refreshes of the school-driven culture transfer rate (10 s at 20 ticks/s). */
const RL_RATE_REFRESH_TICKS = 200;

/** Starter territory radius around the Town Hall (was 3 before multi-tile footprints). */
const INITIAL_CLAIM_RADIUS = 5;

/**
 * Hard era gates (bypassed only by the Fast Evolution law): population and stock needed to enter
 * each tier, on top of the knowledge cost and the iconic buildings of getMissingBuildingsForNextTier.
 */
export const TECH_GATE_REQUIREMENTS = Object.freeze({
    2: Object.freeze({ pop: 8, wood: 20, stone: 10 }),
    3: Object.freeze({ pop: 14, wood: 35, stone: 22, iron: 4 }),
    4: Object.freeze({ pop: 22, stone: 40, iron: 10, gold: 6 }),
    5: Object.freeze({ pop: 30, iron: 18, gold: 12, crystal: 4 }),
    6: Object.freeze({ pop: 40, iron: 25, gold: 18, crystal: 10 }),
});

/** Ores a village digs from resource nodes (stone comes from mountain rock / a mine). */
export const ORE_KINDS = Object.freeze(['iron', 'gold', 'crystal']);

/** Radius of the village's resource survey (ore nodes, quarry rock, nearest forest). */
const SURVEY_RADIUS = 26;
/** Seconds between two resource surveys of a village. */
const SURVEY_SECONDS = 10;
/** Job claims lose this much score per tile between the worker and the job. */
export const JOB_DISTANCE_WEIGHT = 1.2;
/** Iron above the next era gate's need before a smith may work it into goods. */
export const SMITH_MIN_SPARE_IRON = 4;
/** Claim bonus for jobs a personality favours (guardian / paranoid patrol, greedy rare ore). */
const PERSONALITY_JOB_BONUS = 16;
/** Plans a building type sits out after no legal site was found for it (the territory may grow meanwhile). */
const NO_SITE_RETRY_PLANS = 6;
/** Buildings the era-gate stone / wood reserve never blocks while the village is at war. */
const DEFENSIVE_BUILDINGS = new Set([BuildingType.WATCHTOWER, BuildingType.WALL, BuildingType.TURRET, BuildingType.BARRACKS, BuildingType.KEEP, BuildingType.PRISM_WALL]);

/** Tile offsets within SURVEY_RADIUS sorted nearest-first (ring scans from a village centre). */
const RING_OFFSETS = (() => {
    const out = [];
    for (let dy = -SURVEY_RADIUS; dy <= SURVEY_RADIUS; dy++) {
        for (let dx = -SURVEY_RADIUS; dx <= SURVEY_RADIUS; dx++) {
            const d = Math.hypot(dx, dy);
            if (d <= SURVEY_RADIUS) out.push({ dx, dy, d });
        }
    }
    out.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx);
    return Object.freeze(out);
})();

/**
 * Key of the treaty of `type` between two kingdoms (order-independent; AISystem.treaties): a truce, and
 * the war ledger, keep the bare pair ('3:7'), every other type adds itself ('3:7:nap').
 */
export function treatyKey(kA, kB, type = 'truce') {
    const pair = kA < kB ? `${kA}:${kB}` : `${kB}:${kA}`;
    return type === 'truce' ? pair : `${pair}:${type}`;
}

/** The two kingdom ids of a treaty key. */
export function treatyKingdoms(key) {
    const parts = key.split(':');
    return [Number(parts[0]), Number(parts[1])];
}

/** 5-tier diplomatic standing for a trust score in [-100, 100]. */
export function trustTier(tr) {
    if (tr >= 65) return 'allied';
    if (tr >= 25) return 'trade_pact';
    if (tr <= -60) return 'war';
    if (tr <= -25) return 'rival';
    return 'neutral';
}

export class Village {
    /**
     * @param {string} raceId
     * @param {number} centerX - Town Hall tile X
     * @param {number} centerY - Town Hall tile Y
     * @param {import('./world.js').World} world
     */
    constructor(raceId, centerX, centerY, world) {
        const raceDef = RACES[raceId];
        if (!raceDef || !Array.isArray(raceDef.namePrefixes)) throw new Error(`Unknown village race: ${raceId}`);
        this.id = nextSimId('village');
        this.race = raceId;
        this.color = raceDef.villageColor || '#ffffff';
        this.centerX = centerX;
        this.centerY = centerY;
        this.name = this._generateName(raceDef);

        /** @type {Set<string>} Claimed tile keys "x,y" */
        this.tiles = new Set();

        /** @type {Building[]} */
        this.buildings = [];

        this.resources = {
            wood: 16,
            stone: 8,
            food: 24,
            meat: 0,
            iron: 0,
            gold: 0,
            crystal: 0,
            herb: 0,
            fish: 0,
            pearl: 0,
            kelp: 0,
        };

        /** Progressive Civilization Era (1=Stone, 2=Bronze, 3=Iron, 4=Renaissance, 5=Modern, 6=Futuristic) */
        this.techLevel = 1;
        this.techPoints = 0;
        /** Unlocked once the village learns Tier 2 and crafts boats using wood */
        this.hasBoats = false;

        this.population = 0;
        this.maxPop = 4;

        /** @type {Map<number, 'peace' | 'war'>} Diplomacy status keyed by other villageId */
        this.diplomacy = new Map();
        /** 5-Tier Kingdom Trust meter [-100..+100] keyed by other kingdomId */
        this.trust = new Map();

        this.expansionTimer = 0;
        this.growthTimer = 0;
        this.planTimer = 0;
        this.festivalSeason = -1; // Start tick of the season instance this village last celebrated
        this.treeDebt = 0; // Forest keepers: trees felled for buildings and not yet replanted

        // Society, Dynasty, Kingdom & Royal Succession tracking
        const DYNASTY_POOL = {
            human: ['Solis', 'Aurelia', 'Valmont', 'Brightcrown', 'Solaris'],
            elf: ['Sylvanor', 'Moonveil', 'Lothstar', 'Aerindel', 'Verdant'],
            dwarf: ['Ironbeard', 'Stonehelm', 'Deepforge', 'Goldanvil', 'Runekeeper'],
            orc: ['Bloodtusk', 'Skullrend', 'Ashmaw', 'Ironfang', 'Warborn'],
        };
        const pool = DYNASTY_POOL[raceId] || DYNASTY_POOL.human;
        this.dynastyName = pool[Math.floor(simRandom() * pool.length)];
        this.kingdomId = this.id;
        this.kingdomName = this.name;
        this.isCapital = true;
        this.stability = 75; // [0..100]
        this.rulerStatus = 'stable'; // 'golden' | 'stable' | 'stagnant' | 'crisis'
        this.successionCount = 1;
        this.leaderId = null;
        this.lastLeaderId = null;
        this.leaderName = '';
        this.leaderRating = 5.5;
        this.tradeTimer = 0;
        /** Village Blackboard shared by all citizens for coordinated AI decisions */
        this.blackboard = {
            shortage: 'none',
            underAttack: false,
            bannerBearerId: null,
            corralIds: [],
        };
        /** Kingdom Scout Intel reported back to the King at Town Hall */
        this.knownNodes = [];       // [{ kind: 'gold'|'iron'|'crystal'|'land'|'threat', x, y, discoveredAt }]
        this.exploredCells = new Set(); // Coarse 8x8 sector keys explored by scouts
        /** v11.0 Living Civilization Brain: King Decree & Concrete Task Board */
        this.activeDecree = 'expand_realm';
        this.taxRate = 'normal'; // 'low' | 'normal' | 'high'
        /** civ-intel T4 state apparatus (see statecraft.js): government form, treasury (gold), occupation. */
        this.government = 'tribal_chiefdom';
        this.treasury = 0;
        this.unpaidArmy = false; // the treasury could not pay the soldiers on the last state day
        this.unrest = 0; // [0..100] occupation unrest
        this.formerKingdomId = null; // kingdom this province was taken from (null: not occupied)
        this.governorId = null; // the captor's governor ruling this province
        this._stateTimer = 0;
        this.doctrine = pickDoctrine(raceId); // from the race's aggression (orc hegemon, elf diplomat)
        this.bloodFeuds = new Set(); // kingdomIds locked in mortal war (refuse peace treaties!)
        this.warTargetVillageId = null;
        this.warTimer = 0;
        this.activeTactic = null;        // Current offensive tactic ID (1 of 5 racial tactics)
        this.lastTacticId = null;        // Previous tactic ID so next wave adapts
        this.activeDefense = null;       // Current defensive doctrine ID (1 of 6)
        this.captureProgress = 0;        // [0..100] Siege occupation progress
        this.capturingKingdomId = null;
        this.reliefTargetVillageId = null;
        this.warIntel = new Map();       // enemyVillageId -> { towers, walls, pop, updatedAt }
        this.decreeTimer = 0;
        this.taskBoard = []; // [{ id, kind, x, y, priority, assigneeId }]
        this.taskTimer = 0;
        /** revo_v29: the village's shared learned knowledge (Q_culture), see rlBrain.js */
        this.rlCulture = createCulturalBrain(raceId);
        this._rlRate = RL_BASE_TRANSFER;
        this._rlRateAt = -Infinity;
        this._nextJobId = 1;

        // Claim starter radius & seat the Town Hall (3x3) so its door is the village centre tile
        this._claimInitialTerritory(world, INITIAL_CLAIM_RADIUS);
        const townHall = new Building(BuildingType.TOWN_HALL, centerX, centerY, this.id, true);
        this._seatTownHall(world, townHall);
        this.buildings.push(townHall);
        occupyFootprint(world, townHall);
        this.recalcMaxPop();
    }

    /**
     * Picks the Town Hall anchor. Preferred: door (bottom-centre) on the village centre, i.e. anchor
     * (centerX-1, centerY-2), so every "go to the village centre" walks to the hall's front step.
     * Otherwise any 3x3 placement covering the centre tile; if none fits, a legacy 1x1 hall.
     */
    _seatTownHall(world, hall) {
        const f = footprintOfType(BuildingType.TOWN_HALL);
        const door = BUILDING_DEFS[BuildingType.TOWN_HALL].door;
        const cx = this.centerX;
        const cy = this.centerY;
        const anchors = [[cx - door.dx, cy - door.dy]];
        for (let oy = f.h - 1; oy >= 0; oy--) {
            for (let ox = 0; ox < f.w; ox++) {
                const a = [cx - ox, cy - oy];
                if (a[0] !== anchors[0][0] || a[1] !== anchors[0][1]) anchors.push(a);
            }
        }
        for (const [ax, ay] of anchors) {
            if (world?.tiles && footprintTilesFree(world, BuildingType.TOWN_HALL, ax, ay)) {
                hall.x = ax;
                hall.y = ay;
                return true;
            }
        }
        hall.x = cx;
        hall.y = cy;
        hall.legacy1x1 = true;
        return false;
    }

    /** The village's Town Hall building (first one), or null. */
    getTownHall() {
        for (let i = 0; i < this.buildings.length; i++) {
            if (this.buildings[i].type === BuildingType.TOWN_HALL) return this.buildings[i];
        }
        return null;
    }

    _generateName(raceDef) {
        const pre = raceDef.namePrefixes[Math.floor(simRandom() * raceDef.namePrefixes.length)];
        const suf = raceDef.nameSuffixes[Math.floor(simRandom() * raceDef.nameSuffixes.length)];
        return `${pre}${suf}`;
    }

    _claimInitialTerritory(world, radius) {
        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy <= radius * radius + 1) {
                    this.claimTile(world, this.centerX + dx, this.centerY + dy);
                }
            }
        }
    }

    /** Claims a single land tile if unowned. */
    claimTile(world, x, y) {
        const tile = world.getTile(x, y);
        if (!tile || tile.isWater() || tile.type === TileType.LAVA) return false;
        if (tile.zoneOwner !== null && tile.zoneOwner !== this.id) return false;

        if (tile.zoneOwner !== this.id) {
            tile.zoneOwner = this.id;
            this.tiles.add(`${x},${y}`);
            world.markDirty(tile);
            return true;
        }
        return false;
    }

    /**
     * Expands kingdom borders dynamically with NO hard tile/radius cap:
     * bigger, more populous empires organically swallow more territory across the continent!
     */
    /** Dynamic urban radius expanding naturally as the city grows from village to metropolis! */
    getUrbanRadius() {
        // Multi-tile footprints (+1 tile lanes) need ~4x the land of the old 1-tile buildings.
        return Math.min(34, 9 + Math.floor(Math.sqrt(this.buildings.length) * 2.4));
    }

    /** Frontier-Only Expansion: expands directly from real outer border tiles (never wastes attempts on interior tiles!). */
    tryExpand(world) {
        if (this.tiles.size === 0) return;
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        const frontier = [];
        for (const key of this.tiles) {
            const [sx, sy] = key.split(',').map(Number);
            for (const [dx, dy] of dirs) {
                const nt = world.getTile(sx + dx, sy + dy);
                if (nt && nt.isLand() && nt.type !== TileType.LAVA && nt.zoneOwner === null) {
                    frontier.push(nt);
                }
            }
        }
        if (frontier.length === 0) return;

        // Each culture claims the land it values first (dwarves the peaks, elves the woods, humans
        // open plains and shores, orcs the grass and ash); default: plains/forests, beaches, peaks.
        const pref = RACE_CULTURE[this.race]?.expandRank;
        const rank = pref
            ? (t) => pref[t.type] ?? 2
            : (t) => (t.type === TileType.GRASS || t.type === TileType.FOREST) ? 0 : (t.type === TileType.SAND ? 1 : 2);
        frontier.sort((a, b) => rank(a) - rank(b) + (simRandom() - 0.5) * 0.6);

        const quota = Math.min(15, Math.max(3, Math.floor((Math.floor(this.population / 10) + this.techLevel) * 1.5)));
        let claimed = 0;
        for (let i = 0; i < frontier.length && claimed < quota; i++) {
            const t = frontier[i];
            if (t.zoneOwner === null && this.claimTile(world, t.x, t.y)) {
                claimed++;
            }
        }
        this._maintainUrbanRoadsAndClearing(world);
    }

    /** Returns true if unclaimed land frontier around this village is nearly exhausted (< 10 tiles). */
    isBorderSaturated(world) {
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        let open = 0;
        for (const key of this.tiles) {
            const [sx, sy] = key.split(',').map(Number);
            for (const [dx, dy] of dirs) {
                const nt = world.getTile(sx + dx, sy + dy);
                if (nt && nt.isLand() && nt.type !== TileType.LAVA && nt.zoneOwner === null) {
                    open++;
                    if (open >= 10) return false;
                }
            }
        }
        return true;
    }

    /** Counts living forest tiles inside this village's territory for sustainable conservation checks. */
    getForestReserveCount(world) {
        let count = 0;
        for (const key of this.tiles) {
            const [tx, ty] = key.split(',').map(Number);
            if (world.getTile(tx, ty)?.type === TileType.FOREST) count++;
        }
        return count;
    }

    /** v25.0 Sustainable Road Clearing: ONLY clears trees blocking planned roads (preserves parks & forest greenbelts!). */
    _maintainUrbanRoadsAndClearing(world) {
        const urbanR = this.getUrbanRadius();
        const paveTier = this.techLevel >= 5 ? 3 : (this.techLevel >= 3 ? 2 : 1);
        let clearedCount = 0;
        let pavedCount = 0;
        const maxWork = Math.min(10, 3 + this.techLevel * 2);

        for (const key of this.tiles) {
            if (clearedCount + pavedCount >= maxWork) break;
            const [tx, ty] = key.split(',').map(Number);
            const dx = tx - this.centerX;
            const dy = ty - this.centerY;
            const cheb = Math.max(Math.abs(dx), Math.abs(dy));
            if (cheb > urbanR) continue;
            const t = world.getTile(tx, ty);
            if (!t || !t.isLand() || t.type === TileType.LAVA || t.type === TileType.MOUNTAIN) continue;
            if (t.buildingId != null) continue; // world tile index (kept in sync by AISystem.step / placement)

            // ONLY clear & pave actual planned roads (Grand Boulevards, Ring Roads, Block Lanes) — never strip-mine forests!
            // Forest keepers (elves) leave the trees standing: their lanes wind through the wood unpaved.
            if (this._isPlannedRoad(dx, dy, urbanR)) {
                if (t.type === TileType.FOREST && RACE_CULTURE[this.race]?.forestKeeper) continue;
                if (t.type === TileType.FOREST) {
                    t.type = TileType.GRASS;
                    t.vegetation = 0.25;
                    t.cleared = true;
                    this.resources.wood += 2;
                    clearedCount++;
                    world.markDirty(t);
                }
                if ((t.paved || 0) < paveTier) {
                    t.cleared = true;
                    t.paved = paveTier;
                    pavedCount++;
                    world.markDirty(t);
                }
            }
        }
        return clearedCount + pavedCount;
    }

    get techNode() {
        return getTechNode(this.race, this.techLevel);
    }

    get eraId() {
        return this.techNode.id;
    }

    get nextTechCost() {
        return this.techLevel >= MAX_TECH_TIER ? 0 : TECH_THRESHOLDS[this.techLevel] ?? TECH_THRESHOLDS[TECH_THRESHOLDS.length - 1];
    }

    /**
     * Realistic resource + knowledge gated advancement along this race's 6-stage tree.
     * Also unlocks shipbuilding (hasBoats) when reaching Tier 2+ with enough wood.
     */
    addTech(amount, world) {
        // Unlock shipbuilding once village has knowledge (Tier 2+) and lumber
        if (!this.hasBoats && this.techLevel >= 2 && this.resources.wood >= 12) {
            this.hasBoats = true;
            this.resources.wood -= 8;
            world?.logEvent('village', 'event.boats', this.name);
        }

        if (this.techLevel >= MAX_TECH_TIER) return false;
        this.techPoints += amount * this.getRulerModifiers().techMult;
        const fast = Boolean(world?.laws?.fastEvolution);
        const cost = this.nextTechCost;
        const needed = fast ? Math.max(20, Math.round(cost * 0.45)) : cost;
        if (needed <= 0 || this.techPoints < needed) return false;
        // While a gate blocks, knowledge stops piling up at the next era's cost (no multi-era jumps later).
        const blocked = () => {
            this.techPoints = Math.min(this.techPoints, needed);
            return false;
        };
        // Even in Fast Evolution, prevent tiny 1-person hamlets from jumping T1 -> T6 instantly!
        if (fast && this.population < Math.min(8, this.techLevel * 2)) return blocked();

        // Hard Era Gates: real population, resources & iconic era buildings (bypassed only by Fast Evolution law)
        const r = this.resources;
        const nextTier = this.techLevel + 1;
        if (!fast) {
            const req = TECH_GATE_REQUIREMENTS[nextTier] || {};
            let canAdvance = this.population >= (req.pop || 0);
            for (const k of ['wood', 'stone', 'iron', 'gold', 'crystal']) {
                if ((r[k] || 0) < (req[k] || 0)) canAdvance = false;
            }
            if (!canAdvance) return blocked();
            const missingBld = this.getMissingBuildingsForNextTier();
            if (missingBld.length > 0) return blocked();
        }

        this.techPoints -= needed;
        this.techLevel++;
        // Automatically transform obsolete era-exclusive buildings flagged 'upgrade'
        this.upgradeObsoleteBuildings(world);
        if (this.techLevel >= 2 && !this.hasBoats && r.wood >= 12) {
            this.hasBoats = true;
            r.wood -= 8;
            world?.logEvent('village', 'event.boats', this.name);
        }
        this.recalcMaxPop();
        const node = this.techNode;
        world?.logEvent('tech', 'event.tech', `${this.name} → ${node.names.en}`, this.centerX, this.centerY);
        return true;
    }

    /**
     * What blocks the next tech tier (cached per tick): `short` maps each resource (and 'pop') to its
     * deficit against the era gate plus the wood / stone the missing gate buildings still cost (a
     * blueprint already placed is paid for); `reserve` is that wood / stone total, which the build
     * planner keeps back from buildings the gate does not need; `missing` lists the gate buildings.
     */
    getGateNeeds(tick = null) {
        if (tick !== null && this._gateCache && this._gateCache.tick === tick) return this._gateCache.needs;
        const needs = { tier: this.techLevel + 1, short: {}, missing: [], reserve: { wood: 0, stone: 0 } };
        if (this.techLevel < MAX_TECH_TIER) {
            const req = TECH_GATE_REQUIREMENTS[needs.tier] || {};
            needs.missing = this.getMissingBuildingsForNextTier();
            let wood = req.wood || 0;
            let stone = req.stone || 0;
            for (const bt of needs.missing) {
                if (this.countBuildings(bt) > this.countActive(bt)) continue; // blueprint / ruin already paid
                const c = BUILDING_DEFS[bt]?.cost;
                if (c) {
                    wood += c.wood || 0;
                    stone += c.stone || 0;
                }
            }
            needs.reserve = { wood, stone };
            const want = { wood, stone, iron: req.iron || 0, gold: req.gold || 0, crystal: req.crystal || 0 };
            for (const [k, v] of Object.entries(want)) {
                const d = v - (this.resources[k] || 0);
                if (d > 0) needs.short[k] = d;
            }
            if (req.pop && this.population < req.pop) needs.short.pop = req.pop - this.population;
        }
        if (tick !== null) this._gateCache = { tick, needs };
        return needs;
    }

    /**
     * Resource survey around the centre (refreshed every SURVEY_SECONDS of village time): the nearest
     * ore nodes of each kind, mountain rock to quarry and standing forest, each nearest-first
     * (`wildForest`: forest beyond the village's own territory).
     */
    getResourceSurvey(world, now = 0) {
        if (this._survey && now - this._survey.at < SURVEY_SECONDS) return this._survey;
        const out = { at: now, iron: [], gold: [], crystal: [], rock: [], forest: [], wildForest: [] };
        for (let i = 0; i < RING_OFFSETS.length; i++) {
            const o = RING_OFFSETS[i];
            const t = world.getTile(this.centerX + o.dx, this.centerY + o.dy);
            if (!t || t.blocked || t.isBurning) continue;
            if (t.resource && out[t.resource] && out[t.resource].length < 6) out[t.resource].push({ x: t.x, y: t.y });
            else if (t.type === TileType.MOUNTAIN && !t.resource && out.rock.length < 6) out.rock.push({ x: t.x, y: t.y });
            else if (t.type === TileType.FOREST) {
                if (out.forest.length < 8) out.forest.push({ x: t.x, y: t.y });
                if (t.zoneOwner !== this.id && out.wildForest.length < 6) out.wildForest.push({ x: t.x, y: t.y });
            }
        }
        this._survey = out;
        return out;
    }

    /** Upgrades obsolete buildings whose era policy is 'upgrade' into their successor architecture. */
    upgradeObsoleteBuildings(world = null) {
        let upgraded = 0;
        for (const b of this.buildings) {
            if (!b.constructed || b.ruined) continue;
            const rule = BUILDING_ERA_RULES[b.type];
            if (!rule || rule.maxTier === null || this.techLevel <= rule.maxTier) continue;
            if (rule.obsoletePolicy === 'upgrade' && rule.upgradesTo && BUILDING_DEFS[rule.upgradesTo] &&
                isBuildingAllowedInTier(rule.upgradesTo, this.techLevel)) {
                // The successor may need a bigger footprint: grow in place (any anchor covering the old
                // anchor tile) or keep the old building until there is room.
                const anchor = this._findUpgradeAnchor(world, b, rule.upgradesTo);
                if (!anchor) continue;
                const nextDef = BUILDING_DEFS[rule.upgradesTo];
                if (world) releaseFootprint(world, b);
                b.x = anchor.x;
                b.y = anchor.y;
                b.type = rule.upgradesTo;
                if (world) occupyFootprint(world, b);
                b.maxHp = nextDef.maxHp;
                b.hp = nextDef.maxHp;
                b.buildWork = nextDef.buildWork;
                b.progress = nextDef.buildWork;
                upgraded++;
            }
        }
        return upgraded;
    }

    /** Anchor for upgrading `b` in place to `nextType`, or null when the larger footprint does not fit. */
    _findUpgradeAnchor(world, b, nextType) {
        const cur = getFootprint(b);
        const nf = footprintOfType(nextType);
        if (!b.legacy1x1 && nf.w === cur.w && nf.h === cur.h) return { x: b.x, y: b.y };
        if (!world?.tiles) return null;
        if (b.legacy1x1) return null; // legacy buildings keep their single tile until rebuilt
        const occ = this._occupancyMap();
        const opts = { occ, ignoreId: b.id, requireZone: false, boulevards: false, needWater: false };
        let best = null;
        let bestD = Infinity;
        for (let ay = b.y - Math.max(0, nf.h - cur.h); ay <= b.y; ay++) {
            for (let ax = b.x - Math.max(0, nf.w - cur.w); ax <= b.x; ax++) {
                if (!this.canPlaceFootprint(world, nextType, ax, ay, opts)) continue;
                const d = Math.abs(ax - b.x) + Math.abs(ay - b.y);
                if (d < bestD) {
                    bestD = d;
                    best = { x: ax, y: ay };
                }
            }
        }
        return best;
    }

    /** Records intel discovered by a Scout once they physically return to Town Hall. */
    recordScoutReport(reportItems, world) {
        if (!Array.isArray(reportItems) || reportItems.length === 0) return 0;
        let added = 0;
        for (const item of reportItems) {
            const exists = this.knownNodes.some((n) => n.kind === item.kind && Math.hypot(n.x - item.x, n.y - item.y) <= 3);
            if (!exists) {
                this.knownNodes.push({ ...item, discoveredAt: world?.tickCount ?? 0 });
                added++;
            }
        }
        if (this.knownNodes.length > 48) this.knownNodes.splice(0, this.knownNodes.length - 48);
        return added;
    }

    recalcMaxPop() {
        let cap = 2 + (this.techNode.popBonus ?? 0);
        for (const b of this.buildings) {
            if (b.constructed && !b.ruined) {
                cap += BUILDING_DEFS[b.type].popBonus;
            }
        }
        this.maxPop = cap;
    }

    /** Building whose footprint covers tile (x, y), or null. */
    getBuildingAt(x, y) {
        for (let i = 0; i < this.buildings.length; i++) {
            const b = this.buildings[i];
            if (b.x === x && b.y === y) return b;
            if (x >= b.x && y >= b.y && x < b.x + 5 && y < b.y + 5 && footprintContains(b, x, y)) return b;
        }
        return null;
    }

    /** Map "x,y" -> building for every footprint tile of this village (one pass; for placement scans). */
    _occupancyMap() {
        const occ = new Map();
        for (const b of this.buildings) {
            const f = getFootprint(b);
            for (let dy = 0; dy < f.h; dy++) {
                for (let dx = 0; dx < f.w; dx++) occ.set(`${b.x + dx},${b.y + dy}`, b);
            }
        }
        return occ;
    }

    /** Building on tile (x, y) from this village's occupancy map or the world tile index. */
    _occupantAt(world, occ, x, y) {
        const own = occ.get(`${x},${y}`);
        if (own) return own;
        const t = world.getTile(x, y);
        if (t && t.buildingId != null) return world.buildingIndex?.get(t.buildingId) || { id: t.buildingId, type: null, multi: t.blocked };
        return null;
    }

    /**
     * Full placement rule for a new building of `type` anchored (top-left) at (ax, ay):
     * every footprint tile in bounds, dry land (not lava / burning), owned by this village, empty;
     * multi-tile buildings also keep a 1-tile lane to every other multi-tile footprint (so no door or
     * yard is ever walled in) and need a walkable step in front of the door.
     */
    canPlaceFootprint(world, type, ax, ay, opts = {}) {
        const f = footprintOfType(type);
        const occ = opts.occ || this._occupancyMap();
        const district = opts.district || this._getBuildingDistrict(type);
        const urbanR = opts.urbanR ?? this.getUrbanRadius();
        const ignoreId = opts.ignoreId ?? null;
        const requireZone = opts.requireZone !== false;
        let nearWater = false;
        for (let dy = 0; dy < f.h; dy++) {
            for (let dx = 0; dx < f.w; dx++) {
                const x = ax + dx;
                const y = ay + dy;
                const t = world.getTile(x, y);
                if (!t || t.isWater() || t.type === TileType.LAVA || t.isBurning) return false;
                if (requireZone && t.zoneOwner !== this.id) return false;
                const o = this._occupantAt(world, occ, x, y);
                if (o && o.id !== ignoreId) return false;
                if (district === 'farm' && (t.type === TileType.MOUNTAIN || t.type === TileType.SNOW)) return false;
                if (type === BuildingType.MINE && t.type === TileType.SAND) return false;
                if (opts.boulevards !== false && district !== 'waterfront') {
                    const rx = x - this.centerX;
                    const ry = y - this.centerY;
                    if ((rx === 0 || ry === 0) && Math.max(Math.abs(rx), Math.abs(ry)) <= urbanR) return false;
                }
                if (!nearWater && this._isAdjacentToWater(world, x, y)) nearWater = true;
            }
        }
        if (district === 'waterfront' && opts.needWater !== false && !nearWater) return false;
        if (f.w * f.h > 1) {
            // 1-tile lane around multi-tile footprints (1x1 props are walkable and may sit in lanes)
            for (let y = ay - 1; y <= ay + f.h; y++) {
                for (let x = ax - 1; x <= ax + f.w; x++) {
                    if (x >= ax && x < ax + f.w && y >= ay && y < ay + f.h) continue;
                    const o = this._occupantAt(world, occ, x, y);
                    if (!o || o.id === ignoreId) continue;
                    const of = o.type ? getFootprint(o) : null;
                    if (of ? of.w * of.h > 1 : o.multi) return false;
                }
            }
            const door = BUILDING_DEFS[type].door;
            const step = world.getTile(ax + door.dx, ay + f.h);
            if (!step || step.type === TileType.DEEP_WATER || step.type === TileType.LAVA) return false;
        }
        return true;
    }

    getPendingBlueprint() {
        for (let i = 0; i < this.buildings.length; i++) {
            const b = this.buildings[i];
            if (!b.constructed && !b.ruined) return b;
        }
        return null;
    }

    /**
     * Counts every building of a type, including unbuilt blueprints and ruins.
     * Use only to avoid planning duplicates; production must use countActive().
     */
    countBuildings(type) {
        let count = 0;
        for (const b of this.buildings) {
            if (b.type === type) count++;
        }
        return count;
    }

    /** Counts standing, functional buildings of a type (constructed and not ruined). */
    countActive(type) {
        let count = 0;
        for (const b of this.buildings) {
            if (b.type === type && b.constructed && !b.ruined) count++;
        }
        return count;
    }

    /** Returns list of iconic BuildingType IDs missing before advancing to next era. */
    getMissingBuildingsForNextTier() {
        if (this.techLevel >= MAX_TECH_TIER) return [];
        const has = (type, min = 1) => this.countActive(type) >= min;
        const next = this.techLevel + 1;
        const missing = [];
        if (next === 2) {
            if (!has(BuildingType.CAMPFIRE)) missing.push(BuildingType.CAMPFIRE);
            if (!has(BuildingType.SCOUT_POST)) missing.push(BuildingType.SCOUT_POST);
            if (!has(BuildingType.HOUSE, 2)) missing.push(BuildingType.HOUSE);
        } else if (next === 3) {
            if (!has(BuildingType.LIBRARY)) missing.push(BuildingType.LIBRARY);
            if (!has(BuildingType.MINE)) missing.push(BuildingType.MINE);
            if (!has(BuildingType.GRANARY)) missing.push(BuildingType.GRANARY);
            if (!has(BuildingType.BARRACKS)) missing.push(BuildingType.BARRACKS);
        } else if (next === 4) {
            if (!has(BuildingType.MARKET)) missing.push(BuildingType.MARKET);
            if (!has(BuildingType.SMITHY)) missing.push(BuildingType.SMITHY);
            if (!has(BuildingType.ACADEMY)) missing.push(BuildingType.ACADEMY);
            if (!has(BuildingType.WATCHTOWER)) missing.push(BuildingType.WATCHTOWER);
        } else if (next === 5) {
            if (!has(BuildingType.OBSERVATORY)) missing.push(BuildingType.OBSERVATORY);
            if (!has(BuildingType.WORKSHOP)) missing.push(BuildingType.WORKSHOP);
            if (!has(BuildingType.MONUMENT)) missing.push(BuildingType.MONUMENT);
            if (!has(BuildingType.TURRET)) missing.push(BuildingType.TURRET);
        } else if (next === 6) {
            if (!has(BuildingType.FOUNDRY)) missing.push(BuildingType.FOUNDRY);
            if (!has(BuildingType.POWER_PLANT)) missing.push(BuildingType.POWER_PLANT);
            if (!has(BuildingType.PORTAL)) missing.push(BuildingType.PORTAL);
            if (!has(BuildingType.HOSPITAL)) missing.push(BuildingType.HOSPITAL);
        }
        return missing;
    }

    /**
     * True if the village may raise `type` now: its era allows it, or it is one of the race's
     * signature buildings (RACE_CULTURE.earlyBuildings) unlocked an era or two early, e.g. human
     * windmills and markets, dwarven mines and smithies.
     */
    allowsBuilding(type) {
        if (isBuildingAllowedInTier(type, this.techLevel)) return true;
        const early = RACE_CULTURE[this.race]?.earlyBuildings?.[type];
        if (early == null || this.techLevel < early) return false;
        const rule = BUILDING_ERA_RULES[type];
        return !rule || rule.maxTier === null || this.techLevel <= rule.maxTier;
    }

    /**
     * True while the realm has reason to fortify: at war, under attack, or a rival / blood feud on
     * the books (the prepare_war decree).
     */
    feelsThreatened() {
        if (this.isAtWar() || this.activeDefense || this.bloodFeuds?.size > 0) return true;
        for (const tr of this.trust.values()) if (tr <= -25) return true;
        return false;
    }

    /** Chooses and places a new building blueprint using race-specific architecture style. */
    tryPlanBuilding(world) {
        const pendingCount = this.buildings.filter((b) => !b.constructed && !b.ruined).length;
        const maxPending = this.population >= 36 ? 4 : (this.population >= 16 ? 3 : (this.population >= 8 ? 2 : 1));
        if (pendingCount >= maxPending) return;

        const houses = this.countBuildings(BuildingType.HOUSE);
        const farms = this.countBuildings(BuildingType.FARM);
        const towers = this.countBuildings(BuildingType.WATCHTOWER);
        const mines = this.countBuildings(BuildingType.MINE);
        const temples = this.countBuildings(BuildingType.TEMPLE);
        const barracks = this.countBuildings(BuildingType.BARRACKS);
        const markets = this.countBuildings(BuildingType.MARKET);
        const workshops = this.countBuildings(BuildingType.WORKSHOP);
        const harbors = this.countBuildings(BuildingType.HARBOR);
        const fishingHuts = this.countBuildings(BuildingType.FISHING_HUT);
        const walls = this.countBuildings(BuildingType.WALL);
        const academies = this.countBuildings(BuildingType.ACADEMY);
        const wonders = this.countBuildings(BuildingType.WONDER);
        const campfires = this.countBuildings(BuildingType.CAMPFIRE);
        const libraries = this.countBuildings(BuildingType.LIBRARY);
        const monuments = this.countBuildings(BuildingType.MONUMENT);
        const portals = this.countBuildings(BuildingType.PORTAL);
        const corrals = this.countBuildings(BuildingType.CORRAL);
        const windmills = this.countBuildings(BuildingType.WINDMILL);
        const nurseries = this.countBuildings(BuildingType.NURSERY);
        const turrets = this.countBuildings(BuildingType.TURRET);
        const style = RACES[this.race]?.buildStyle || 'balanced';
        const culture = RACE_CULTURE[this.race] || null;
        const granaries = this.countBuildings(BuildingType.GRANARY);
        const woodHuts = this.countBuildings(BuildingType.WOOD_HUT);
        const smithies = this.countBuildings(BuildingType.SMITHY);

        // Stock reserved for the next era gate (its resources plus the gate buildings still to pay
        // for): other buildings may only spend what lies above it, so stone is not frittered away on
        // towers and walls while the tier stalls on it. Essentials and gate buildings ignore it.
        const gate = this.getGateNeeds();
        const eraMissing = gate.missing;
        const atWar = this.isAtWar();
        // Types that found no legal site recently are skipped for a few plans, so a farm that cannot go
        // on a mountain town's rock does not block every other building forever.
        const planSeq = (this._planSeq = (this._planSeq || 0) + 1);
        const canBuildNow = (bt, essential = false) => {
            if (!this.allowsBuilding(bt)) return false;
            if (this._noSiteUntil && (this._noSiteUntil[bt] || 0) > planSeq) return false;
            const d = BUILDING_DEFS[bt];
            if (!d || this.resources.wood < d.cost.wood || this.resources.stone < d.cost.stone) return false;
            if (essential || eraMissing.includes(bt)) return true;
            // At war, defences are never held back for the next era.
            if (atWar && DEFENSIVE_BUILDINGS.has(bt)) return true;
            const stoneLeft = this.resources.stone - d.cost.stone;
            const woodLeft = this.resources.wood - d.cost.wood;
            return (d.cost.stone <= 0 || stoneLeft >= gate.reserve.stone) && (d.cost.wood <= 0 || woodLeft >= gate.reserve.wood);
        };

        let desired = null;
        // 1. Essential housing & food first so population keeps growing cleanly
        if (this.population >= this.maxPop - 1 && houses < Math.max(4, Math.ceil(this.population / 2.5)) && canBuildNow(BuildingType.HOUSE, true)) {
            desired = BuildingType.HOUSE;
        } else if (farms < Math.max(1, Math.floor(this.population / (culture?.tradeFirst ? 4 : 5))) && canBuildNow(BuildingType.FARM, true)) {
            desired = BuildingType.FARM; // trade-first (human) towns keep a bigger farm base: food security
        }

        // 2. Era-advancement required buildings (NEVER blocked by higher-tier race buildings!)
        if (!desired && eraMissing.length > 0 && this.population >= 3) {
            for (const pick of eraMissing) {
                if (canBuildNow(pick)) {
                    desired = pick;
                    break;
                }
            }
        }

        // 3. Iconic race, eternal Corral ranching (all 4 races!) & late-game buildings (strictly gated by canBuildNow)
        const targetCorrals =
            this.race === 'orc' ? (this.population >= 16 ? 2 : 1) :
            (this.race === 'human' || this.race === 'dwarf') ? (this.population >= 22 ? 2 : (this.population >= 6 ? 1 : 0)) :
            (this.population >= 10 ? 1 : 0); // Elf forest sanctuary corral
        const hunterPosts = this.countBuildings(BuildingType.HUNTER_POST);
        if (!desired && this.activeDecree === 'maritime_venture' && harbors < 1 && this._hasCoastTile(world) && canBuildNow(BuildingType.HARBOR)) {
            desired = BuildingType.HARBOR; // the ruler has decreed a turn to the sea
        }
        if (!desired) {
            if (this.techLevel === 1 && campfires < 1 && canBuildNow(BuildingType.CAMPFIRE)) {
                desired = BuildingType.CAMPFIRE;
            } else if (corrals < targetCorrals && canBuildNow(BuildingType.CORRAL)) {
                desired = BuildingType.CORRAL;
            } else if (this.techLevel <= 2 && corrals === 0 && hunterPosts < 1 && this.population >= 4 && canBuildNow(BuildingType.HUNTER_POST)) {
                desired = BuildingType.HUNTER_POST;
            } else if (this.race === 'human' && windmills < Math.max(1, Math.floor(this.population / 16)) && canBuildNow(BuildingType.WINDMILL)) {
                desired = BuildingType.WINDMILL;
            } else if (culture?.tradeFirst && granaries < 1 && this.population >= 6 && canBuildNow(BuildingType.GRANARY)) {
                desired = BuildingType.GRANARY; // food security: a store against famine and siege
            } else if (culture?.tradeFirst && markets < 1 && this.population >= 6 && canBuildNow(BuildingType.MARKET)) {
                desired = BuildingType.MARKET; // trade first: caravans to every peaceful neighbour
            } else if (culture?.tradeFirst && this.feelsThreatened() && walls < Math.min(6, 2 + this.techLevel) && canBuildNow(BuildingType.WALL)) {
                desired = BuildingType.WALL; // threatened traders wall their town in
            } else if (culture?.tradeFirst && this.feelsThreatened() && towers < 2 && canBuildNow(BuildingType.WATCHTOWER)) {
                desired = BuildingType.WATCHTOWER;
            } else if (this.race === 'elf' && woodHuts < 1 && this.population >= 4 && canBuildNow(BuildingType.WOOD_HUT)) {
                desired = BuildingType.WOOD_HUT; // deadwood and windfall gatherers instead of the axe
            } else if (this.race === 'elf' && nurseries < 1 && canBuildNow(BuildingType.NURSERY)) {
                desired = BuildingType.NURSERY;
            } else if (culture?.miningCulture && mines < Math.max(1, Math.min(3, Math.floor(this.population / 6))) && this.population >= 4 && canBuildNow(BuildingType.MINE)) {
                desired = BuildingType.MINE; // dwarves sink shafts from the first age
            } else if (culture?.miningCulture && smithies < 1 && this.population >= 8 && canBuildNow(BuildingType.SMITHY)) {
                desired = BuildingType.SMITHY;
            } else if (culture?.miningCulture && this.feelsThreatened() && towers < 3 && canBuildNow(BuildingType.WATCHTOWER)) {
                desired = BuildingType.WATCHTOWER; // threatened holds raise stone towers from their quarries
            } else if (culture?.miningCulture && this.feelsThreatened() && walls < Math.min(4, 1 + this.techLevel) && canBuildNow(BuildingType.WALL)) {
                desired = BuildingType.WALL;
            } else if (this.race === 'dwarf' && turrets < 1 && canBuildNow(BuildingType.TURRET)) {
                desired = BuildingType.TURRET;
            } else if (turrets < 2 && canBuildNow(BuildingType.TURRET)) {
                desired = BuildingType.TURRET;
            } else if (portals < 1 && canBuildNow(BuildingType.PORTAL)) {
                desired = BuildingType.PORTAL;
            } else if (wonders < 1 && canBuildNow(BuildingType.WONDER)) {
                desired = BuildingType.WONDER;
            }
        }

        if (!desired) {
            // Coastal villages prioritize building a Fishing Hut (T1+) & Harbor (T2+) to exploit the sea!
            const isCoastal = this._hasCoastTile(world);
            if (isCoastal && fishingHuts < 1 && this.population >= 3) {
                desired = BuildingType.FISHING_HUT;
            } else if (isCoastal && harbors < 1 && this.techLevel >= 2 && this.population >= 5) {
                desired = BuildingType.HARBOR;
            } else if (style === 'nature') {
                // Forest keepers live on the wood's gifts (forage, game, nurseries) more than on cleared fields.
                if (farms < Math.max(2, Math.floor(this.population / (culture?.forestKeeper ? 5 : 3)))) desired = BuildingType.FARM;
                else if (this.population >= this.maxPop - 1 && houses < 9) desired = BuildingType.HOUSE;
                else if (temples < 1 && this.population >= 4) desired = BuildingType.TEMPLE;
                else if (academies < 1 && this.techLevel >= 3) desired = BuildingType.ACADEMY;
                else if (libraries < 1 && this.techLevel >= 2) desired = BuildingType.LIBRARY;
                else if (monuments < 1 && this.techLevel >= 3) desired = BuildingType.MONUMENT;
                else if (harbors < 1 && this.techLevel >= 2 && this._hasCoastTile(world)) desired = BuildingType.HARBOR;
                else if (workshops < 1 && this.techLevel >= 2) desired = BuildingType.WORKSHOP;
                else if (markets < 1 && this.population >= 6) desired = BuildingType.MARKET;
                else if (barracks < 1 && this.population >= 7) desired = BuildingType.BARRACKS;
                else if (walls < 2 && this.techLevel >= 3) desired = BuildingType.WALL;
                else if (towers < 2 && this.population >= 6) desired = BuildingType.WATCHTOWER;
                else if (houses < 8) desired = BuildingType.HOUSE;
            } else if (style === 'industry') {
                if (mines < 3 && this.resources.wood >= 10) desired = BuildingType.MINE;
                else if (workshops < 2 && this.techLevel >= 2) desired = BuildingType.WORKSHOP;
                else if (barracks < 1 && this.population >= 4) desired = BuildingType.BARRACKS;
                else if (walls < 3 && this.techLevel >= 3) desired = BuildingType.WALL;
                else if (towers < 3 && this.population >= 4) desired = BuildingType.WATCHTOWER;
                else if (academies < 1 && this.techLevel >= 3) desired = BuildingType.ACADEMY;
                else if (libraries < 1 && this.techLevel >= 2) desired = BuildingType.LIBRARY;
                else if (monuments < 1 && this.techLevel >= 3) desired = BuildingType.MONUMENT;
                else if (markets < 1 && this.population >= 5) desired = BuildingType.MARKET;
                else if (temples < 1 && this.population >= 7) desired = BuildingType.TEMPLE;
                else if (farms < 1) desired = BuildingType.FARM;
                else if (houses < 7) desired = BuildingType.HOUSE;
            } else if (style === 'war') {
                if (towers < 3 && this.population >= 3) desired = BuildingType.WATCHTOWER;
                else if (barracks < 2 && this.population >= 4) desired = BuildingType.BARRACKS;
                else if (workshops < 1 && this.techLevel >= 2) desired = BuildingType.WORKSHOP;
                else if (walls < 3 && this.techLevel >= 3) desired = BuildingType.WALL;
                else if (temples < 1 && this.population >= 5) desired = BuildingType.TEMPLE;
                else if (academies < 1 && this.techLevel >= 3) desired = BuildingType.ACADEMY;
                else if (libraries < 1 && this.techLevel >= 2) desired = BuildingType.LIBRARY;
                else if (monuments < 1 && this.techLevel >= 3) desired = BuildingType.MONUMENT;
                else if (harbors < 1 && this.techLevel >= 2 && this._hasCoastTile(world)) desired = BuildingType.HARBOR;
                else if (houses < 8 && this.population >= this.maxPop - 2) desired = BuildingType.HOUSE;
                else if (markets < 1 && this.population >= 6) desired = BuildingType.MARKET;
                else if (farms < 1) desired = BuildingType.FARM;
                else if (mines < 1) desired = BuildingType.MINE;
            } else {
                if (farms < Math.max(1, Math.floor(this.population / 4))) desired = BuildingType.FARM;
                else if (this.population >= this.maxPop - 1 && houses < 8) desired = BuildingType.HOUSE;
                else if (workshops < 1 && this.techLevel >= 2) desired = BuildingType.WORKSHOP;
                else if (harbors < 1 && this.techLevel >= 2 && this._hasCoastTile(world)) desired = BuildingType.HARBOR;
                else if (markets < 1 && this.population >= 4) desired = BuildingType.MARKET;
                else if (mines < 2 && this.resources.wood >= 10) desired = BuildingType.MINE;
                else if (barracks < 1 && this.population >= 5) desired = BuildingType.BARRACKS;
                else if (academies < 1 && this.techLevel >= 3) desired = BuildingType.ACADEMY;
                else if (libraries < 1 && this.techLevel >= 2) desired = BuildingType.LIBRARY;
                else if (monuments < 1 && this.techLevel >= 3) desired = BuildingType.MONUMENT;
                else if (temples < 1 && this.population >= 6) desired = BuildingType.TEMPLE;
                else if (walls < 2 && this.techLevel >= 3) desired = BuildingType.WALL;
                else if (towers < 2 && this.population >= 5) desired = BuildingType.WATCHTOWER;
                else if (houses < 7) desired = BuildingType.HOUSE;
            }
        }

        // v21.0: Guard fallback legacy picks so an ineligible building NEVER blocks the 90-building pool below!
        // (Step-1 essentials keep their reserve exemption.)
        const essentialPick = desired === BuildingType.HOUSE || desired === BuildingType.FARM;
        if (desired && !canBuildNow(desired, essentialPick)) {
            desired = null;
        }

        if (!desired) {
            // v18.0: Unlock ALL 90 era-eligible functional buildings so AI naturally constructs T1-T6 diversity!
            const eligible = Object.values(BuildingType).filter((bt) => {
                if (bt === BuildingType.BRIDGE || bt === BuildingType.TOWN_HALL) return false;
                if (!this.allowsBuilding(bt)) return false;
                if ((bt === BuildingType.HARBOR || bt === BuildingType.FISHING_HUT || bt === BuildingType.SHIPYARD || bt === BuildingType.DOCKYARD || bt === BuildingType.GRAND_PIER) && !this._hasCoastTile(world)) return false;
                if (!canBuildNow(bt)) return false;
                return this.countBuildings(bt) < (bt === BuildingType.HOUSE ? 8 : 1);
            });
            if (eligible.length > 0) {
                const currentTier = eligible.filter((bt) => (BUILDING_ERA_RULES[bt]?.minTier ?? 1) === this.techLevel);
                const pool = currentTier.length > 0 ? currentTier : eligible;
                desired = pool[Math.floor(simRandom() * pool.length)];
            }
        }

        if (!desired) return;
        // Enforce era-exclusive minTier / maxTier building eligibility!
        if (!this.allowsBuilding(desired)) {
            const rule = BUILDING_ERA_RULES[desired];
            if (rule?.upgradesTo && isBuildingAllowedInTier(rule.upgradesTo, this.techLevel)) {
                desired = rule.upgradesTo;
            } else {
                return;
            }
        }
        const def = BUILDING_DEFS[desired];
        if (!def || this.resources.wood < def.cost.wood || this.resources.stone < def.cost.stone) return;

        // v22.0 Master Urban Grid: dynamic urbanRadius + road-first city blocks!
        // Candidates are footprint anchors (top-left tiles); the whole footprint must pass canPlaceFootprint.
        const district = this._getBuildingDistrict(desired);
        const urbanR = this.getUrbanRadius();
        const allTiles = Array.from(this.tiles);
        const coreTiles = (district === 'defense' || district === 'waterfront')
            ? allTiles
            : allTiles.filter((k) => {
                const [tx, ty] = k.split(',').map(Number);
                return Math.abs(tx - this.centerX) <= urbanR && Math.abs(ty - this.centerY) <= urbanR;
            });
        const candidates = coreTiles.length >= 16 ? coreTiles : allTiles;
        const occ = this._occupancyMap();
        const placeOpts = { occ, district, urbanR };
        let bestTile = null;
        let bestScore = -Infinity;
        const keeper = Boolean(culture?.forestKeeper);
        const searchSites = (pool) => {
            const maxTry = Math.min(pool.length, 128);
            for (let attempt = 0; attempt < maxTry; attempt++) {
                const [tx, ty] = pool[Math.floor(simRandom() * pool.length)].split(',').map(Number);
                if (!this.canPlaceFootprint(world, desired, tx, ty, placeOpts)) continue;
                const score = this._scoreUrbanTile(world, tx, ty, desired, district, urbanR, occ);
                if (score > bestScore) {
                    bestScore = score;
                    bestTile = { x: tx, y: ty };
                }
            }
        };
        searchSites(candidates);
        // The core is all rock / built up (a mountain hold's farms), or a forest keeper found only
        // wooded sites in it: look over the whole territory.
        if (candidates !== allTiles && (!bestTile || (keeper && this._forestUnder(world, desired, bestTile.x, bestTile.y) > 0))) searchSites(allTiles);
        // Forest keepers fell trees only for homes, fields and what the next era needs; anything
        // else waits for a glade.
        if (bestTile && keeper && desired !== BuildingType.HOUSE && desired !== BuildingType.FARM && !eraMissing.includes(desired) && this._forestUnder(world, desired, bestTile.x, bestTile.y) > 0) bestTile = null;
        if (!bestTile) {
            (this._noSiteUntil ||= {})[desired] = planSeq + NO_SITE_RETRY_PLANS;
            return;
        }
        this.resources.wood -= def.cost.wood;
        this.resources.stone -= def.cost.stone;
        const fp = footprintOfType(desired);
        const paveTier = this.techLevel >= 5 ? 3 : this.techLevel >= 3 ? 2 : 1;
        // Step 1 & 2: Clear every footprint tile & lay a paved foundation before constructing
        for (let dy = 0; dy < fp.h; dy++) {
            for (let dx = 0; dx < fp.w; dx++) {
                const bt = world.getTile(bestTile.x + dx, bestTile.y + dy);
                if (!bt) continue;
                bt.cleared = true;
                if (bt.type === TileType.FOREST) {
                    bt.type = TileType.GRASS;
                    this.resources.wood += 2;
                    if (keeper) this.treeDebt = (this.treeDebt || 0) + 1; // a tree felled is a tree owed
                }
                if (bt.isLand()) bt.paved = Math.max(bt.paved || 0, paveTier);
                world.markDirty(bt);
            }
        }
        const bp = new Building(desired, bestTile.x, bestTile.y, this.id, false);
        const door = buildingDoorTile(bp);
        // Paved street from the door's front step back to the Town Hall
        this.pavePathToTownHall(door.x, fp.w * fp.h > 1 ? door.y + 1 : door.y, world, paveTier);
        this.buildings.push(bp);
        occupyFootprint(world, bp);
        if (desired === BuildingType.HARBOR || desired === BuildingType.FISHING_HUT) {
            this.hasBoats = true;
        }
    }

    /** Ore deposit tiles and bare mountain rock within two tiles of a w x h footprint at (ax, ay). */
    _countVeins(world, ax, ay, w, h) {
        let ore = 0;
        let rock = 0;
        for (let y = ay - 2; y < ay + h + 2; y++) {
            for (let x = ax - 2; x < ax + w + 2; x++) {
                const t = world.getTile(x, y);
                if (!t) continue;
                if (t.resource === 'iron' || t.resource === 'gold' || t.resource === 'crystal') ore++;
                else if (t.type === TileType.MOUNTAIN) rock++;
            }
        }
        return { ore, rock };
    }

    /**
     * Ore veins a mine works: the iron / gold / crystal deposit tiles within two tiles of its
     * footprint (cached ~10 s of village time), nearest first.
     */
    mineVeins(world, mine, now = 0) {
        const c = mine._veins;
        if (c && now - c.at < SURVEY_SECONDS) return c;
        const f = getFootprint(mine);
        const out = { at: now, tiles: [], kinds: {} };
        for (let y = mine.y - 2; y < mine.y + f.h + 2; y++) {
            for (let x = mine.x - 2; x < mine.x + f.w + 2; x++) {
                const t = world.getTile(x, y);
                if (!t || !(t.resource === 'iron' || t.resource === 'gold' || t.resource === 'crystal')) continue;
                out.tiles.push(t);
                out.kinds[t.resource] = (out.kinds[t.resource] || 0) + 1;
            }
        }
        mine._veins = out;
        return out;
    }

    /** The ore kind a mine should be worked for: what its veins hold that the village has least of. */
    mineVeinKind(world, mine, now = 0) {
        const v = this.mineVeins(world, mine, now);
        let best = null;
        for (const k of ORE_KINDS) {
            if (!v.kinds[k]) continue;
            if (!best || (this.resources[k] || 0) < (this.resources[best] || 0)) best = k;
        }
        return best;
    }

    /**
     * Takes one unit of `kind` out of a mine's veins: every third unit wears the deposit down
     * (world.consumeResource), so a vein lasts a while but does run dry. False if no such vein.
     */
    drawFromVein(world, mine, kind, now = 0) {
        const v = this.mineVeins(world, mine, now);
        const tile = v.tiles.find((t) => t.resource === kind);
        if (!tile) return false;
        mine.veinWork = (mine.veinWork || 0) + 1;
        if (mine.veinWork % 3 === 0) {
            world.consumeResource(tile);
            if (tile.resource !== kind) mine._veins = null;
        }
        return true;
    }

    /**
     * Passive output of the village's mines each tick: stone from the shafts and, where a mine
     * sits on ore, iron / gold / crystal out of its veins. Rates scale with the race's gatherSpeed
     * (dwarves dig fastest). Returns what was produced.
     */
    runMines(world, dt, now = 0) {
        const out = { stone: 0, iron: 0, gold: 0, crystal: 0 };
        let mines = 0;
        const rate = RACES[this.race]?.gatherSpeed ?? 1;
        for (const b of this.buildings) {
            if (b.type !== BuildingType.MINE || !b.constructed || b.ruined) continue;
            mines++;
            const veins = this.mineVeins(world, b, now);
            if (veins.tiles.length === 0) continue;
            if (simRandom() < dt * 0.05 * rate * Math.min(3, veins.tiles.length)) {
                const kind = this.mineVeinKind(world, b, now);
                if (kind && this.drawFromVein(world, b, kind, now)) out[kind]++;
            }
        }
        if (mines > 0 && simRandom() < dt * 0.45 * Math.min(1.5, rate)) out.stone++;
        for (const k of Object.keys(out)) this.resources[k] = (this.resources[k] || 0) + out[k];
        return out;
    }

    _getBuildingDistrict(type) {
        if (
            type === BuildingType.FISHING_HUT || type === BuildingType.HARBOR ||
            type === BuildingType.DOCKYARD || type === BuildingType.SHIPYARD ||
            type === BuildingType.GRAND_PIER || type === BuildingType.LIGHTHOUSE ||
            type === BuildingType.SEA_FORTRESS || type === BuildingType.MYTHIC_SHIPYARD ||
            type === BuildingType.LEVIATHAN_GATE
        ) return 'waterfront';
        if (
            type === BuildingType.WALL || type === BuildingType.WATCHTOWER ||
            type === BuildingType.TURRET || type === BuildingType.BARRACKS ||
            type === BuildingType.KEEP || type === BuildingType.ARCHERY_RANGE ||
            type === BuildingType.PRISM_WALL || type === BuildingType.SHIELD_DOME ||
            type === BuildingType.SKY_CITADEL
        ) return 'defense';
        if (
            type === BuildingType.FARM || type === BuildingType.WINDMILL ||
            type === BuildingType.GRANARY || type === BuildingType.CORRAL ||
            type === BuildingType.BOTANICAL_GARDEN || type === BuildingType.GREENHOUSE ||
            type === BuildingType.NURSERY || type === BuildingType.HUNTER_POST ||
            type === BuildingType.HERB_GARDEN
        ) return 'farm';
        if (
            type === BuildingType.MINE || type === BuildingType.QUARRY ||
            type === BuildingType.SMITHY || type === BuildingType.KILN ||
            type === BuildingType.WORKSHOP || type === BuildingType.FOUNDRY ||
            type === BuildingType.IRONWORKS || type === BuildingType.CANNON_FOUNDRY ||
            type === BuildingType.POWER_PLANT || type === BuildingType.AETHER_FORGE ||
            type === BuildingType.STEAM_MILL || type === BuildingType.WOOD_HUT ||
            type === BuildingType.STORAGE_PIT || type === BuildingType.TANNERY
        ) return 'industrial';
        if (
            type === BuildingType.HOUSE || type === BuildingType.TAVERN ||
            type === BuildingType.BAKERY || type === BuildingType.WELL ||
            type === BuildingType.APOTHECARY || type === BuildingType.HOSPITAL ||
            type === BuildingType.STABLES || type === BuildingType.HEALING_SANCTUARY
        ) return 'residential';
        return 'civic';
    }

    /** True if (dx, dy) lies on the city's planned hierarchical street grid (Boulevards, Ring Roads 5/11/17, or 2xN Block Lanes). */
    _isPlannedRoad(dx, dy, urbanR = 12) {
        const ax = Math.abs(dx);
        const ay = Math.abs(dy);
        const cheb = Math.max(ax, ay);
        if (cheb === 0) return false;
        if ((dx === 0 || dy === 0) && cheb <= urbanR) return true; // Grand Cross Boulevards
        if (cheb === 5 || cheb === 11 || cheb === 17) return true; // Concentric Ring Roads
        if (cheb <= Math.round(urbanR * 0.72) && (ax % 3 === 0 || ay % 3 === 0)) return true; // City Block Side Lanes
        return false;
    }

    /**
     * Scores a footprint anchored (top-left) at (tx, ty) using human-like Master Urban Architecture
     * (Road-First City Blocks, Quadrants, Curtain Walls & Service Hubs). Geometry is measured from the
     * footprint centre; "adjacent" buildings are those across the 1-tile lane (ring distance <= 2).
     */
    _scoreUrbanTile(world, tx, ty, desired, district, urbanR = this.getUrbanRadius(), occ = null) {
        const f = footprintOfType(desired);
        occ = occ || this._occupancyMap();
        const fcx = tx + (f.w - 1) * 0.5;
        const fcy = ty + (f.h - 1) * 0.5;
        const dx = fcx - this.centerX;
        const dy = fcy - this.centerY;
        const r = Math.hypot(dx, dy);
        let score = 10 + simRandom() * 0.35;

        // Planned streets under / around the footprint
        let roadTiles = 0;
        for (let oy = 0; oy < f.h; oy++) {
            for (let ox = 0; ox < f.w; ox++) {
                if (this._isPlannedRoad(tx + ox - this.centerX, ty + oy - this.centerY, urbanR)) roadTiles++;
            }
        }
        let roadAdjacent = false;
        const ring1 = [];
        for (let y = ty - 1; y <= ty + f.h; y++) {
            for (let x = tx - 1; x <= tx + f.w; x++) {
                if (x >= tx && x < tx + f.w && y >= ty && y < ty + f.h) continue;
                const edge = (x >= tx && x < tx + f.w) || (y >= ty && y < ty + f.h); // orthogonal ring
                if (edge && !roadAdjacent && this._isPlannedRoad(x - this.centerX, y - this.centerY, urbanR)) roadAdjacent = true;
                const t = world.getTile(x, y);
                if (t) ring1.push(t);
            }
        }
        // Neighbouring buildings across the lane (ring distance 1..2)
        const near = new Set();
        for (let y = ty - 2; y <= ty + f.h + 1; y++) {
            for (let x = tx - 2; x <= tx + f.w + 1; x++) {
                if (x >= tx && x < tx + f.w && y >= ty && y < ty + f.h) continue;
                const b = occ.get(`${x},${y}`);
                if (b) near.add(b);
            }
        }
        let sameDistrictAdj = 0;
        let horizSameAdj = 0;
        let houseAdj = false;
        let industrialAdj = false;
        let wallAdj = 0;
        for (const b of near) {
            const bd = this._getBuildingDistrict(b.type);
            if (bd === district) {
                sameDistrictAdj++;
                const bf = getFootprint(b);
                if (b.y <= ty + f.h - 1 && b.y + bf.h - 1 >= ty) horizSameAdj++; // shares rows: terraced street
            }
            if (b.type === BuildingType.HOUSE) houseAdj = true;
            if (bd === 'industrial') industrialAdj = true;
            if (b.type === BuildingType.WALL || b.type === BuildingType.PRISM_WALL) wallAdj++;
        }

        // Road-First Rule: never block planned streets (except perimeter curtain walls); reward street frontage!
        if (roadTiles > 0 && district !== 'defense' && district !== 'waterfront') score -= 9.5 * (roadTiles / (f.w * f.h));
        if (roadAdjacent && district !== 'farm') score += 5.5;

        if (district === 'civic') {
            score -= Math.abs(r - 4.5) * 1.9;
            if (Math.abs(dx) <= 2 + f.w * 0.5 || Math.abs(dy) <= 2 + f.h * 0.5) score += 4.0; // Fronting Grand Piazza!
        } else if (district === 'residential') {
            const targetResR = Math.min(urbanR * 0.58, 6.0 + Math.floor(this.buildings.length / 12));
            score -= Math.abs(r - targetResR) * 1.1;
            if (roadTiles === 0) score += 4.5; // Inside a clean city block!
            if (horizSameAdj > 0) score += 4.2; // Snap neatly into terraced row!
            // Service buildings (Well/Bakery/Tavern/Hospital) prefer central spots near houses
            const isService = desired === BuildingType.WELL || desired === BuildingType.BAKERY || desired === BuildingType.TAVERN || desired === BuildingType.HOSPITAL;
            if (isService && houseAdj) score += 4.0;
            if (industrialAdj) score -= 5.0;
        } else if (district === 'farm') {
            const targetFarmR = Math.max(8.0, urbanR * 0.72);
            score -= Math.abs(r - targetFarmR) * 1.0;
            score += sameDistrictAdj * 5.5; // Large contiguous agricultural estates!
            if (dx >= 0 && dy >= 0) score += 1.8; // Gentle quadrant cohesion
            if (houseAdj) score -= 4.5;
        } else if (district === 'industrial') {
            const targetIndR = Math.max(7.5, urbanR * 0.65);
            score -= Math.abs(r - targetIndR) * 1.0;
            score += sameDistrictAdj * 4.0;
            const nearRock = ring1.some((t) => t.type === TileType.MOUNTAIN || t.resource === 'iron' || t.resource === 'gold');
            if (nearRock) score += 4.5;
            if (houseAdj) score -= 5.0; // Buffer industry away from homes!
        } else if (district === 'waterfront') {
            score += sameDistrictAdj * 4.0 - r * 0.35;
        } else if (district === 'defense') {
            const targetDefR = Math.max(9.0, urbanR * 0.88);
            score -= Math.abs(r - targetDefR) * 1.0;
            const isBorder = ring1.some((t) => t.isLand() && t.zoneOwner !== this.id);
            if (isBorder) score += 6.0;
            // Continuous straight Curtain Walls (+7.0 collinear wall chaining!) & Gatehouse Watchtowers flanking Boulevards
            if (desired === BuildingType.WALL || desired === BuildingType.PRISM_WALL) {
                if (wallAdj === 1) score += 7.0;
            } else if (Math.abs(dx) <= f.w * 0.5 + 1 || Math.abs(dy) <= f.h * 0.5 + 1) {
                score += 4.0; // Gatehouse tower/keep flanking the main boulevard gate!
            }
        }

        // Mines go where the ore is: deposits within two tiles of the footprint, then bare rock.
        if (desired === BuildingType.MINE || desired === BuildingType.QUARRY) {
            const veins = this._countVeins(world, tx, ty, f.w, f.h);
            const k = RACE_CULTURE[this.race]?.miningCulture ? 1.5 : 1;
            score += k * (Math.min(15, veins.ore * 5) + Math.min(6, veins.rock * 0.8));
        }

        // Race-specific architectural layout flavor
        if (this.race === 'human' && roadAdjacent) score += 1.8;
        else if (RACE_CULTURE[this.race]?.forestKeeper) {
            // Elves build in the glades between the trees, never on them.
            const forestUnder = this._forestUnder(world, desired, tx, ty);
            score -= forestUnder * 7;
            if (forestUnder === 0 && ring1.some((t) => t.type === TileType.FOREST)) score += 2.2;
        } else if (this.race === 'dwarf' && world.getTile(tx, ty)?.type === TileType.MOUNTAIN) score += 2.6;
        else if (this.race === 'orc' && Math.abs(r - Math.max(6.0, urbanR * 0.45)) < 1.8) score += 1.6;

        return score;
    }

    /** Forest tiles under a `type` footprint anchored at (tx, ty). */
    _forestUnder(world, type, tx, ty) {
        const f = footprintOfType(type);
        let n = 0;
        for (let oy = 0; oy < f.h; oy++) {
            for (let ox = 0; ox < f.w; ox++) if (world.getTile(tx + ox, ty + oy)?.type === TileType.FOREST) n++;
        }
        return n;
    }

    /** 5-Tier diplomacy helpers keyed by other kingdomId. */
    getTrust(otherKingdomId) {
        if (otherKingdomId === this.kingdomId) return 100;
        return this.trust.get(otherKingdomId) ?? 0;
    }

    adjustTrust(otherKingdomId, delta) {
        if (otherKingdomId === this.kingdomId) return 100;
        const next = Math.max(-100, Math.min(100, this.getTrust(otherKingdomId) + delta));
        this.trust.set(otherKingdomId, next);
        return next;
    }

    getRelationTier(otherKingdomId) {
        if (otherKingdomId === this.kingdomId) return 'allied';
        return trustTier(this.getTrust(otherKingdomId));
    }

    /** Checks if any bridge or stilt tile already exists near a proposed crossing span (prevents parallel lake spam!). */
    _hasParallelBridgeNear(world, span, dx, dy) {
        const px = -dy;
        const py = dx;
        for (const wt of span) {
            if (wt.hasStilts || this.getBuildingAt(wt.x, wt.y)?.type === BuildingType.BRIDGE) return true;
            for (let off = -6; off <= 6; off++) {
                if (off === 0) continue;
                const nt = world.getTile(wt.x + px * off, wt.y + py * off);
                if (!nt) continue;
                if (nt.hasStilts || this.getBuildingAt(nt.x, nt.y)?.type === BuildingType.BRIDGE) return true;
            }
        }
        return false;
    }

    /** Smart Bridge Builder: builds a SINGLE clean straight crossing across narrow 1..5 tile shallow straits (1..7 for Dwarves!). */
    tryBuildSmartBridge(world) {
        const existingBridges = this.countBuildings(BuildingType.BRIDGE);
        const maxBridgeTiles = Math.min(16, 5 + Math.floor(this.population / 4));
        if (existingBridges >= maxBridgeTiles) return 0;
        if (this.resources.wood < 12) return 0;

        const maxSpan = this.race === 'dwarf' ? 7 : 5;
        const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
        const sample = Array.from(this.tiles);
        for (let i = 0; i < Math.min(sample.length, 24); i++) {
            const [sx, sy] = sample[Math.floor(simRandom() * sample.length)].split(',').map(Number);
            const st = world.getTile(sx, sy);
            if (!st || !st.isLand()) continue;
            for (const [dx, dy] of dirs) {
                const span = [];
                for (let step = 1; step <= maxSpan + 1; step++) {
                    const nt = world.getTile(sx + dx * step, sy + dy * step);
                    if (!nt) break;
                    if (nt.type === TileType.SHALLOW_WATER) {
                        span.push(nt);
                    } else if (nt.isLand() && span.length >= 1 && span.length <= maxSpan) {
                        // Cost & anti-spam guards: never stack parallel bridges across the same lake!
                        if (existingBridges + span.length > maxBridgeTiles) break;
                        if (this.resources.wood < span.length * 2 + 4) break;
                        if (this._hasParallelBridgeNear(world, span, dx, dy)) break;
                        let built = 0;
                        for (const wt of span) {
                            wt.hasStilts = true;
                            world.markDirty(wt);
                            if (!this.getBuildingAt(wt.x, wt.y) && wt.buildingId == null) {
                                const span = new Building(BuildingType.BRIDGE, wt.x, wt.y, this.id, true);
                                this.buildings.push(span);
                                occupyFootprint(world, span);
                            }
                            built++;
                        }
                        this.resources.wood = Math.max(0, this.resources.wood - built * 2);
                        if (built > 0) return built;
                        break;
                    } else {
                        break;
                    }
                }
            }
        }
        return 0;
    }

    /**
     * Whether each of the 7 decrees applies to this town now (the old fixed chain's tests), as lazy
     * checks: a beast at the gates, famine, war, a rival (trust <= -25), buildings missing for the next
     * tier or a full town, a coast without a harbour; a golden age always applies.
     */
    _decreeApplies(world, ai = null) {
        return {
            crisis_defense: () => (ai ? Boolean(ai.findNearestPredator?.({ id: -1, race: this.race, x: this.centerX + 0.5, y: this.centerY + 0.5 }, 10)) : false),
            survive_famine: () => this.resources.food < Math.max(12, this.population * 2.5),
            total_war: () => this.isAtWar(),
            prepare_war: () => {
                for (const tr of this.trust.values()) if (tr <= -25) return true;
                return false;
            },
            expand_realm: () => this.getMissingBuildingsForNextTier().length > 0 || this.population >= this.maxPop - 1,
            maritime_venture: () => this._hasCoastTile(world) && this.countBuildings(BuildingType.HARBOR) === 0,
            golden_renaissance: () => true,
        };
    }

    /** The decree the old fixed chain issues now: the first applicable one in the government's order. */
    fixedChainDecree(world, ai = null) {
        return fixedChainPick(this._decreeApplies(world, ai), this.government);
    }

    /**
     * Needs of the 7 decrees for this town (decreeNeeds in council.js): its food against the famine
     * line, a beast at the gates, war and the realm's worst war margin, its worst rival, buildings
     * missing or a full town, a coast without a harbour, stability, unrest and a low treasury.
     */
    decreeNeeds(world, ai = null) {
        const applies = this._decreeApplies(world, ai);
        let minTrust = 0;
        for (const tr of this.trust.values()) if (tr < minTrust) minTrust = tr;
        const era = Math.max(1, Math.min(6, Math.round(this.techLevel ?? 1)));
        const atWar = this.isAtWar();
        return decreeNeeds({
            predator: applies.crisis_defense(),
            foodRatio: this.resources.food / Math.max(12, this.population * 2.5),
            atWar,
            warMargin: atWar && ai?._kingdomWarMargin ? ai._kingdomWarMargin(this.kingdomId) : 0,
            minTrust,
            missing: this.getMissingBuildingsForNextTier().length > 0,
            crowd: this.population / Math.max(1, this.maxPop - 1),
            coastNoHarbour: this.countBuildings(BuildingType.HARBOR) === 0 && this._hasCoastTile(world),
            stability: this.stability ?? 75,
            unrest: this.unrest ?? 0,
            treasuryLow: Boolean(this.unpaidArmy) || (this.treasury ?? 0) < 0.5 * TREASURY_RESERVE * ERA_PRODUCTIVITY[era],
        });
    }

    /**
     * Evaluates kingdom state and issues the reigning King's active royal decree. Below the fourth era
     * (of the kingdom) the fixed chain: the applicable decree the government weighs highest (see
     * decreeWeights in statecraft.js), emergencies first under every government. From the fourth era
     * the council's scored option set: each decree's need times the government's weight (council.js);
     * from the fifth the decree the kingdom council chose for the realm is pulled up (COUNCIL_PULL).
     * Each decree sets its tax; an army the treasury could not pay pushes the tax up a step (never in
     * a famine).
     */
    evaluateDecree(world, ai = null) {
        const era = ai?._kingdomEra ? ai._kingdomEra(this.kingdomId) : (this.techLevel ?? 1);
        let decree;
        if (era >= COUNCIL_ERA) {
            const arm = era >= BANDIT_ERA ? (ai?._councilArm?.(this.kingdomId) ?? null) : null;
            decree = pickScored(scoreDecrees(this.decreeNeeds(world, ai), decreeWeights(this.government), arm));
        } else {
            decree = this.fixedChainDecree(world, ai);
        }
        this.activeDecree = decree;
        this.taxRate = DECREE_TAX[decree];
        if (this.unpaidArmy && decree !== 'survive_famine' && this.taxRate !== 'high') this.taxRate = this.taxRate === 'low' ? 'normal' : 'high';
        return this.activeDecree;
    }

    /**
     * Wild (non-corraled) meat-bearing animals within radius tiles of this village that may be hunted
     * (species above its wildlife minimum, see AISystem.isHuntableGame).
     */
    getWildGame(ai, radius = 24) {
        if (!ai || !Array.isArray(ai.entities)) return [];
        const out = [];
        for (let i = 0; i < ai.entities.length; i++) {
            const e = ai.entities[i];
            if (!e.isAlive() || e.corralId !== null) continue;
            if ((RACES[e.race]?.meatYield ?? 0) <= 0) continue;
            if (ai.isHuntableGame && !ai.isHuntableGame(e)) continue;
            if (Math.hypot(e.x - (this.centerX + 0.5), e.y - (this.centerY + 0.5)) <= radius) {
                out.push(e);
            }
        }
        return out;
    }

    /**
     * Rebuilds the village's concrete priority-sorted Task Board (no duplicate dogpiling!). Jobs are
     * collected, sorted by priority and the top 24 kept. Besides construction, food and forestry it
     * issues: firefighting at burning tiles in and around town, healing for wounded / infected
     * members, and mining / quarrying for whatever blocks the next era gate (stone, iron, gold...).
     */
    refreshTaskBoard(world, ai = null) {
        const sim = ai && typeof ai.getEntity === 'function' ? ai : null;
        const jobs = [];
        const addJob = (kind, x, y, priority, buildingId = null, targetEntityId = null, extra = null) => {
            const j = { id: this._nextJobId++, kind, x, y, priority, assigneeId: null, buildingId, targetEntityId };
            if (extra) Object.assign(j, extra);
            jobs.push(j);
        };
        const d = this.activeDecree;
        const now = sim ? sim.aiTick * 0.05 : 0;

        // 0. Fire in town: firefighters beat out / douse burning tiles nearest the buildings first.
        if (world.burningTiles?.size > 0) {
            const urbanR = this.getUrbanRadius() + 3;
            const fires = [];
            let seen = 0;
            for (const t of world.burningTiles) {
                if (++seen > 600) break;
                const dd = Math.hypot(t.x - this.centerX, t.y - this.centerY);
                if (dd > urbanR) continue;
                const nearBld = t.buildingId != null || t.paved > 0;
                fires.push({ t, score: dd - (nearBld ? 6 : 0) });
            }
            fires.sort((a, b) => a.score - b.score);
            for (const f of fires.slice(0, 5)) {
                const nearBld = f.t.buildingId != null || f.t.paved > 0;
                addJob('firefight', f.t.x + 0.5, f.t.y + 0.5, nearBld ? 99 : 91);
            }
        }

        // 1. Blueprint construction & rebuilding burned ruins (highest during expand_realm)
        for (const b of this.buildings) {
            const door = buildingDoorPoint(b);
            if (b.ruined) {
                addJob('rebuild_ruin', door.x, door.y, 86, b.id);
            } else if (!b.constructed) {
                addJob('build', door.x, door.y, d === 'expand_realm' ? 94 : 74);
            }
        }
        // 2. Sustainable Forestry: if forest reserve < 14 trees, STOP cutting & issue replant_tree jobs!
        const scanR = Math.min(24, this.getUrbanRadius());
        const forestReserve = this.getForestReserveCount(world);
        const gate = this.getGateNeeds(sim ? sim.aiTick : null);
        const culture = RACE_CULTURE[this.race] || null;
        const keeper = Boolean(culture?.forestKeeper);
        // Forest keepers (elves) hold a bigger reserve and keep planting while they harvest: their
        // woodcutters only take from trees with wood to spare (resourceAmount >= 2), never fell one.
        if (keeper && (this.resources.wood < 40 || gate.short.wood)) {
            const survey = this.getResourceSurvey(world, now);
            const woodPrio = this.resources.wood < 18 || gate.short.wood ? 96 : 82;
            let n = 0;
            for (const t of survey.forest) {
                if (n >= 4) break;
                if ((world.getTile(t.x, t.y)?.resourceAmount ?? 0) < 2) continue;
                addJob('chop_wood', t.x + 0.5, t.y + 0.5, woodPrio);
                n++;
            }
        }
        // Keepers also pay back every tree their buildings displaced (treeDebt).
        if (forestReserve < (keeper ? 28 : 14) || (keeper && this.treeDebt > 0)) {
            let plantJobs = 0;
            for (const key of this.tiles) {
                if (plantJobs >= 3) break;
                const [tx, ty] = key.split(',').map(Number);
                const t = world.getTile(tx, ty);
                if (!t || t.type !== TileType.GRASS || t.cleared || t.paved || this.getBuildingAt(tx, ty)) continue;
                if (Math.hypot(tx - this.centerX, ty - this.centerY) < Math.max(4, scanR * 0.5)) continue;
                addJob('replant_tree', tx + 0.5, ty + 0.5, 92);
                plantJobs++;
            }
            // The village's own woods are protected, but a town short of wood still fells beyond its border.
            if (!keeper && (this.resources.wood < 18 || gate.short.wood)) {
                const survey = this.getResourceSurvey(world, now);
                for (const t of survey.wildForest.slice(0, 3)) addJob('chop_wood', t.x + 0.5, t.y + 0.5, 84);
            }
            // A keeper whose own land is all wood already pays its tree debt on the open grass
            // nearest the town (unclaimed or its own), nearest first.
            if (keeper && plantJobs === 0 && this.treeDebt > 0) {
                const minR = Math.max(4, scanR * 0.5);
                for (const o of RING_OFFSETS) {
                    if (plantJobs >= 2) break;
                    if (o.d < minR) continue;
                    const t = world.getTile(this.centerX + o.dx, this.centerY + o.dy);
                    if (!t || t.type !== TileType.GRASS || t.cleared || t.paved || t.buildingId != null) continue;
                    if (t.zoneOwner != null && t.zoneOwner !== this.id) continue;
                    addJob('replant_tree', t.x + 0.5, t.y + 0.5, 62);
                    plantJobs++;
                }
            }
        } else if (!keeper && (this.resources.wood < 40 || gate.short.wood)) {
            // Nearest standing trees first (ring scan from the centre).
            const survey = this.getResourceSurvey(world, now);
            const woodPrio = this.resources.wood < 18 || gate.short.wood ? 96 : 82;
            for (const t of survey.forest.slice(0, 4)) addJob('chop_wood', t.x + 0.5, t.y + 0.5, woodPrio);
        }
        // 3. Food / Farms / Fishing Huts + Wild Foraging fallback (prevents famine even before Farms exist!)
        if (d === 'survive_famine' || this.resources.food < Math.max(24, this.population * 3.5)) {
            const foodBld = this.buildings.filter((b) => b.constructed && !b.ruined && (b.type === BuildingType.FARM || b.type === BuildingType.FISHING_HUT || b.type === BuildingType.WINDMILL || b.type === BuildingType.BAKERY || b.type === BuildingType.NURSERY || b.type === BuildingType.GREENHOUSE));
            for (const f of foodBld.slice(0, 4)) {
                const fd = buildingDoorPoint(f);
                addJob(f.type === BuildingType.FISHING_HUT ? 'fish' : 'farm', fd.x, fd.y, d === 'survive_famine' ? 98 : 80);
            }
            if (foodBld.length < 2) {
                let forageJobs = 0;
                for (let dy = -12; dy <= 12 && forageJobs < 3; dy += 2) {
                    for (let dx = -12; dx <= 12 && forageJobs < 3; dx += 2) {
                        const t = world.getTile(this.centerX + dx, this.centerY + dy);
                        if (t && (t.resource === 'berry' || t.resource === 'wheat' || t.resource === 'fish')) {
                            addJob('forage_food', t.x + 0.5, t.y + 0.5, 95);
                            forageJobs++;
                        }
                    }
                }
            }
        }
        // 3b. Sustainable Hunting & Wildlife Conservation Lock (< 4 nearby wild game locks hunting & tends Corrals!)
        const needMeat = (this.resources.meat ?? 0) < 20 || this.resources.food < Math.max(24, this.population * 3.5);
        if (sim && needMeat) {
            const wildGame = this.getWildGame(sim, 24);
            const huntFloor = this.race === 'elf' ? 7 : 4;
            if (wildGame.length >= huntFloor) {
                for (let hi = 0; hi < Math.min(2, wildGame.length); hi++) {
                    const prey = wildGame[hi];
                    addJob('hunt_game', prey.x, prey.y, 88, null, prey.id);
                }
            } else {
                const corral = this.buildings.find((b) => b.type === BuildingType.CORRAL && b.constructed && !b.ruined);
                if (corral) {
                    const cd = buildingDoorPoint(corral);
                    addJob('tend_corral', cd.x, cd.y, 84, corral.id);
                }
            }
        }
        // 4. Era-gate economy: dig whatever blocks the next tier, nearest deposits first. Ores come
        // from surveyed nodes (and scout reports); stone from a working mine or quarried mountain rock.
        const survey = this.getResourceSurvey(world, now);
        const mine = this.buildings.find((b) => b.constructed && !b.ruined && (b.type === BuildingType.MINE || b.type === BuildingType.QUARRY));
        for (const kind of ORE_KINDS) {
            if (!gate.short[kind]) continue;
            let n = 0;
            for (const node of survey[kind]) {
                if (n >= 2) break;
                addJob('mine_ore', node.x + 0.5, node.y + 0.5, 90, null, null, { resourceType: kind });
                n++;
            }
            if (n === 0 && mine && kind === 'iron') {
                const md = buildingDoorPoint(mine);
                addJob('mine_ore', md.x, md.y, 89, mine.id, null, { resourceType: 'iron' });
            }
        }
        if (gate.short.stone || this.resources.stone < 16) {
            const prio = gate.short.stone ? 88 : 70;
            if (mine) {
                const md = buildingDoorPoint(mine);
                addJob('quarry', md.x, md.y, prio + 1, mine.id, null, { resourceType: 'stone' });
            }
            for (const rock of survey.rock.slice(0, 2)) addJob('quarry', rock.x + 0.5, rock.y + 0.5, prio, null, null, { resourceType: 'stone' });
        }
        // Mining cultures (dwarves) work every mine shaft for its veins (or stone) all the time and
        // dig the surveyed deposits even when no era gate asks for them.
        if (culture?.miningCulture) {
            let shafts = 0;
            for (const b of this.buildings) {
                if (shafts >= 2) break;
                if (b.type !== BuildingType.MINE || !b.constructed || b.ruined) continue;
                const kind = this.mineVeinKind(world, b, now);
                const bd = buildingDoorPoint(b);
                if (kind) addJob('mine_ore', bd.x, bd.y, 74, b.id, null, { resourceType: kind });
                else addJob('quarry', bd.x, bd.y, 66, b.id, null, { resourceType: 'stone' });
                shafts++;
            }
            for (const kind of ORE_KINDS) {
                if (gate.short[kind] || (this.resources[kind] || 0) >= 60) continue;
                const node = survey[kind][0];
                if (node) addJob('mine_ore', node.x + 0.5, node.y + 0.5, 62, null, null, { resourceType: kind });
            }
        }
        // Smithing: spare iron (above the next gate's need) is worked into goods at a smithy / foundry.
        const spareIron = (this.resources.iron || 0) - (TECH_GATE_REQUIREMENTS[this.techLevel + 1]?.iron || 0);
        if (spareIron >= SMITH_MIN_SPARE_IRON) {
            const forge = this.buildings.find((b) => b.constructed && !b.ruined && (b.type === BuildingType.SMITHY || b.type === BuildingType.FOUNDRY || b.type === BuildingType.IRONWORKS));
            if (forge) {
                const fd = buildingDoorPoint(forge);
                addJob('smith', fd.x, fd.y, 58, forge.id);
            }
        }
        // Known Scout ore nodes (throttled when iron & gold are already abundant so workers don't hoard 3000 iron!)
        if (this.resources.iron < 110 || this.resources.gold < 70 || this.resources.crystal < 25) {
            let nodes = 0;
            for (const n of this.knownNodes) {
                if (!ORE_KINDS.includes(n.kind) || world.getTile(n.x, n.y)?.resource !== n.kind) continue; // a threat, a shoal, or dug out
                addJob('mine_ore', n.x + 0.5, n.y + 0.5, d === 'prepare_war' && n.kind === 'iron' ? 85 : 64, null, null, { resourceType: n.kind });
                if (++nodes >= 4) break;
            }
        }
        // 5. Knowledge / Research sites
        const studyBld = this.buildings.filter((b) => b.constructed && !b.ruined && (b.type === BuildingType.CAMPFIRE || b.type === BuildingType.LIBRARY || b.type === BuildingType.ACADEMY || b.type === BuildingType.OBSERVATORY || b.type === BuildingType.UNIVERSITY));
        for (const s of studyBld.slice(0, 3)) {
            const sd = buildingDoorPoint(s);
            addJob('study', sd.x, sd.y, d === 'golden_renaissance' ? 86 : 56, s.id);
        }
        // 6. Security patrol posts
        const posts = this.buildings.filter((b) => b.constructed && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.WALL || b.type === BuildingType.BARRACKS || b.type === BuildingType.TURRET));
        for (const p of posts.slice(0, 3)) {
            const pd = buildingDoorPoint(p);
            addJob('patrol', pd.x, pd.y, (d === 'prepare_war' || d === 'crisis_defense' || d === 'total_war') ? 90 : 48);
        }
        // 7. Healing: one job per patient (infected first, then the badly wounded), plus the old
        // standing post at a Hospital / Temple.
        const members = this._members || (sim ? sim.entities.filter((e) => e.villageId === this.id && e.isAlive()) : []);
        const patients = [];
        for (const m of members) {
            if (!m.isAlive() || m.onVesselId != null) continue;
            if (m.infected) patients.push({ m, prio: 93 });
            else if (m.hp < m.maxHp * 0.6 && m.state !== 'defend') patients.push({ m, prio: 62 });
        }
        patients.sort((a, b) => b.prio - a.prio || a.m.hp / a.m.maxHp - b.m.hp / b.m.maxHp);
        for (const p of patients.slice(0, 4)) addJob('heal', p.m.x, p.m.y, p.prio, null, p.m.id);
        const healBld = this.buildings.find((b) => b.constructed && !b.ruined && (b.type === BuildingType.HOSPITAL || b.type === BuildingType.TEMPLE || b.type === BuildingType.APOTHECARY));
        if (healBld && patients.length === 0) {
            const hd = buildingDoorPoint(healBld);
            addJob('heal', hd.x, hd.y, d === 'crisis_defense' ? 88 : 44, healBld.id);
        }

        // A job somebody is still working at stays theirs when the board is rebuilt.
        if (sim) {
            const held = new Map();
            for (const j of this.taskBoard || []) {
                const w = j.assigneeId != null ? sim.getEntity(j.assigneeId) : null;
                if (w?.isAlive() && w.villageId === this.id && w.target && Math.hypot(w.target.x - j.x, w.target.y - j.y) < 1.5) held.set(`${j.kind}:${j.x},${j.y}`, w.id);
            }
            for (const j of jobs) j.assigneeId = held.get(`${j.kind}:${j.x},${j.y}`) ?? j.assigneeId ?? null;
        }
        jobs.sort((a, b) => b.priority - a.priority);
        this.taskBoard = jobs.length > 24 ? jobs.slice(0, 24) : jobs;
    }

    /**
     * Exclusively assigns the best unassigned job for `entity`: priority, +35 for its profession's
     * kinds, minus JOB_DISTANCE_WEIGHT per tile of travel (no marching across the map past a closer
     * job). Jobs whose site the entity recently gave up on (skip list) are passed over. revo_v29:
     * `intentKinds` (the citizen's current macro-intent) add RL_INTENT_JOB_BONUS; `maxDistFromCenter`
     * drops jobs farther than that from the village centre.
     */
    claimJob(entity, preferredKinds = [], intentKinds = null, maxDistFromCenter = Infinity) {
        let best = null;
        let bestScore = -Infinity;
        const prefs = Array.isArray(preferredKinds) ? preferredKinds : [];
        const bias = RACE_CULTURE[entity.race]?.jobBias || null;
        const pDef = entity.personality ? PERSONALITY_DEFS[entity.personality] : null;
        for (let i = 0; i < this.taskBoard.length; i++) {
            const j = this.taskBoard[i];
            if (j.assigneeId !== null && j.assigneeId !== entity.id) continue;
            if (entity._isSkippedTarget && entity._isSkippedTarget(`t:${Math.floor(j.x)},${Math.floor(j.y)}`)) continue;
            // revo_v29: a forage intent keeps to the safe ring round the village.
            if (maxDistFromCenter < Infinity && Math.hypot(j.x - this.centerX, j.y - this.centerY) > maxDistFromCenter) continue;
            let bonus = prefs.includes(j.kind) ? 35 : 0;
            if (intentKinds && intentKinds.includes(j.kind)) bonus += RL_INTENT_JOB_BONUS;
            // Culture (race jobBias) and personality: guardians / the paranoid walk the posts, the
            // greedy go after rare ore.
            if (bias) bonus += bias[j.kind] ?? 0;
            if (pDef?.preferPatrol && j.kind === 'patrol') bonus += PERSONALITY_JOB_BONUS;
            if (pDef?.preferRare && j.kind === 'mine_ore' && (j.resourceType === 'gold' || j.resourceType === 'crystal')) bonus += PERSONALITY_JOB_BONUS;
            const travel = Number.isFinite(entity.x) ? Math.min(60, Math.hypot(j.x - entity.x, j.y - entity.y)) : 0;
            // A patrol post is a place to walk to: the one already underfoot is not worth claiming.
            if (j.kind === 'patrol' && travel < 4) continue;
            const score = j.priority + bonus - travel * JOB_DISTANCE_WEIGHT;
            if (score > bestScore) {
                bestScore = score;
                best = j;
            }
        }
        if (best) {
            best.assigneeId = entity.id;
            return best;
        }
        return null;
    }

    /** Lays a connected paved road back to Town Hall on land (stops at water — bridges are built intentionally by tryBuildSmartBridge). */
    pavePathToTownHall(sx, sy, world, paveTier = 1) {
        let cx = sx;
        let cy = sy;
        let safety = 0;
        while ((cx !== this.centerX || cy !== this.centerY) && safety < 28) {
            safety++;
            if (cx !== this.centerX) cx += cx < this.centerX ? 1 : -1;
            else if (cy !== this.centerY) cy += cy < this.centerY ? 1 : -1;
            const t = world.getTile(cx, cy);
            if (!t || t.type === TileType.LAVA || t.isWater()) break;
            t.cleared = true;
            if ((t.paved || 0) < paveTier) {
                t.paved = paveTier;
                world.markDirty(t);
            }
        }
    }

    _isAdjacentToWater(world, x, y) {
        return Boolean(
            world.getTile(x + 1, y)?.isWater() ||
            world.getTile(x - 1, y)?.isWater() ||
            world.getTile(x, y + 1)?.isWater() ||
            world.getTile(x, y - 1)?.isWater()
        );
    }

    _hasCoastTile(world) {
        for (const key of this.tiles) {
            const [x, y] = key.split(',').map(Number);
            if (this._isAdjacentToWater(world, x, y)) return true;
        }
        return false;
    }

    /** Returns growth & tech multipliers based on the reigning ruler's competence. */
    getRulerModifiers() {
        // Occupation unrest lowers productivity (down to x0.6 at 100).
        const u = 1 - (this.unrest || 0) / 250;
        if (this.rulerStatus === 'golden') return { techMult: 1.35 * u, buildMult: 1.25 * u };
        if (this.rulerStatus === 'stagnant') return { techMult: 0.55 * u, buildMult: 0.7 * u };
        if (this.rulerStatus === 'crisis') return { techMult: 0.35 * u, buildMult: 0.5 * u };
        return { techMult: u, buildMult: u };
    }

    /** Updates ruler rating status based on current ruler's score and village stability. */
    refreshRulerStatus(rating = this.leaderRating) {
        this.leaderRating = rating;
        if (this.stability < 25) {
            this.rulerStatus = 'crisis';
        } else if (rating >= 7.5) {
            this.rulerStatus = 'golden';
        } else if (rating < 4.2) {
            this.rulerStatus = 'stagnant';
        } else {
            this.rulerStatus = 'stable';
        }
    }

    /**
     * Elects a new ruler using race-specific succession law and assigns noble advisors.
     * @param {import('./entity.js').Entity[]} members - Alive citizens of this village
     * @param {import('./world.js').World} world
     * @param {boolean} [isSuccession=false] - True when replacing a fallen/assassinated leader
     * @param {Map<number, {bonus: number}>|null} [claims=null] - Dynastic claims of married-in nobles
     *   (entity id -> bonus added to their succession score; see treaties.js)
     */
    electNewLeader(members, world, isSuccession = false, claims = null) {
        if (!members || members.length === 0) {
            this.leaderId = null;
        this.lastLeaderId = null;
            this.leaderName = '';
            return null;
        }
        const prevLeaderId = this.leaderId;
        if (prevLeaderId !== null) this.lastLeaderId = prevLeaderId;
        // The government's succession law ranks the heirs (a chiefdom follows its race's custom).
        const scoreFn = (m) => successionScore(this.government, this.race, m, this.lastLeaderId) + (claims?.get(m.id)?.bonus ?? 0);
        // Only adults can rule: children are ranked last and never crowned. A village of only
        // children is left without a ruler until one of them comes of age.
        const isKid = (m) => (m.isChild?.() ? 1 : 0);
        const ranked = [...members].sort((a, b) => isKid(a) - isKid(b) || scoreFn(b) - scoreFn(a));
        const heir = ranked[0];
        if (isKid(heir)) {
            for (const m of ranked) {
                if (m.role === 'leader') m.role = 'worker';
            }
            this.leaderId = null;
            return null;
        }
        for (let i = 0; i < ranked.length; i++) {
            const m = ranked[i];
            if (m.id === heir.id) {
                m.role = 'leader';
                m.caste = 'leader';
            } else if (m.role === 'leader') {
                m.role = 'soldier';
                m.caste = 'noble';
            } else if (i <= 2 && m.role !== 'soldier') {
                m.caste = 'noble';
            } else if (m.role === 'soldier') {
                m.caste = 'soldier';
            } else {
                m.caste = 'worker';
            }
        }
        this.leaderId = heir.id;
        this.leaderName = heir.name;
        const rating = heir.getLeaderScore();
        if (isSuccession) {
            this.successionCount++;
            this.stability = Math.max(5, Math.min(100, this.stability + (rating >= 7.5 ? 10 : rating < 4.2 ? -14 : -4)));
        }
        this.refreshRulerStatus(rating);
        if (isSuccession) {
            const key =
                this.rulerStatus === 'golden' ? 'event.goldenRuler' :
                this.rulerStatus === 'stagnant' || this.rulerStatus === 'crisis' ? 'event.weakRuler' :
                'event.succession';
            world?.logEvent('crown', key, `${this.name}: ${heir.name} (${rating.toFixed(1)})`);
        }
        return heir;
    }

    /** Diplomacy helper. */
    getRelation(otherVillageId) {
        if (otherVillageId === this.id) return 'peace';
        return this.diplomacy.get(otherVillageId) || 'peace';
    }

    isAtWarWith(otherVillageId) {
        return this.getRelation(otherVillageId) === 'war';
    }

    /**
     * revo_v29: how strongly one citizen's TD step moves the shared culture — the base rate times the
     * best constructed learning building (campfire / library / academy). `now` is the world tick;
     * the scan is cached for RL_RATE_REFRESH_TICKS.
     */
    rlTransferRate(now = 0) {
        if (Math.abs(now - this._rlRateAt) < RL_RATE_REFRESH_TICKS) return this._rlRate;
        let mult = 1;
        for (const b of this.buildings) {
            if (!b.constructed || b.ruined) continue;
            const m = RL_SCHOOL_MULT[b.type];
            if (m > mult) mult = m;
        }
        this._rlRate = RL_BASE_TRANSFER * mult;
        this._rlRateAt = now;
        return this._rlRate;
    }

    isAtWar() {
        for (const status of this.diplomacy.values()) {
            if (status === 'war') return true;
        }
        return false;
    }

    setRelation(otherVillageId, status) {
        if (otherVillageId !== this.id) {
            this.diplomacy.set(otherVillageId, status);
        }
    }

    /** Releases all owned tiles when a village is wiped out. */
    clearTerritory(world) {
        for (const key of this.tiles) {
            const [x, y] = key.split(',').map(Number);
            const tile = world.getTile(x, y);
            if (tile && tile.zoneOwner === this.id) {
                tile.zoneOwner = null;
                world.markDirty(tile);
            }
        }
        this.tiles.clear();
    }
}
