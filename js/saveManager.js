/**
 * World serialization manager supporting LocalStorage Save/Load (with autosave & slots)
 * and JSON file Export/Import for RE.Rinascita.
 *
 * Loading is validate-then-swap: the whole payload is validated and rebuilt into fresh objects
 * first; the live world/AI are only touched once that succeeded, so a corrupt or foreign save
 * leaves the running world exactly as it was.
 */

import { TileType, WORLD_PRESETS } from './config.js';
import { RACES, WORLD_AGES } from './race.js';
import { MAX_TECH_TIER } from './techTree.js';
import { ArmyGroup, CombatClass, OFFENSIVE_TACTICS, RAID_TACTIC, TACTIC_MEMORY } from './warfare.js';
import { Village, treatyKey, treatyKingdoms } from './village.js';
import { Building, BUILDING_DEFS, BuildingType, getFootprint, syncBuildingTiles } from './building.js';
import { Entity, EntityState } from './entity.js';
import { Vessel } from './vessel.js';
import { N_STATES, N_ACTIONS, RL_SOURCES as RL_SOURCE_LIST, packSparseInt16, unpackSparseInt16, LOYALTY_DEFAULT } from './rlBrain.js';
import { N_CONTEXTS, N_ARMS, createCouncil } from './council.js';
import { DECREE_IDS } from './statecraft.js';
import { IdCounters, createSimRng, withSimIds, withSimRng, windAngleForSeed } from './simContext.js';
import { GOVERNMENTS, governmentFor, DEAD_REALM } from './statecraft.js';
import { GOAL_KINDS, AFFINITY_SLOTS, AFFINITY_MAX } from './mind.js';

const STORAGE_KEY = 'worldbox_mini_save_v1';
const AUTOSAVE_KEY = 're_rinascita_autosave_v1';

/** Current save format. v5 adds building/vessel ids, tile paving/stilts/clearing, chronicle & war state. */
/**
 * v6: buildings have multi-tile footprints derived from their type, anchored at the top-left tile.
 * v5 and older saves (1-tile buildings packed side by side) still load: a building whose new
 * footprint does not fit gets `legacy1x1` and keeps its single tile until destroyed and rebuilt.
 */
/**
 * v7 (revo_v29): villages carry `rl` (culture Q-table + lessons/defiance/mastery) and citizens carry
 * `rl` (personal Q + culture share + last decision source), Q values sparse-packed as Int16 (q·256).
 * Older saves, or a missing/unknown `rl`, load blank brains.
 */
/**
 * v8: kingdom treaties (truces, as remaining ticks), each village's war-council tactic memory
 * (tacticHistory / tacticRecord) and raid / raided-caravan cooldowns (remaining ticks). A kingdom
 * whose founding village is gone keeps its villages together (and its trust) on load. v7 saves load
 * with no treaties, empty tactic memory and no cooldowns.
 * Also v8 (optional, default none): treaty terms record how a peace was made (kind, tribute and its
 * yearly instalments, next one as ticks from now), and the war ledger `wars` (per warring kingdom
 * pair: age, deaths and towns lost each side, war score).
 * Also v8 (civ-intel T5, optional): treaty types nap / alliance / marriage (terms.spouses: [{ id, from }],
 * the nobles exchanged) / vassal (terms: overlord, vassal, next tribute as ticks from now, paid), and a
 * war's `callFor` (the kingdom an ally was called to arms for). Older saves have none of them.
 * Also v8 (civ-intel T7, optional): `councils`, each fifth-era kingdom council (council.js) as
 * { kingdom, arm (the realm's decree or null), q: sparse [idx, value·256, ...] and n: sparse [idx,
 * visits, ...] over context x decree, updates, rewardSum }. The open horizon is not saved: a load
 * starts a fresh one. Older saves load with no councils.
 */
export const SAVE_VERSION = 8;
/** First save version whose building positions are footprint anchors. */
const FOOTPRINT_SAVE_VERSION = 6;
/** First save version that stores RL brains. */
const RL_SAVE_VERSION = 7;
const RL_BLOCK_VERSION = 1;
const RL_SOURCES = new Set(RL_SOURCE_LIST);
const TREATY_TYPES = new Set(['truce', 'nap', 'alliance', 'marriage', 'vassal']);
const TREATY_TERM_KINDS = new Set(['white', 'tribute', 'cession']);
const COUNCIL_CELLS = N_CONTEXTS * N_ARMS;

/** Non-zero visit counts of a council as a flat [idx, visits, ...] array. */
function packCounts(n) {
    const out = [];
    for (let i = 0; i < n.length; i++) if (n[i] > 0) out.push(i, n[i]);
    return out;
}

/**
 * Validates a saved council (`ctx`): an object with an integer kingdom, a known decree or none in
 * force, sparse values ([idx, value·256] pairs: in-range integer cells, Int16 integers) and visits
 * ([idx, visits]: in-range cells, 1..65535), a non-negative integer count of updates and a finite
 * reward sum.
 */
function validateCouncil(sc, ctx) {
    if (!isObj(sc)) fail(`${ctx} is not an object`);
    if (!Number.isInteger(sc.kingdom)) fail(`${ctx}.kingdom is not a kingdom id`);
    if (!absent(sc.arm) && !DECREE_IDS.includes(sc.arm)) fail(`${ctx}.arm "${sc.arm}" is not a decree`);
    const pairs = (key, ok) => {
        const a = sc[key];
        if (absent(a)) return;
        if (!Array.isArray(a) || a.length % 2 !== 0) fail(`${ctx}.${key} must be [cell, value] pairs`);
        for (let i = 0; i < a.length; i += 2) {
            if (!Number.isInteger(a[i]) || a[i] < 0 || a[i] >= COUNCIL_CELLS || !ok(a[i + 1])) fail(`${ctx}.${key} has a bad pair at ${i}`);
        }
    };
    pairs('q', (v) => Number.isInteger(v) && v >= -32767 && v <= 32767);
    pairs('n', (v) => Number.isInteger(v) && v >= 1 && v <= 65535);
    const updates = int(sc, 'updates', ctx, 0);
    if (updates < 0) fail(`${ctx}.updates is negative`);
    num(sc, 'rewardSum', ctx, 0);
}

/** Treaty terms as saved: the next yearly instalment (tribute or vassal tribute) as ticks from now. */
function saveTerms(t, now) {
    const out = { ...t };
    delete out.nextPayment;
    if (t.nextPayment != null) out.nextPaymentIn = Math.max(0, t.nextPayment - now);
    return out;
}

/**
 * Validates a saved treaty's terms (`ctx`) for a treaty of `type`: kind among TREATY_TERM_KINDS when
 * given, tribute payer and payee both or neither, each one of the treaty's two kingdoms and different,
 * non-negative finite price multipliers, a whole non-negative number of instalments left and a
 * non-negative delay. A marriage names its spouses ([{ id, from }], ids integers, `from` one of the two
 * kingdoms); a vassalage its overlord and vassal (the two kingdoms) and a non-negative tribute paid.
 */
function validateTreatyTerms(terms, kingdoms, ctx, type = 'truce') {
    if (!isObj(terms)) fail(`${ctx} must be an object`);
    if (type === 'marriage') {
        if (!Array.isArray(terms.spouses) || terms.spouses.length > 2) fail(`${ctx}.spouses must be an array of at most two`);
        for (const sp of terms.spouses) {
            if (!isObj(sp) || !Number.isInteger(sp.id) || !kingdoms.includes(sp.from)) fail(`${ctx}.spouses has a malformed spouse`);
        }
    }
    if (type === 'vassal') {
        const { overlord, vassal } = terms;
        if (!kingdoms.includes(overlord) || !kingdoms.includes(vassal) || overlord === vassal) fail(`${ctx}.overlord/vassal must be the treaty's two kingdoms`);
        if (num(terms, 'paid', ctx, 0) < 0) fail(`${ctx}.paid is negative`);
    }
    if (!absent(terms.kind) && !TREATY_TERM_KINDS.has(terms.kind)) fail(`${ctx}.kind "${terms.kind}" is unknown`);
    const from = terms.tributeFrom;
    const to = terms.tributeTo;
    if (absent(from) !== absent(to)) fail(`${ctx} names only one side of its tribute`);
    if (!absent(from)) {
        if (!Number.isInteger(from) || !Number.isInteger(to) || !kingdoms.includes(from) || !kingdoms.includes(to) || from === to) {
            fail(`${ctx}.tributeFrom/tributeTo must be the treaty's two kingdoms`);
        }
    }
    for (const k of ['priceMult', 'yearlyMult', 'nextPaymentIn']) {
        if (num(terms, k, ctx, 0) < 0) fail(`${ctx}.${k} is negative`);
    }
    if (int(terms, 'paymentsLeft', ctx, 0) < 0) fail(`${ctx}.paymentsLeft is negative`);
}

// Compact integer mapping to keep save files small & fast
const TYPE_LIST = Object.values(TileType);
const WATER_TYPES = new Set([TileType.DEEP_WATER, TileType.SHALLOW_WATER]);
const TYPE_TO_IDX = new Map(TYPE_LIST.map((t, i) => [t, i]));
const PRESET_IDS = new Set(WORLD_PRESETS.map((p) => p.id));
const UNIT_CLASSES = new Set(Object.values(CombatClass));
const VESSEL_KINDS = new Set(['fishing', 'trader', 'expedition', 'ferry', 'warship']);
const VESSEL_STATES = new Set(['docked', 'boarding', 'outbound', 'returning']);
// 'shelter' (from a monster) and 'quarantine' (plague) since A4; a loaded shelter without its saved
// monster simply ends on the next update.
const REST_REASONS = new Set(['sleep', 'eat', 'heal', 'flee', 'routed', 'shelter', 'quarantine']);
const DEFAULT_RESOURCE_AMOUNT = 4;

/** Village constructor only needs getTile/markDirty; a stub keeps it from claiming live tiles. */
const DETACHED_WORLD = Object.freeze({ getTile: () => null, markDirty() {} });

/** Thrown for any payload that fails validation; the live world is untouched when this is raised. */
export class SaveValidationError extends Error {
    constructor(message) {
        super(`Corrupt save: ${message}`);
        this.name = 'SaveValidationError';
    }
}

/** Thrown by loadFromLocalStorage when no save exists (distinct from a corrupt save). */
export class NoSaveError extends Error {
    constructor() {
        super('No saved world found in LocalStorage.');
        this.name = 'NoSaveError';
        this.code = 'NO_SAVE';
    }
}

// ----------------------------------------------------------------------------------------------
// Validation helpers
// ----------------------------------------------------------------------------------------------

const fail = (msg) => {
    throw new SaveValidationError(msg);
};
const isObj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const isFiniteNum = (n) => typeof n === 'number' && Number.isFinite(n);
const absent = (v) => v === undefined || v === null;

/**
 * civ-intel T6 citizen mind fields (all optional): loyalty an integer in [0, 100]; goal { kind (one of
 * GOAL_KINDS), progress in [0, 1], target (an integer kingdom id, optional) }; affinity at most
 * AFFINITY_SLOTS pairs [entityId (integer), affinity (integer in [0, AFFINITY_MAX])].
 */
function validateMind(se, ctx) {
    if (!absent(se.loyalty) && !(Number.isInteger(se.loyalty) && se.loyalty >= 0 && se.loyalty <= 100)) fail(`${ctx}.loyalty must be an integer in [0, 100]`);
    if (!absent(se.goal)) {
        const g = se.goal;
        if (!isObj(g) || !GOAL_KINDS.includes(g.kind)) fail(`${ctx}.goal kind is unknown`);
        if (typeof g.progress !== 'number' || !Number.isFinite(g.progress) || g.progress < 0 || g.progress > 1) fail(`${ctx}.goal.progress must be in [0, 1]`);
        if (!absent(g.target) && !Number.isInteger(g.target)) fail(`${ctx}.goal.target is not an integer`);
    }
    if (!absent(se.affinity)) {
        const ring = se.affinity;
        if (!Array.isArray(ring) || ring.length > AFFINITY_SLOTS ||
            ring.some((b) => !Array.isArray(b) || b.length !== 2 || !Number.isInteger(b[0]) || !Number.isInteger(b[1]) || b[1] < 0 || b[1] > AFFINITY_MAX)) {
            fail(`${ctx}.affinity is malformed`);
        }
    }
}

/** Optional finite number: undefined/null -> fallback; anything else must be finite. */
function num(obj, key, ctx, fallback) {
    const v = obj[key];
    if (absent(v)) return fallback;
    if (!isFiniteNum(v)) fail(`${ctx}.${key} is not a finite number (${String(v)})`);
    return v;
}
function reqNum(obj, key, ctx) {
    const v = obj[key];
    if (!isFiniteNum(v)) fail(`${ctx}.${key} is missing or not a finite number (${String(v)})`);
    return v;
}
function int(obj, key, ctx, fallback) {
    const v = num(obj, key, ctx, fallback);
    if (v !== fallback && !Number.isInteger(v)) fail(`${ctx}.${key} is not an integer (${v})`);
    return v;
}
function str(obj, key, ctx, fallback) {
    const v = obj[key];
    if (absent(v) || v === '') return fallback;
    if (typeof v !== 'string') fail(`${ctx}.${key} is not a string`);
    return v;
}
function arr(obj, key, ctx) {
    const v = obj[key];
    if (absent(v)) return [];
    if (!Array.isArray(v)) fail(`${ctx}.${key} must be an array`);
    return v;
}
/** Merges finite numeric values from `src` into a copy of `defaults` (only known keys; negatives clamp to 0). */
function numberBag(src, defaults, ctx) {
    const out = { ...defaults };
    if (absent(src)) return out;
    if (!isObj(src)) fail(`${ctx} must be an object`);
    for (const k of Object.keys(defaults)) {
        if (absent(src[k])) continue;
        if (!isFiniteNum(src[k])) fail(`${ctx}.${k} is not a finite number (${String(src[k])})`);
        out[k] = Math.max(0, src[k]);
    }
    return out;
}
function sanitizeEvents(list, ctx, cap) {
    if (absent(list)) return [];
    if (!Array.isArray(list)) fail(`${ctx} must be an array`);
    const out = [];
    for (const ev of list.slice(0, cap)) {
        if (!isObj(ev) || typeof ev.textKey !== 'string') fail(`${ctx} entry is malformed`);
        out.push({
            year: isFiniteNum(ev.year) ? ev.year : 1,
            icon: typeof ev.icon === 'string' ? ev.icon : '',
            textKey: ev.textKey,
            payload: typeof ev.payload === 'string' || isFiniteNum(ev.payload) ? ev.payload : '',
            x: isFiniteNum(ev.x) ? ev.x : null,
            y: isFiniteNum(ev.y) ? ev.y : null,
        });
    }
    return out;
}

const round2 = (n) => Number((n ?? 0).toFixed(2));
const nonNegInt = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);

/** Valid sparse [idx, q·256, ...] pairs only: in-range integer index, finite Int16 value. */
function cleanSparse(q, size) {
    if (!Array.isArray(q)) return [];
    const out = [];
    for (let i = 0; i + 1 < q.length; i += 2) {
        const k = q[i];
        const v = q[i + 1];
        if (Number.isInteger(k) && k >= 0 && k < size && Number.isInteger(v) && v >= -32767 && v <= 32767 && v !== 0) out.push(k, v);
    }
    return out;
}

function restoreVillageRl(v, sv, version) {
    const rl = sv.rl;
    const c = v.rlCulture;
    if (!c || version < RL_SAVE_VERSION || !isObj(rl) || rl.v !== RL_BLOCK_VERSION) return;
    unpackSparseInt16(cleanSparse(rl.q, N_STATES * N_ACTIONS), c.qTable);
    let visited = 0;
    for (let i = 0; i < c.qTable.length; i++) if (c.qTable[i] !== 0) visited++;
    c.visited = visited;
    c.lessonsLearned = nonNegInt(rl.lessons);
    c.defianceCount = nonNegInt(rl.defiance);
    c.avgMastery = isFiniteNum(rl.mastery) ? Math.max(0, Math.min(1, rl.mastery)) : visited / (N_STATES * N_ACTIONS);
}

function restoreEntityRl(e, se, version) {
    const rl = se.rl;
    if (!e.rl || version < RL_SAVE_VERSION || !isObj(rl) || rl.v !== RL_BLOCK_VERSION) return;
    unpackSparseInt16(cleanSparse(rl.q, N_STATES * N_ACTIONS), e.rl.personalQ);
    if (isFiniteNum(rl.share) && rl.share >= 0 && rl.share <= 1) e.rl.cultureShare = rl.share;
    if (RL_SOURCES.has(rl.lastSource)) e.rl.lastSource = rl.lastSource;
}

export class SaveManager {
    /** Serializes the full engine state (world grid, villages, entities, vessels) to a plain object. */
    static serialize(engine) {
        const w = engine.world;
        const ai = engine.ai;

        const types = new Array(w.width * w.height);
        const elev = new Array(w.width * w.height);
        const temp = new Array(w.width * w.height);
        const moist = new Array(w.width * w.height);
        const veg = new Array(w.width * w.height);
        const burning = [];
        const resources = [];
        const amounts = [];
        const blood = [];
        const paved = [];
        const stilts = [];
        const cleared = [];
        let idx = 0;
        for (let y = 0; y < w.height; y++) {
            for (let x = 0; x < w.width; x++) {
                const t = w.tiles[y][x];
                types[idx] = TYPE_TO_IDX.get(t.type) ?? 0;
                elev[idx] = Math.round(t.elevation * 100);
                temp[idx] = Math.round((t.temperature ?? 0.5) * 100);
                moist[idx] = Math.round((t.moisture ?? 0.5) * 100);
                veg[idx] = Math.round((t.vegetation ?? 0) * 100);
                if (t.isBurning && t.fireDuration > 0) burning.push([idx, Math.round(t.fireDuration)]);
                if (t.resource) resources.push([idx, t.resource, t.resourceAmount ?? DEFAULT_RESOURCE_AMOUNT]);
                else if (isFiniteNum(t.resourceAmount) && t.resourceAmount !== DEFAULT_RESOURCE_AMOUNT) amounts.push([idx, t.resourceAmount]);
                if (t.blood > 0) blood.push([idx, t.blood]);
                if (t.paved > 0) paved.push([idx, t.paved]);
                if (t.hasStilts) stilts.push(idx);
                if (t.cleared) cleared.push(idx);
                idx++;
            }
        }

        // Only write references that resolve, so our own saves always pass strict (v5) validation.
        const liveVillageIds = new Set(ai.villages.map((v) => v.id));
        const liveBuildingIds = new Set();
        for (const v of ai.villages) for (const b of v.buildings) liveBuildingIds.add(b.id);
        const liveEntityIds = new Set(ai.entities.map((e) => e.id));
        const liveCampaignIds = new Set(ai.campaigns ? ai.campaigns.keys() : []);
        const liveVesselIds = new Set((ai.vessels || []).filter((s) => liveVillageIds.has(s.villageId)).map((s) => s.id));
        const bRef = (id) => (id != null && liveBuildingIds.has(id) ? id : null);

        const villages = ai.villages.map((v) => ({
            id: v.id,
            name: v.name,
            race: v.race,
            color: v.color,
            centerX: v.centerX,
            centerY: v.centerY,
            techLevel: v.techLevel,
            techPoints: v.techPoints,
            hasBoats: Boolean(v.hasBoats),
            dynastyName: v.dynastyName,
            kingdomId: v.kingdomId,
            kingdomName: v.kingdomName,
            isCapital: Boolean(v.isCapital),
            stability: v.stability,
            rulerStatus: v.rulerStatus,
            successionCount: v.successionCount,
            leaderId: v.leaderId ?? null,
            leaderName: v.leaderName,
            leaderRating: v.leaderRating,
            lastLeaderId: v.lastLeaderId ?? null,
            activeDecree: v.activeDecree || 'expand_realm',
            taxRate: v.taxRate || 'normal',
            doctrine: v.doctrine ?? null,
            // civ-intel T4 state apparatus (all optional; v7 saves default them)
            government: v.government,
            treasury: v.treasury ?? 0,
            unrest: v.unrest ?? 0,
            formerKingdomId: v.formerKingdomId ?? null,
            governorId: v.governorId ?? null,
            bloodFeuds: v.bloodFeuds ? Array.from(v.bloodFeuds) : [],
            warTargetVillageId: v.warTargetVillageId ?? null,
            reliefTargetVillageId: v.reliefTargetVillageId ?? null,
            warTimer: v.warTimer ?? 0,
            captureProgress: v.captureProgress ?? 0,
            capturingKingdomId: v.capturingKingdomId ?? null,
            activeDefense: v.activeDefense ?? null,
            activeTactic: v.activeTactic ?? null,
            lastTacticId: v.lastTacticId ?? null,
            tacticHistory: Array.isArray(v.tacticHistory) ? v.tacticHistory.slice(-TACTIC_MEMORY) : [],
            tacticRecord: v.tacticRecord ? JSON.parse(JSON.stringify(v.tacticRecord)) : {},
            raidCooldownLeft: Math.max(0, (v.raidCooldownUntil ?? 0) - ai.aiTick),
            caravanRaidedLeft: Math.max(0, (v.caravanRaidedUntil ?? 0) - ai.aiTick),
            confederatedCooldownLeft: Math.max(0, (v.confederatedUntil ?? 0) - ai.aiTick),
            festivalSeason: v.festivalSeason ?? -1,
            treeDebt: v.treeDebt || 0,
            timers: {
                expansion: v.expansionTimer ?? 0,
                growth: v.growthTimer ?? 0,
                plan: v.planTimer ?? 0,
                trade: v.tradeTimer ?? 0,
                decree: v.decreeTimer ?? 0,
                task: v.taskTimer ?? 0,
                state: v._stateTimer ?? 0,
            },
            exploredCells: v.exploredCells ? Array.from(v.exploredCells) : [],
            trust: v.trust ? Array.from(v.trust.entries()) : [],
            knownNodes: Array.isArray(v.knownNodes) ? v.knownNodes.slice(0, 48) : [],
            resources: { ...v.resources },
            tiles: Array.from(v.tiles),
            diplomacy: Array.from(v.diplomacy.entries()),
            buildings: v.buildings.map((b) => ({
                id: b.id,
                type: b.type,
                x: b.x,
                y: b.y,
                hp: b.hp,
                progress: b.progress,
                constructed: b.constructed,
                ruined: Boolean(b.ruined),
                ...(b.legacy1x1 ? { legacy1x1: true } : {}),
                ...(b.styleRace ? { styleRace: b.styleRace } : {}),
            })),
            ...(v.rlCulture ? {
                rl: {
                    v: RL_BLOCK_VERSION,
                    q: packSparseInt16(v.rlCulture.qTable),
                    lessons: v.rlCulture.lessonsLearned,
                    defiance: v.rlCulture.defianceCount,
                    mastery: v.rlCulture.avgMastery,
                },
            } : {}),
        }));

        const entities = ai.entities.map((e) => ({
            id: e.id,
            race: e.race,
            name: e.name,
            x: round2(e.x),
            y: round2(e.y),
            hp: Math.round(e.hp),
            maxHp: e.maxHp,
            age: round2(e.age),
            maxAge: round2(e.maxAge),
            hunger: Math.round(e.hunger),
            kills: e.kills,
            level: e.level,
            xp: e.xp,
            role: e.role,
            caste: e.caste,
            profession: e.profession ?? 'builder',
            skillLevel: e.skillLevel ?? 1,
            skillXp: e.skillXp ?? 0,
            gender: e.gender ?? 'm',
            spouseId: e.spouseId ?? null,
            spouseName: e.spouseName ?? null,
            parentIds: Array.isArray(e.parentIds) ? [...e.parentIds] : [],
            childrenCount: e.childrenCount ?? 0,
            isFavorite: Boolean(e.isFavorite),
            relic: e.relic ? { ...e.relic } : null,
            homeBuildingId: bRef(e.homeBuildingId),
            workBuildingId: bRef(e.workBuildingId),
            corralId: bRef(e.corralId),
            clanName: e.clanName ?? null,
            guild: e.guild ?? null,
            personality: e.personality,
            leaderStats: e.leaderStats ? { ...e.leaderStats } : null,
            hasReborn: Boolean(e.hasReborn),
            slimeGen: e.slimeGen || 0,
            breedCooldown: e.breedCooldown || 0,
            homeX: e.homeX == null ? null : round2(e.homeX),
            homeY: e.homeY == null ? null : round2(e.homeY),
            // Era beast pressure (beastPressure.js): a pack prowling a village tonight / leaving at dawn.
            prowlVillageId: e.prowlVillageId != null && liveVillageIds.has(e.prowlVillageId) ? e.prowlVillageId : null,
            prowlFromVillageId: e.prowlFromVillageId != null && liveVillageIds.has(e.prowlFromVillageId) ? e.prowlFromVillageId : null,
            prowlUntil: e.prowlUntil || 0,
            prowlLeaving: Boolean(e.prowlLeaving),
            poisonTimer: round2(e.poisonTimer),
            frozenTimer: round2(e.frozenTimer),
            routedTimer: round2(e.routedTimer),
            isBannerBearer: Boolean(e.isBannerBearer),
            unitClass: e.unitClass ?? null,
            isMilitia: Boolean(e.isMilitia),
            campaignId: e.campaignId != null && liveCampaignIds.has(e.campaignId) ? e.campaignId : null,
            formationSlot: e.formationSlot ?? 0,
            occupierKingdomId: e.occupierKingdomId ?? null,
            armor: e.armor ?? 0,
            variant: e.variant ?? 0,
            traits: [...e.traits],
            infected: e.infected,
            villageId: e.villageId != null && liveVillageIds.has(e.villageId) ? e.villageId : null,
            inventory: { ...e.inventory },
            // Only REST is resumable without a target; every other activity restarts from IDLE.
            resting: e.state === EntityState.REST,
            restReason: e.state === EntityState.REST ? (e.memory?.restReason ?? null) : null,
            stateTimer: round2(Math.max(0, e.stateTimer ?? 0)),
            fatigue: round2(e.memory?.fatigue),
            morale: round2(e.memory?.morale ?? 70),
            ...(e.rl ? { rl: { v: RL_BLOCK_VERSION, q: packSparseInt16(e.rl.personalQ), share: e.rl.cultureShare, lastSource: e.rl.lastSource } } : {}),
            // civ-intel T6 mind (optional; older saves default): loyalty (one byte), goal, affinity ring.
            ...(e.rl ? {
                loyalty: Math.max(0, Math.min(100, Math.round(e.loyalty ?? LOYALTY_DEFAULT))),
                ...(e.goal ? { goal: { kind: e.goal.kind, progress: Math.round(e.goal.progress * 1000) / 1000, ...(e.goal.target != null ? { target: e.goal.target } : {}) } } : {}),
                ...(e.affinity?.some(([id]) => ai.entityMap.has(id)) ? { affinity: e.affinity.filter(([id]) => ai.entityMap.has(id)).map(([id, a]) => [id, a]) } : {}),
            } : {}),
        }));

        const vessels = (ai.vessels || []).filter((s) => liveVillageIds.has(s.villageId)).map((s) => ({
            id: s.id,
            race: s.race,
            kind: s.kind,
            villageId: s.villageId,
            x: round2(s.x),
            y: round2(s.y),
            homeX: round2(s.homeX),
            homeY: round2(s.homeY),
            tx: round2(s.tx),
            ty: round2(s.ty),
            state: s.state,
            timer: round2(s.timer),
            hp: s.hp,
            facing: s.facing ?? 1,
            passengers: Array.isArray(s.passengers) ? s.passengers.filter((id) => liveEntityIds.has(id)) : [],
            targetVillageId: s.targetVillageId ?? null,
            beachhead: s.beachhead ? { x: s.beachhead.x, y: s.beachhead.y } : null,
            bombardTimer: round2(s.bombardTimer),
            targetResource: s.targetResource ?? null,
            targetLand: s.targetLand ? { x: s.targetLand.x, y: s.targetLand.y } : null,
            campaignId: s.campaignId != null && liveCampaignIds.has(s.campaignId) ? s.campaignId : null,
            cargo: { ...s.cargo },
        }));

        const campaigns = Array.from(ai.campaigns ?? [], ([, c]) => ({
            id: c.id,
            villageId: c.villageId,
            targetVillageId: c.targetVillageId,
            tacticId: c.tacticId,
            isNaval: Boolean(c.isNaval),
            isRaid: Boolean(c.isRaid),
            phase: c.phase,
            phaseName: c.phaseName ?? c.phase,
            phaseTime: round2(c.phaseTime ?? 0),
            timer: round2(c.timer ?? 0),
            stageX: round2(c.stageX),
            stageY: round2(c.stageY),
            anchorX: round2(c.anchorX),
            anchorY: round2(c.anchorY),
            marchAngle: round2(c.marchAngle ?? 0),
            commanderId: c.commanderId != null && liveEntityIds.has(c.commanderId) ? c.commanderId : null,
            memberIds: Array.isArray(c.memberIds) ? c.memberIds.filter((id) => liveEntityIds.has(id)) : [],
            vesselId: c.vesselId != null && liveVesselIds.has(c.vesselId) ? c.vesselId : null,
            ...(c.loot ? { loot: { ...c.loot } } : {}),
            ...(c.lootCap != null ? { lootCap: c.lootCap } : {}),
        })).filter((c) => liveVillageIds.has(c.villageId) && liveVillageIds.has(c.targetVillageId));

        return {
            version: SAVE_VERSION,
            savedAt: new Date().toISOString(),
            aiTick: ai.aiTick ?? 0,
            aiTimers: {
                founding: round2(ai.foundingTimer ?? 0),
                diplomacy: round2(ai.diplomacyTimer ?? 0),
                family: round2(ai.familyTimer ?? 0),
                colonize: round2(ai.colonizeTimer ?? 0),
                warfare: round2(ai.warfareTimer ?? 0),
            },
            dangerZones: (ai.dangerZones || []).map((z) => ({ x: round2(z.x), y: round2(z.y), r: round2(z.r), t: round2(z.t) })),
            ufos: (ai.ufos || []).map((u) => ({
                x: round2(u.x), y: round2(u.y), vx: round2(u.vx), vy: round2(u.vy),
                life: round2(u.life), maxLife: round2(u.maxLife),
                beamTimer: round2(u.beamTimer), beamActive: round2(u.beamActive),
            })),
            world: {
                width: w.width,
                height: w.height,
                seed: w.seed,
                preset: w.preset,
                tickCount: w.tickCount,
                rngState: w.rng ? w.rng.state >>> 0 : undefined,
                wind: w.wind ? [round2(w.wind.x), round2(w.wind.y)] : undefined,
                ageIndex: w.ageIndex,
                ageTimer: w.ageTimer ?? 0,
                seasonPhase: w.seasonPhase,
                seasonTimer: w.seasonTimer,
                laws: { ...w.laws },
                types,
                elev,
                temp,
                moist,
                veg,
                burning,
                resources,
                amounts,
                blood,
                paved,
                stilts,
                cleared,
                majorEvents: Array.isArray(w.majorEvents) ? w.majorEvents.slice(0, 80) : [],
                activityEvents: Array.isArray(w.activityEvents) ? w.activityEvents.slice(0, 40) : [],
            },
            villages,
            entities,
            vessels,
            campaigns,
            // Kingdom ids are village ids; times are relative to now (ticks left / ticks since signed).
            treaties: Array.from(ai.treaties ?? [], ([key, t]) => ({
                kingdoms: treatyKingdoms(key),
                type: t.type,
                left: Math.max(0, t.until - ai.aiTick),
                age: Math.max(0, ai.aiTick - t.since),
                terms: t.terms ? saveTerms(t.terms, ai.aiTick) : null,
            })),
            // The war ledger: kingdom pair, ticks since the war began, deaths / towns lost each side
            // (same order as `kingdoms`), war score (positive: the first kingdom is winning).
            wars: Array.from(ai.wars ?? [], ([key, wr]) => ({
                kingdoms: treatyKingdoms(key),
                age: Math.max(0, ai.aiTick - wr.since),
                deaths: [...wr.deaths],
                lost: [...wr.lost],
                score: wr.score,
                ...(wr.callFor != null ? { callFor: wr.callFor } : {}),
            })),
            // Kingdom councils (fifth era on): learned values and visits, sparse; the decree in force.
            councils: Array.from(ai.councils ?? [], ([k, c]) => ({
                kingdom: k,
                arm: c.arm ?? null,
                q: packSparseInt16(c.q),
                n: packCounts(c.n),
                updates: c.updates,
                rewardSum: Number(c.rewardSum.toFixed(4)),
            })),
        };
    }

    /**
     * Restores a serialized object into the running Engine. Validates and rebuilds everything first;
     * throws (SaveValidationError) without touching the live world when the payload is unusable.
     */
    static deserialize(engine, data) {
        const state = SaveManager.buildState(engine.world, data);
        SaveManager._commit(engine, state);
        engine.camera?.fitToWorld?.();
    }

    /**
     * Validates `data` against `world` and builds fresh Village/Building/Entity/Vessel objects plus
     * per-tile arrays. Pure with respect to the live world/AI: objects get ids from a fresh
     * IdCounters (returned as state.ids) and constructor rolls use a throw-away RNG stream.
     */
    static buildState(world, data) {
        const ids = new IdCounters();
        const seedHint = isObj(data) && isObj(data.world) && Number.isInteger(data.world.seed) ? data.world.seed : 1;
        const scratchRng = createSimRng(seedHint ^ 0x5bd1e995);
        const state = withSimRng(scratchRng, () => withSimIds(ids, () => SaveManager._buildState(world, data)));
        state.ids = ids;
        return state;
    }

    static _buildState(world, data) {
        if (!isObj(data) || !isObj(data.world)) fail('missing world payload');
        const version = data.version === undefined ? 1 : data.version;
        if (!Number.isInteger(version) || version < 1 || version > SAVE_VERSION) {
            fail(`unsupported save version ${JSON.stringify(data.version)}`);
        }
        const strictRefs = version >= 5;
        const sw = data.world;
        const W = world.width;
        const H = world.height;
        const N = W * H;

        if (sw.width !== W || sw.height !== H) {
            throw new SaveValidationError(`incompatible grid size (${sw.width}x${sw.height}, expected ${W}x${H})`);
        }

        // ---- World scalars ----
        const ageIndex = int(sw, 'ageIndex', 'world', 0);
        if (ageIndex < 0 || ageIndex >= WORLD_AGES.length) fail(`world.ageIndex out of range (${ageIndex})`);
        const seasonPhase = int(sw, 'seasonPhase', 'world', 0);
        if (seasonPhase < 0 || seasonPhase > 3) fail(`world.seasonPhase out of range (${seasonPhase})`);
        const laws = {};
        if (!absent(sw.laws)) {
            if (!isObj(sw.laws)) fail('world.laws must be an object');
            for (const k of Object.keys(world.laws)) {
                if (typeof sw.laws[k] === 'boolean') laws[k] = sw.laws[k];
            }
        }
        const preset = typeof sw.preset === 'string' && PRESET_IDS.has(sw.preset) ? sw.preset : 'continents';
        const ws = {
            seed: int(sw, 'seed', 'world', world.seed),
            preset,
            tickCount: Math.max(0, int(sw, 'tickCount', 'world', 0)),
            rngState: null,
            ageIndex,
            ageTimer: Math.max(0, num(sw, 'ageTimer', 'world', 0)),
            seasonPhase,
            seasonTimer: Math.max(0, num(sw, 'seasonTimer', 'world', 0)),
            laws,
            majorEvents: sanitizeEvents(sw.majorEvents, 'world.majorEvents', 80),
            activityEvents: sanitizeEvents(sw.activityEvents, 'world.activityEvents', 40),
        };

        // Optional (added within v5): seeded simulation RNG state. Absent -> reseed from seed + tickCount.
        if (!absent(sw.rngState)) {
            const rs = sw.rngState;
            if (!Number.isInteger(rs) || rs < 0 || rs > 0xffffffff) fail(`world.rngState is not a uint32 (${String(rs)})`);
            ws.rngState = rs;
        }
        ws.wind = null;
        if (!absent(sw.wind)) {
            if (!Array.isArray(sw.wind) || sw.wind.length !== 2 || !isFiniteNum(sw.wind[0]) || !isFiniteNum(sw.wind[1])) {
                fail('world.wind must be [x, y] finite numbers');
            }
            ws.wind = { x: sw.wind[0], y: sw.wind[1] };
        }
        const aiTick = absent(data.aiTick) ? null : int(data, 'aiTick', 'save', 0);
        if (aiTick !== null && aiTick < 0) fail('save.aiTick is negative');
        ws.aiTick = aiTick;
        ws.aiTimers = null;
        if (!absent(data.aiTimers)) {
            if (!isObj(data.aiTimers)) fail('save.aiTimers must be an object');
            ws.aiTimers = {
                founding: Math.max(0, num(data.aiTimers, 'founding', 'save.aiTimers', 0)),
                diplomacy: Math.max(0, num(data.aiTimers, 'diplomacy', 'save.aiTimers', 0)),
                family: Math.max(0, num(data.aiTimers, 'family', 'save.aiTimers', 0)),
                colonize: Math.max(0, num(data.aiTimers, 'colonize', 'save.aiTimers', 0)),
                warfare: Math.max(0, num(data.aiTimers, 'warfare', 'save.aiTimers', 0)),
            };
        }
        const dangerZones = [];
        for (let i = 0; i < arr(data, 'dangerZones', 'save').length; i++) {
            const z = data.dangerZones[i];
            const ctx = `dangerZones[${i}]`;
            if (!isObj(z)) fail(`${ctx} is not an object`);
            dangerZones.push({
                x: reqNum(z, 'x', ctx),
                y: reqNum(z, 'y', ctx),
                r: Math.max(0, reqNum(z, 'r', ctx)),
                t: Math.max(0, reqNum(z, 't', ctx)),
            });
        }
        const ufos = [];
        for (let i = 0; i < arr(data, 'ufos', 'save').length; i++) {
            const u = data.ufos[i];
            const ctx = `ufos[${i}]`;
            if (!isObj(u)) fail(`${ctx} is not an object`);
            ufos.push({
                x: reqNum(u, 'x', ctx),
                y: reqNum(u, 'y', ctx),
                vx: reqNum(u, 'vx', ctx),
                vy: reqNum(u, 'vy', ctx),
                life: Math.max(0, reqNum(u, 'life', ctx)),
                maxLife: Math.max(0.1, num(u, 'maxLife', ctx, 11)),
                beamTimer: Math.max(0, num(u, 'beamTimer', ctx, 0.9)),
                beamActive: Math.max(0, num(u, 'beamActive', ctx, 0)),
            });
        }

        // ---- Terrain ----
        if (!Array.isArray(sw.types)) fail('world.types must be an array');
        if (sw.types.length !== N) fail(`terrain length ${sw.types.length}, expected ${N}`);
        const tileType = new Array(N);
        for (let i = 0; i < N; i++) {
            const ti = sw.types[i];
            if (!Number.isInteger(ti) || ti < 0 || ti >= TYPE_LIST.length) fail(`unknown tile type ${JSON.stringify(ti)} at ${i}`);
            tileType[i] = TYPE_LIST[ti];
        }
        const elevation = new Float64Array(N).fill(0.5);
        if (!absent(sw.elev)) {
            if (!Array.isArray(sw.elev) || sw.elev.length !== N) fail('world.elev length mismatch');
            for (let i = 0; i < N; i++) {
                const ev = sw.elev[i];
                if (absent(ev)) continue;
                if (!isFiniteNum(ev)) fail(`world.elev[${i}] is not a finite number`);
                elevation[i] = Math.max(0, Math.min(1, ev / 100));
            }
        }
        const readPctArray = (raw, label) => {
            if (absent(raw)) return null;
            if (!Array.isArray(raw) || raw.length !== N) fail(`world.${label} length mismatch`);
            const out = new Float64Array(N);
            for (let i = 0; i < N; i++) {
                const v = raw[i];
                if (absent(v)) continue;
                if (!isFiniteNum(v)) fail(`world.${label}[${i}] is not a finite number`);
                out[i] = Math.max(0, Math.min(1, v / 100));
            }
            return out;
        };
        const temp = readPctArray(sw.temp, 'temp');
        const moist = readPctArray(sw.moist, 'moist');
        const veg = readPctArray(sw.veg, 'veg');
        const checkIdx = (i, ctx) => {
            if (!Number.isInteger(i) || i < 0 || i >= N) fail(`${ctx} tile index ${JSON.stringify(i)} out of bounds`);
            return i;
        };
        const fireDuration = new Float64Array(N);
        for (const entry of arr(sw, 'burning', 'world')) {
            if (!Array.isArray(entry) || !isFiniteNum(entry[1])) fail('world.burning entry is malformed');
            const bi = checkIdx(entry[0], 'world.burning');
            if (entry[1] > 0) fireDuration[bi] = entry[1];
        }
        const resource = new Array(N).fill(null);
        const resourceAmount = new Array(N).fill(DEFAULT_RESOURCE_AMOUNT);
        for (const entry of arr(sw, 'resources', 'world')) {
            if (!Array.isArray(entry)) fail('world.resources entry is malformed');
            const [ri, rType, rAmt] = entry;
            checkIdx(ri, 'world.resources');
            if (typeof rType !== 'string') fail('world.resources type must be a string');
            if (!absent(rAmt) && !isFiniteNum(rAmt)) fail('world.resources amount is not finite');
            resource[ri] = rType;
            if (isFiniteNum(rAmt)) resourceAmount[ri] = rAmt;
        }
        for (const entry of arr(sw, 'amounts', 'world')) {
            if (!Array.isArray(entry) || !isFiniteNum(entry[1])) fail('world.amounts entry is malformed');
            resourceAmount[checkIdx(entry[0], 'world.amounts')] = entry[1];
        }
        const blood = new Array(N).fill(0);
        for (const entry of arr(sw, 'blood', 'world')) {
            if (!Array.isArray(entry) || !isFiniteNum(entry[1])) fail('world.blood entry is malformed');
            blood[checkIdx(entry[0], 'world.blood')] = entry[1];
        }
        const paved = new Array(N).fill(0);
        for (const entry of arr(sw, 'paved', 'world')) {
            if (!Array.isArray(entry) || !Number.isInteger(entry[1]) || entry[1] < 0 || entry[1] > 3) fail('world.paved entry is malformed');
            paved[checkIdx(entry[0], 'world.paved')] = entry[1];
        }
        const stilts = new Uint8Array(N);
        for (const i of arr(sw, 'stilts', 'world')) stilts[checkIdx(i, 'world.stilts')] = 1;
        const cleared = new Uint8Array(N);
        for (const i of arr(sw, 'cleared', 'world')) cleared[checkIdx(i, 'world.cleared')] = 1;
        const zoneOwner = new Array(N).fill(null);

        const parseTileKey = (key, ctx) => {
            if (typeof key !== 'string') fail(`${ctx} tile key ${JSON.stringify(key)} is not a string`);
            const m = /^(\d+),(\d+)$/.exec(key);
            if (!m) fail(`${ctx} tile key "${key}" is malformed`);
            const x = Number(m[1]);
            const y = Number(m[2]);
            if (x >= W || y >= H) fail(`${ctx} tile key "${key}" out of bounds`);
            return y * W + x;
        };
        const inBoundsCell = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < W && y < H;
        const inBoundsPos = (x, y) => x >= 0 && y >= 0 && x <= W && y <= H;

        // ---- Villages: pass 1 (validate & index ids) ----
        const savedVillages = arr(data, 'villages', 'save');
        const savedEntities = arr(data, 'entities', 'save');
        const savedVessels = arr(data, 'vessels', 'save');
        const oldVillageIds = new Set();
        const oldBuildingIds = new Set();
        for (let i = 0; i < savedVillages.length; i++) {
            const sv = savedVillages[i];
            const ctx = `villages[${i}]`;
            if (!isObj(sv)) fail(`${ctx} is not an object`);
            const vid = int(sv, 'id', ctx, undefined);
            if (vid === undefined) fail(`${ctx}.id is missing`);
            if (oldVillageIds.has(vid)) fail(`${ctx}.id ${vid} is duplicated`);
            oldVillageIds.add(vid);
            const raceDef = RACES[sv.race];
            if (!raceDef || !raceDef.isCivilized || !Array.isArray(raceDef.namePrefixes)) fail(`${ctx}.race "${sv.race}" is not a known civilized race`);
            if (!inBoundsCell(sv.centerX, sv.centerY)) fail(`${ctx} center (${sv.centerX},${sv.centerY}) out of bounds`);
            const tl = int(sv, 'techLevel', ctx, 1);
            if (tl < 1 || tl > MAX_TECH_TIER) fail(`${ctx}.techLevel out of range (${tl})`);
            for (const k of ['techPoints', 'stability', 'successionCount', 'leaderRating', 'warTimer', 'captureProgress', 'festivalSeason']) num(sv, k, ctx, 0);
            if (!absent(sv.timers)) {
                if (!isObj(sv.timers)) fail(`${ctx}.timers must be an object`);
                for (const k of Object.keys(sv.timers)) num(sv.timers, k, `${ctx}.timers`, 0);
            }
            for (const key of arr(sv, 'tiles', ctx)) parseTileKey(key, ctx);
            for (const pair of arr(sv, 'diplomacy', ctx)) {
                if (!Array.isArray(pair) || (pair[1] !== 'peace' && pair[1] !== 'war')) fail(`${ctx}.diplomacy entry is malformed`);
            }
            for (const pair of arr(sv, 'trust', ctx)) {
                if (!Array.isArray(pair) || !isFiniteNum(pair[1])) fail(`${ctx}.trust entry is malformed`);
            }
            if (arr(sv, 'tacticHistory', ctx).some((id) => typeof id !== 'string')) fail(`${ctx}.tacticHistory is malformed`);
            if (!absent(sv.tacticRecord)) {
                if (!isObj(sv.tacticRecord)) fail(`${ctx}.tacticRecord must be an object`);
                for (const [id, r] of Object.entries(sv.tacticRecord)) numberBag(r, { win: 0, loss: 0 }, `${ctx}.tacticRecord.${id}`);
            }
            num(sv, 'raidCooldownLeft', ctx, 0);
            num(sv, 'caravanRaidedLeft', ctx, 0);
            num(sv, 'confederatedCooldownLeft', ctx, 0);
            const govId = str(sv, 'government', ctx, null);
            if (govId !== null && !GOVERNMENTS[govId]) fail(`${ctx}.government "${govId}" is not a known government`);
            num(sv, 'treasury', ctx, 0);
            num(sv, 'unrest', ctx, 0);
            int(sv, 'formerKingdomId', ctx, null);
            int(sv, 'governorId', ctx, null);
            const buildings = arr(sv, 'buildings', ctx);
            for (let j = 0; j < buildings.length; j++) {
                const sb = buildings[j];
                const bctx = `${ctx}.buildings[${j}]`;
                if (!isObj(sb)) fail(`${bctx} is not an object`);
                if (typeof sb.type !== 'string' || !BUILDING_DEFS[sb.type]) fail(`${bctx}.type "${sb.type}" is not a known building type`);
                if (!inBoundsCell(sb.x, sb.y)) fail(`${bctx} position (${sb.x},${sb.y}) out of bounds`);
                num(sb, 'hp', bctx, 0);
                num(sb, 'progress', bctx, 0);
                const bid = int(sb, 'id', bctx, undefined);
                if (bid !== undefined) {
                    if (oldBuildingIds.has(bid)) fail(`${bctx}.id ${bid} is duplicated`);
                    oldBuildingIds.add(bid);
                } else if (strictRefs) {
                    fail(`${bctx}.id is missing`);
                }
            }
        }

        // ---- Entities & vessels: validate ----
        const oldEntityIds = new Set();
        for (let i = 0; i < savedEntities.length; i++) {
            const se = savedEntities[i];
            const ctx = `entities[${i}]`;
            if (!isObj(se)) fail(`${ctx} is not an object`);
            if (typeof se.race !== 'string' || !RACES[se.race]) fail(`${ctx}.race "${se.race}" is not a known race`);
            const x = reqNum(se, 'x', ctx);
            const y = reqNum(se, 'y', ctx);
            if (!inBoundsPos(x, y)) fail(`${ctx} position (${x},${y}) out of bounds`);
            const eid = int(se, 'id', ctx, undefined);
            if (eid !== undefined) {
                if (oldEntityIds.has(eid)) fail(`${ctx}.id ${eid} is duplicated`);
                oldEntityIds.add(eid);
            }
            for (const k of ['hp', 'maxHp', 'age', 'maxAge', 'hunger', 'kills', 'level', 'xp', 'skillLevel', 'skillXp',
                'childrenCount', 'poisonTimer', 'frozenTimer', 'routedTimer', 'armor', 'variant', 'stateTimer', 'fatigue', 'morale']) {
                num(se, k, ctx, 0);
            }
            if (!absent(se.villageId)) {
                if (!Number.isInteger(se.villageId)) fail(`${ctx}.villageId is not an integer`);
                if (strictRefs && !oldVillageIds.has(se.villageId)) fail(`${ctx}.villageId ${se.villageId} does not exist`);
            }
            if (strictRefs) {
                for (const k of ['homeBuildingId', 'workBuildingId']) {
                    if (!absent(se[k]) && !oldBuildingIds.has(se[k])) fail(`${ctx}.${k} ${se[k]} does not exist`);
                }
            }
            if (!absent(se.unitClass) && !UNIT_CLASSES.has(se.unitClass)) fail(`${ctx}.unitClass "${se.unitClass}" is unknown`);
            int(se, 'occupierKingdomId', ctx, null);
            validateMind(se, ctx);
            if (!absent(se.traits) && (!Array.isArray(se.traits) || se.traits.some((t) => typeof t !== 'string'))) fail(`${ctx}.traits is malformed`);
            if (!absent(se.parentIds) && !Array.isArray(se.parentIds)) fail(`${ctx}.parentIds must be an array`);
            numberBag(se.inventory, { wood: 0, stone: 0, food: 0, meat: 0, iron: 0, gold: 0, crystal: 0, herb: 0 }, `${ctx}.inventory`);
        }
        const oldVesselIds = new Set();
        for (let i = 0; i < savedVessels.length; i++) {
            const ss = savedVessels[i];
            const ctx = `vessels[${i}]`;
            if (!isObj(ss)) fail(`${ctx} is not an object`);
            if (typeof ss.race !== 'string' || !RACES[ss.race]) fail(`${ctx}.race "${ss.race}" is not a known race`);
            if (!VESSEL_KINDS.has(ss.kind)) fail(`${ctx}.kind "${ss.kind}" is unknown`);
            if (!absent(ss.state) && !VESSEL_STATES.has(ss.state)) fail(`${ctx}.state "${ss.state}" is unknown`);
            const x = reqNum(ss, 'x', ctx);
            const y = reqNum(ss, 'y', ctx);
            if (!inBoundsPos(x, y)) fail(`${ctx} position out of bounds`);
            for (const k of ['homeX', 'homeY', 'tx', 'ty', 'timer', 'hp', 'facing', 'bombardTimer']) num(ss, k, ctx, 0);
            if (strictRefs && !oldVillageIds.has(ss.villageId)) fail(`${ctx}.villageId ${ss.villageId} does not exist`);
            const sid = int(ss, 'id', ctx, undefined);
            if (sid !== undefined) {
                if (oldVesselIds.has(sid)) fail(`${ctx}.id ${sid} is duplicated`);
                oldVesselIds.add(sid);
            }
            if (!absent(ss.passengers) && (!Array.isArray(ss.passengers) || ss.passengers.some((p) => !Number.isInteger(p)))) fail(`${ctx}.passengers is malformed`);
            if (strictRefs) {
                for (const p of ss.passengers || []) if (!oldEntityIds.has(p)) fail(`${ctx}.passengers -> missing entity ${p}`);
            }
            numberBag(ss.cargo, { fish: 0, pearl: 0, kelp: 0, gold: 0 }, `${ctx}.cargo`);
        }

        const savedTreaties = arr(data, 'treaties', 'save');
        for (let i = 0; i < savedTreaties.length; i++) {
            const st = savedTreaties[i];
            const ctx = `treaties[${i}]`;
            if (!isObj(st)) fail(`${ctx} is not an object`);
            if (!Array.isArray(st.kingdoms) || st.kingdoms.length !== 2 || !st.kingdoms.every(Number.isInteger)) fail(`${ctx}.kingdoms is malformed`);
            if (!TREATY_TYPES.has(st.type)) fail(`${ctx}.type "${st.type}" is unknown`);
            num(st, 'left', ctx, 0);
            num(st, 'age', ctx, 0);
            if (st.type === 'marriage' || st.type === 'vassal') validateTreatyTerms(st.terms, st.kingdoms, `${ctx}.terms`, st.type);
            else if (!absent(st.terms)) validateTreatyTerms(st.terms, st.kingdoms, `${ctx}.terms`, st.type);
        }
        const savedWars = arr(data, 'wars', 'save');
        for (let i = 0; i < savedWars.length; i++) {
            const sw = savedWars[i];
            const ctx = `wars[${i}]`;
            if (!isObj(sw)) fail(`${ctx} is not an object`);
            if (!Array.isArray(sw.kingdoms) || sw.kingdoms.length !== 2 || !sw.kingdoms.every(Number.isInteger) || sw.kingdoms[0] === sw.kingdoms[1]) fail(`${ctx}.kingdoms is malformed`);
            for (const k of ['deaths', 'lost']) {
                if (!Array.isArray(sw[k]) || sw[k].length !== 2 || !sw[k].every((n) => Number.isInteger(n) && n >= 0)) fail(`${ctx}.${k} must be two non-negative integers`);
            }
            if (num(sw, 'age', ctx, 0) < 0) fail(`${ctx}.age is negative`);
            num(sw, 'score', ctx, 0);
            if (!absent(sw.callFor) && !Number.isInteger(sw.callFor)) fail(`${ctx}.callFor is not a kingdom id`);
        }
        const savedCouncils = arr(data, 'councils', 'save');
        for (let i = 0; i < savedCouncils.length; i++) validateCouncil(savedCouncils[i], `councils[${i}]`);
        const savedCampaigns = arr(data, 'campaigns', 'save');
        for (let i = 0; i < savedCampaigns.length; i++) {
            const sc = savedCampaigns[i];
            const ctx = `campaigns[${i}]`;
            if (!isObj(sc)) fail(`${ctx} is not an object`);
            if (!Number.isInteger(sc.id)) fail(`${ctx}.id is not an integer`);
            if (!Number.isInteger(sc.villageId) || !Number.isInteger(sc.targetVillageId)) fail(`${ctx} village refs must be integers`);
            if (typeof sc.tacticId !== 'string') fail(`${ctx}.tacticId must be a string`);
            for (const k of ['phaseTime', 'timer', 'stageX', 'stageY', 'anchorX', 'anchorY', 'marchAngle', 'lootCap']) {
                num(sc, k, ctx, 0);
            }
            if (!absent(sc.memberIds) && (!Array.isArray(sc.memberIds) || sc.memberIds.some((m) => !Number.isInteger(m)))) {
                fail(`${ctx}.memberIds is malformed`);
            }
            if (!absent(sc.commanderId) && !Number.isInteger(sc.commanderId)) fail(`${ctx}.commanderId is not an integer`);
            if (!absent(sc.vesselId) && !Number.isInteger(sc.vesselId)) fail(`${ctx}.vesselId is not an integer`);
        }

        // ================== Build (validation passed; construct fresh objects) ==================
        const villageIdMap = new Map();
        const buildingIdMap = new Map();
        const villages = [];
        for (const sv of savedVillages) {
            const v = new Village(sv.race, sv.centerX, sv.centerY, DETACHED_WORLD);
            villageIdMap.set(sv.id, v.id);
            villages.push(v);
        }
        const mapVillage = (oldId) => (absent(oldId) ? null : (villageIdMap.get(oldId) ?? null));

        for (let i = 0; i < savedVillages.length; i++) {
            const sv = savedVillages[i];
            const v = villages[i];
            const ctx = `villages[${i}]`;
            v.tiles = new Set();
            v.buildings = [];
            v.name = str(sv, 'name', ctx, v.name);
            v.color = str(sv, 'color', ctx, v.color);
            v.techLevel = int(sv, 'techLevel', ctx, 1);
            v.techPoints = num(sv, 'techPoints', ctx, 0);
            v.hasBoats = Boolean(sv.hasBoats);
            v.dynastyName = str(sv, 'dynastyName', ctx, v.dynastyName);
            restoreVillageRl(v, sv, version);
            v.kingdomName = str(sv, 'kingdomName', ctx, v.kingdomName);
            if (typeof sv.isCapital === 'boolean') v.isCapital = sv.isCapital;
            v.stability = num(sv, 'stability', ctx, v.stability);
            v.rulerStatus = str(sv, 'rulerStatus', ctx, v.rulerStatus);
            v.successionCount = num(sv, 'successionCount', ctx, v.successionCount);
            v.leaderName = str(sv, 'leaderName', ctx, v.leaderName);
            v.leaderRating = num(sv, 'leaderRating', ctx, v.leaderRating);
            v.activeDecree = str(sv, 'activeDecree', ctx, v.activeDecree);
            v.taxRate = str(sv, 'taxRate', ctx, v.taxRate);
            v.doctrine = str(sv, 'doctrine', ctx, v.doctrine);
            v.government = str(sv, 'government', ctx, null) ?? governmentFor(v.race, v.techLevel);
            v.treasury = Math.max(0, num(sv, 'treasury', ctx, 0));
            v.unrest = Math.max(0, Math.min(100, num(sv, 'unrest', ctx, 0)));
            v.warTimer = num(sv, 'warTimer', ctx, 0);
            v.captureProgress = Math.max(0, Math.min(100, num(sv, 'captureProgress', ctx, 0)));
            v.activeDefense = str(sv, 'activeDefense', ctx, null);
            v.lastTacticId = str(sv, 'lastTacticId', ctx, null);
            v.tacticHistory = arr(sv, 'tacticHistory', ctx).filter((id) => OFFENSIVE_TACTICS[id]).slice(-TACTIC_MEMORY);
            v.tacticRecord = {};
            for (const [id, r] of Object.entries(isObj(sv.tacticRecord) ? sv.tacticRecord : {})) {
                if (OFFENSIVE_TACTICS[id]) v.tacticRecord[id] = numberBag(r, { win: 0, loss: 0 }, `${ctx}.tacticRecord.${id}`);
            }
            // Cooldowns are saved as ticks left; _commit rebases them on the live AI tick.
            v.raidCooldownUntil = Math.max(0, num(sv, 'raidCooldownLeft', ctx, 0));
            v.caravanRaidedUntil = Math.max(0, num(sv, 'caravanRaidedLeft', ctx, 0));
            v.confederatedUntil = Math.max(0, num(sv, 'confederatedCooldownLeft', ctx, 0));
            v.activeTactic = str(sv, 'activeTactic', ctx, null);
            v.festivalSeason = num(sv, 'festivalSeason', ctx, -1);
            v.treeDebt = Math.max(0, num(sv, 'treeDebt', ctx, 0));
            const tm = isObj(sv.timers) ? sv.timers : {};
            v.expansionTimer = num(tm, 'expansion', `${ctx}.timers`, 0);
            v.growthTimer = num(tm, 'growth', `${ctx}.timers`, 0);
            v.planTimer = num(tm, 'plan', `${ctx}.timers`, 0);
            v.tradeTimer = num(tm, 'trade', `${ctx}.timers`, 0);
            v.decreeTimer = num(tm, 'decree', `${ctx}.timers`, 0);
            v.taskTimer = num(tm, 'task', `${ctx}.timers`, 0);
            v._stateTimer = num(tm, 'state', `${ctx}.timers`, 0);
            v.exploredCells = new Set(arr(sv, 'exploredCells', ctx).filter((k) => typeof k === 'string'));
            v.knownNodes = arr(sv, 'knownNodes', ctx).filter((n) => isObj(n) && isFiniteNum(n.x) && isFiniteNum(n.y)).map((n) => ({ ...n }));
            v.resources = numberBag(sv.resources, Object.fromEntries(Object.keys(v.resources).map((k) => [k, 0])), `${ctx}.resources`);

            for (const key of arr(sv, 'tiles', ctx)) {
                const ti = parseTileKey(key, ctx);
                if (zoneOwner[ti] !== null) continue; // first claimant keeps a doubly-claimed tile
                zoneOwner[ti] = v.id;
                v.tiles.add(`${ti % W},${Math.floor(ti / W)}`);
            }
            for (const sb of arr(sv, 'buildings', ctx)) {
                const b = new Building(sb.type, sb.x, sb.y, v.id, sb.constructed === undefined ? true : Boolean(sb.constructed));
                b.hp = Math.max(0, Math.min(b.maxHp, num(sb, 'hp', 'building', b.maxHp)));
                b.progress = Math.max(0, Math.min(b.buildWork, num(sb, 'progress', 'building', b.buildWork)));
                b.ruined = Boolean(sb.ruined);
                if (b.ruined) b.constructed = false; // older saves kept ruins flagged as constructed
                b.legacy1x1 = version >= FOOTPRINT_SAVE_VERSION && sb.legacy1x1 === true;
                b.styleRace = (typeof sb.styleRace === 'string' && RACES[sb.styleRace]?.isCivilized) ? sb.styleRace : null;
                if (Number.isInteger(sb.id)) buildingIdMap.set(sb.id, b.id);
                v.buildings.push(b);
            }
            v.recalcMaxPop();
        }

        SaveManager._fitFootprints(villages, tileType, W, H);

        // Kingdoms: villages saved under one kingdom id stay one kingdom. Its id is the founding
        // village's new id while that village is still in the kingdom, else the first of its own towns
        // left (not an occupied province), else the first village left.
        const kingdomIdMap = new Map();
        for (let i = 0; i < savedVillages.length; i++) {
            const oldK = savedVillages[i].kingdomId;
            if (!Number.isInteger(oldK) || kingdomIdMap.has(oldK)) continue;
            let leadIdx = savedVillages.findIndex((o) => o.id === oldK && o.kingdomId === oldK);
            if (leadIdx < 0) leadIdx = savedVillages.findIndex((o) => o.kingdomId === oldK && absent(o.formerKingdomId));
            kingdomIdMap.set(oldK, villages[leadIdx >= 0 ? leadIdx : i].id);
        }
        const mapKingdom = (oldK) => (absent(oldK) ? null : (kingdomIdMap.get(oldK) ?? null));

        // Cross-village links (kingdoms, diplomacy, trust, feuds, war targets)
        for (let i = 0; i < savedVillages.length; i++) {
            const sv = savedVillages[i];
            const v = villages[i];
            v.kingdomId = mapKingdom(sv.kingdomId) ?? v.id;
            v.diplomacy = new Map();
            for (const [otherOld, status] of arr(sv, 'diplomacy', 'village')) {
                const other = mapVillage(otherOld);
                if (other !== null && other !== v.id) v.diplomacy.set(other, status);
            }
            v.warTargetVillageId = mapVillage(sv.warTargetVillageId);
            v.reliefTargetVillageId = mapVillage(sv.reliefTargetVillageId);
        }
        const liveKingdoms = new Set(villages.map((v) => v.kingdomId));
        for (let i = 0; i < savedVillages.length; i++) {
            const sv = savedVillages[i];
            const v = villages[i];
            v.trust = new Map();
            for (const [oldK, score] of arr(sv, 'trust', 'village')) {
                const k = mapKingdom(oldK);
                if (k !== null && k !== v.kingdomId && liveKingdoms.has(k)) v.trust.set(k, Math.max(-100, Math.min(100, score)));
            }
            v.bloodFeuds = new Set();
            for (const oldK of arr(sv, 'bloodFeuds', 'village')) {
                const k = mapKingdom(oldK);
                if (k !== null && k !== v.kingdomId && liveKingdoms.has(k)) v.bloodFeuds.add(k);
            }
            const capK = mapKingdom(sv.capturingKingdomId);
            v.capturingKingdomId = capK !== null && liveKingdoms.has(capK) ? capK : null;
            if (v.capturingKingdomId === null) v.captureProgress = 0;
            // A province's former kingdom: remapped while it lives, else a dead realm (it rises to freedom).
            v.formerKingdomId = absent(sv.formerKingdomId) ? null : (mapKingdom(sv.formerKingdomId) ?? DEAD_REALM);
        }
        // Every village of a kingdom holds the kingdom's trust: the lead village's (older saves could
        // leave colonies with a stale copy).
        for (const v of villages) {
            const lead = villages.find((o) => o.id === v.kingdomId && o.kingdomId === v.kingdomId) ?? villages.find((o) => o.kingdomId === v.kingdomId);
            if (lead && lead !== v) v.trust = new Map(lead.trust);
        }

        // Treaties between kingdoms that are still there; times stay relative until _commit.
        const treaties = [];
        for (const st of savedTreaties) {
            const [kA, kB] = st.kingdoms.map(mapKingdom);
            if (kA === null || kB === null || kA === kB) continue;
            let terms = null;
            if (isObj(st.terms)) {
                const tt = st.terms;
                terms = {};
                if (!absent(tt.kind)) terms.kind = tt.kind;
                if (!absent(tt.tributeFrom)) {
                    terms.tributeFrom = mapKingdom(tt.tributeFrom);
                    terms.tributeTo = mapKingdom(tt.tributeTo);
                    terms.priceMult = num(tt, 'priceMult', 'treaty.terms', 1);
                    if (terms.tributeFrom === null || terms.tributeTo === null) continue;
                }
                if (!absent(tt.yearlyMult)) terms.yearlyMult = tt.yearlyMult;
                if (!absent(tt.paymentsLeft)) terms.paymentsLeft = tt.paymentsLeft;
                if (!absent(tt.nextPaymentIn)) terms.nextPaymentIn = tt.nextPaymentIn;
                if (st.type === 'vassal') {
                    terms.overlord = mapKingdom(tt.overlord);
                    terms.vassal = mapKingdom(tt.vassal);
                    terms.paid = num(tt, 'paid', 'treaty.terms', 0);
                    if (terms.overlord === null || terms.vassal === null) continue;
                }
                // Spouses keep their saved entity ids until the entities are built (see below).
                if (st.type === 'marriage') terms.spouses = tt.spouses.map((sp) => ({ oldId: sp.id, from: mapKingdom(sp.from) })).filter((sp) => sp.from !== null);
            }
            treaties.push({ kingdoms: [kA, kB], type: st.type, left: Math.max(0, num(st, 'left', 'treaty', 0)), age: Math.max(0, num(st, 'age', 'treaty', 0)), terms });
        }
        // The war ledger, for kingdom pairs that are both still there (in the mapped kingdoms' order).
        const wars = [];
        for (const sw of savedWars) {
            const [kA, kB] = sw.kingdoms.map(mapKingdom);
            if (kA === null || kB === null || kA === kB) continue;
            const flip = (kA < kB) !== (sw.kingdoms[0] < sw.kingdoms[1]);
            const pair = (x) => (flip ? [x[1], x[0]] : [x[0], x[1]]);
            const callFor = absent(sw.callFor) ? null : mapKingdom(sw.callFor);
            wars.push({ kingdoms: [kA, kB].sort((a, b) => a - b), age: num(sw, 'age', 'war', 0), deaths: pair(sw.deaths), lost: pair(sw.lost), score: (flip ? -1 : 1) * num(sw, 'score', 'war', 0), callFor });
        }

        // Kingdom councils of kingdoms that are still there (one per kingdom; the open horizon restarts).
        const councils = [];
        for (const sc of savedCouncils) {
            const k = mapKingdom(sc.kingdom);
            if (k === null || councils.some(([x]) => x === k)) continue;
            const c = createCouncil();
            unpackSparseInt16(sc.q ?? [], c.q);
            for (let i = 0; i + 1 < (sc.n ?? []).length; i += 2) c.n[sc.n[i]] = sc.n[i + 1];
            c.arm = absent(sc.arm) ? null : sc.arm;
            c.updates = sc.updates ?? 0;
            c.rewardSum = sc.rewardSum ?? 0;
            councils.push([k, c]);
        }

        // ---- Entities ----
        const entityIdMap = new Map();
        const entities = [];
        const rawLinks = [];
        const mapBuilding = (oldId) => (absent(oldId) ? null : (buildingIdMap.get(oldId) ?? null));
        for (let i = 0; i < savedEntities.length; i++) {
            const se = savedEntities[i];
            const ctx = `entities[${i}]`;
            const e = new Entity(se.race, se.x, se.y, mapVillage(se.villageId));
            if (Number.isInteger(se.id)) entityIdMap.set(se.id, e.id);
            e.name = str(se, 'name', ctx, e.name);
            e.maxHp = num(se, 'maxHp', ctx, e.maxHp);
            e.hp = num(se, 'hp', ctx, e.maxHp);
            e.age = Math.max(0, num(se, 'age', ctx, 0));
            e.maxAge = num(se, 'maxAge', ctx, e.maxAge);
            e.hunger = Math.max(0, Math.min(100, num(se, 'hunger', ctx, 0)));
            e.kills = num(se, 'kills', ctx, 0);
            e.level = num(se, 'level', ctx, 1);
            e.xp = num(se, 'xp', ctx, 0);
            e.role = str(se, 'role', ctx, e.role);
            e.caste = str(se, 'caste', ctx, e.caste);
            e.profession = str(se, 'profession', ctx, e.profession);
            e.skillLevel = num(se, 'skillLevel', ctx, e.skillLevel);
            e.skillXp = num(se, 'skillXp', ctx, e.skillXp);
            e.gender = str(se, 'gender', ctx, e.gender);
            e.spouseName = str(se, 'spouseName', ctx, null);
            e.childrenCount = num(se, 'childrenCount', ctx, 0);
            e.isFavorite = Boolean(se.isFavorite);
            e.relic = isObj(se.relic) ? { ...se.relic } : null;
            // Building refs only resolve in saves that recorded building ids (v5+); older saves re-home.
            e.homeBuildingId = mapBuilding(se.homeBuildingId);
            e.workBuildingId = mapBuilding(se.workBuildingId);
            e.corralId = mapBuilding(se.corralId);
            e.clanName = str(se, 'clanName', ctx, e.clanName);
            e.guild = str(se, 'guild', ctx, null);
            if (se.personality !== undefined) e.personality = se.personality;
            if (isObj(se.leaderStats)) e.leaderStats = { ...e.leaderStats, ...numberBag(se.leaderStats, e.leaderStats, `${ctx}.leaderStats`) };
            e.hasReborn = Boolean(se.hasReborn);
            e.slimeGen = int(se, 'slimeGen', ctx, 0);
            e.breedCooldown = Math.max(0, num(se, 'breedCooldown', ctx, 0));
            // Creature home range / lair anchor (older saves: re-anchored where the creature stands).
            if (Number.isFinite(se.homeX) && Number.isFinite(se.homeY)) {
                e.homeX = se.homeX;
                e.homeY = se.homeY;
            }
            // Era beast pressure (optional, absent in older saves: no pack was prowling).
            e.prowlVillageId = mapVillage(Number.isInteger(se.prowlVillageId) ? se.prowlVillageId : null);
            e.prowlFromVillageId = mapVillage(Number.isInteger(se.prowlFromVillageId) ? se.prowlFromVillageId : null);
            e.prowlUntil = Math.max(0, num(se, 'prowlUntil', ctx, 0));
            e.prowlLeaving = Boolean(se.prowlLeaving);
            e.poisonTimer = num(se, 'poisonTimer', ctx, 0);
            e.frozenTimer = num(se, 'frozenTimer', ctx, 0);
            e.routedTimer = num(se, 'routedTimer', ctx, 0);
            e.isBannerBearer = Boolean(se.isBannerBearer);
            e.unitClass = absent(se.unitClass) ? null : se.unitClass;
            e.isMilitia = Boolean(se.isMilitia);
            // Formation slots are saved per entity. Keep the value here so a
            // campaign rebuild cannot silently reorder units during load.
            e.formationSlot = int(se, 'formationSlot', ctx, 0);
            e._formationSlotSaved = Number.isFinite(se.formationSlot);
            e.occupierKingdomId = mapKingdom(se.occupierKingdomId); // a dead occupier kingdom: none
            e.armor = Math.max(0, num(se, 'armor', ctx, 0));
            e.variant = num(se, 'variant', ctx, e.variant);
            if (Array.isArray(se.traits)) e.traits = [...se.traits];
            e.infected = Boolean(se.infected);
            e.inventory = numberBag(se.inventory, e.inventory, `${ctx}.inventory`);
            e.memory.fatigue = Math.max(0, num(se, 'fatigue', ctx, 0));
            e.memory.morale = num(se, 'morale', ctx, e.memory.morale);
            if (!absent(se.stateTimer)) e.stateTimer = Math.max(0, num(se, 'stateTimer', ctx, 0));
            if (se.resting === true) {
                e.state = EntityState.REST;
                e.memory.restReason = REST_REASONS.has(se.restReason) ? se.restReason : null;
            }
            restoreEntityRl(e, se, version);
            if (Number.isInteger(se.loyalty)) e.loyalty = se.loyalty;
            if (isObj(se.goal)) {
                const target = mapKingdom(se.goal.target);
                // Vengeance on a kingdom that no longer exists is dropped, not widened to "anyone".
                if (!(se.goal.kind === 'avenge' && !absent(se.goal.target) && target == null)) {
                    e.goal = { kind: se.goal.kind, progress: se.goal.progress };
                    if (target != null) e.goal.target = target;
                }
            }
            rawLinks.push({ e, spouse: se.spouseId, parents: Array.isArray(se.parentIds) ? se.parentIds : [], affinity: Array.isArray(se.affinity) ? se.affinity : [] });
            entities.push(e);
        }
        const mapEntity = (oldId) => (absent(oldId) ? null : (entityIdMap.get(oldId) ?? null));
        for (const { e, spouse, parents, affinity } of rawLinks) {
            e.spouseId = mapEntity(spouse);
            e.parentIds = parents.map(mapEntity).filter((x) => x !== null);
            e.affinity = affinity.map(([id, a]) => [mapEntity(id), a]).filter((b) => b[0] !== null); // bonds to the departed are dropped
        }
        // Married-in nobles: a spouse gone from the save is dropped from the marriage.
        for (const t of treaties) {
            if (t.terms?.spouses) t.terms.spouses = t.terms.spouses.map((sp) => ({ id: mapEntity(sp.oldId), from: sp.from })).filter((sp) => sp.id !== null);
        }
        for (let i = 0; i < savedVillages.length; i++) {
            villages[i].leaderId = mapEntity(savedVillages[i].leaderId);
            villages[i].lastLeaderId = mapEntity(savedVillages[i].lastLeaderId);
            villages[i].governorId = villages[i].formerKingdomId === null ? null : mapEntity(savedVillages[i].governorId);
        }

        // ---- Vessels (passenger lists are the source of truth for onVesselId) ----
        const vessels = [];
        const entityByNewId = new Map(entities.map((e) => [e.id, e]));
        for (let i = 0; i < savedVessels.length; i++) {
            const ss = savedVessels[i];
            const ctx = `vessels[${i}]`;
            const vid = mapVillage(ss.villageId);
            if (vid === null) continue; // legacy saves only: orphan vessel
            const s = new Vessel(ss.race, ss.kind, vid, ss.x, ss.y);
            s.homeX = num(ss, 'homeX', ctx, ss.x);
            s.homeY = num(ss, 'homeY', ctx, ss.y);
            s.tx = num(ss, 'tx', ctx, ss.x);
            s.ty = num(ss, 'ty', ctx, ss.y);
            s.state = absent(ss.state) ? 'docked' : ss.state;
            s.timer = num(ss, 'timer', ctx, 0);
            s.hp = Math.max(0, Math.min(s.maxHp, num(ss, 'hp', ctx, s.maxHp)));
            s.facing = num(ss, 'facing', ctx, 1) < 0 ? -1 : 1;
            s.bombardTimer = num(ss, 'bombardTimer', ctx, 0);
            s.targetVillageId = mapVillage(ss.targetVillageId);
            s.beachhead = isObj(ss.beachhead) && isFiniteNum(ss.beachhead.x) && isFiniteNum(ss.beachhead.y) ? { x: ss.beachhead.x, y: ss.beachhead.y } : null;
            s.targetResource = typeof ss.targetResource === 'string' ? ss.targetResource : null;
            if (isObj(ss.targetLand) && isFiniteNum(ss.targetLand.x) && isFiniteNum(ss.targetLand.y)) s.targetLand = { x: ss.targetLand.x, y: ss.targetLand.y };
            s.campaignId = null; // remapped below when campaigns are restored
            s.cargo = numberBag(ss.cargo, s.cargo, `${ctx}.cargo`);
            for (const oldP of Array.isArray(ss.passengers) ? ss.passengers : []) {
                const pe = entityByNewId.get(mapEntity(oldP));
                if (!pe || pe.onVesselId != null || s.passengers.length >= s.capacity) continue;
                s.passengers.push(pe.id);
                pe.onVesselId = s.id;
            }
            vessels.push(s);
        }

        // ---- Active campaigns & unit/vessel links ----
        const villageByNewId = new Map(villages.map((v) => [v.id, v]));
        const vesselIdMap = new Map();
        for (let i = 0; i < savedVessels.length && i < vessels.length; i++) {
            const oldVid = savedVessels[i].id;
            if (Number.isInteger(oldVid)) vesselIdMap.set(oldVid, vessels[i].id);
        }
        const campaigns = [];
        const campaignIdMap = new Map();
        for (const sc of savedCampaigns) {
            const attacker = villageByNewId.get(mapVillage(sc.villageId));
            const target = villageByNewId.get(mapVillage(sc.targetVillageId));
            const tactic = OFFENSIVE_TACTICS[sc.tacticId] ?? (sc.isRaid && sc.tacticId === RAID_TACTIC.id ? RAID_TACTIC : null);
            if (!attacker || !target || !tactic) continue;
            const camp = new ArmyGroup(attacker, target, tactic, Boolean(sc.isNaval));
            campaignIdMap.set(sc.id, camp.id);
            camp.isRaid = Boolean(sc.isRaid);
            camp.phase = typeof sc.phase === 'string' ? sc.phase : 'staging';
            camp.phaseName = typeof sc.phaseName === 'string' ? sc.phaseName : camp.phase;
            camp.phaseTime = Math.max(0, num(sc, 'phaseTime', 'campaign', 0));
            camp.timer = Math.max(0, num(sc, 'timer', 'campaign', 0));
            camp.stageX = num(sc, 'stageX', 'campaign', camp.stageX);
            camp.stageY = num(sc, 'stageY', 'campaign', camp.stageY);
            camp.anchorX = num(sc, 'anchorX', 'campaign', camp.anchorX);
            camp.anchorY = num(sc, 'anchorY', 'campaign', camp.anchorY);
            camp.marchAngle = num(sc, 'marchAngle', 'campaign', camp.marchAngle);
            camp.commanderId = mapEntity(sc.commanderId);
            camp.memberIds = arr(sc, 'memberIds', 'campaign').map(mapEntity).filter((id) => id !== null);
            for (let slot = 0; slot < camp.memberIds.length; slot++) {
                const me = entityByNewId.get(camp.memberIds[slot]);
                if (me) {
                    me.campaignId = camp.id;
                    // Legacy saves did not carry a per-entity slot. Reconstruct
                    // those from campaign order while preserving modern saves.
                    if (!me._formationSlotSaved) me.formationSlot = slot;
                }
            }
            if (camp.commanderId !== null && !camp.memberIds.includes(camp.commanderId)) camp.commanderId = camp.memberIds[0] ?? null;
            if (!absent(sc.vesselId)) camp.vesselId = vesselIdMap.get(sc.vesselId) ?? null;
            if (isObj(sc.loot)) camp.loot = numberBag(sc.loot, { food: 0, gold: 0, wood: 0, stone: 0 }, 'campaign.loot');
            if (!absent(sc.lootCap)) camp.lootCap = Math.max(0, num(sc, 'lootCap', 'campaign', 0));
            if (!camp.isRaid) attacker.activeTactic = camp.tacticId;
            campaigns.push(camp);
        }
        for (const e of entities) delete e._formationSlotSaved;
        for (let i = 0; i < savedVessels.length && i < vessels.length; i++) {
            const oldCid = savedVessels[i].campaignId;
            if (Number.isInteger(oldCid) && campaignIdMap.has(oldCid)) {
                vessels[i].campaignId = campaignIdMap.get(oldCid);
            }
        }
        // Clear stale activeTactic when no non-raid campaign survived
        for (const v of villages) {
            if (!campaigns.some((c) => !c.isRaid && c.villageId === v.id)) v.activeTactic = null;
        }

        return {
            world: ws,
            tiles: { tileType, elevation, temp, moist, veg, fireDuration, resource, resourceAmount, blood, paved, stilts, cleared, zoneOwner },
            villages,
            entities,
            vessels,
            campaigns,
            dangerZones,
            ufos,
            treaties,
            wars,
            councils,
        };
    }

    /**
     * Gives every loaded building its footprint, first come first served (Town Halls first, then save
     * order). Every building keeps at least its anchor tile; a building whose full footprint would
     * leave the map, stand on water (bridges excepted) or overlap another building's anchor or
     * footprint is flagged legacy1x1 and stays a single tile. Old (v5) saves land here with every
     * building 1 tile apart; v6 saves fit unchanged.
     */
    static _fitFootprints(villages, tileType, W, H) {
        const taken = new Map(); // tile index -> building
        const all = [];
        for (const v of villages) for (const b of v.buildings) all.push(b);
        all.sort((a, b) => (b.type === BuildingType.TOWN_HALL) - (a.type === BuildingType.TOWN_HALL));
        for (const b of all) {
            const k = b.y * W + b.x;
            if (!taken.has(k)) taken.set(k, b);
        }
        for (const b of all) {
            if (b.legacy1x1) continue;
            const f = getFootprint(b);
            if (f.w === 1 && f.h === 1) continue;
            let fits = b.x + f.w <= W && b.y + f.h <= H;
            for (let dy = 0; fits && dy < f.h; dy++) {
                for (let dx = 0; fits && dx < f.w; dx++) {
                    const k = (b.y + dy) * W + b.x + dx;
                    const owner = taken.get(k);
                    if (owner && owner !== b) fits = false;
                    else if (WATER_TYPES.has(tileType[k]) && b.type !== BuildingType.BRIDGE) fits = false;
                }
            }
            if (!fits) {
                b.legacy1x1 = true;
                continue;
            }
            for (let dy = 0; dy < f.h; dy++) {
                for (let dx = 0; dx < f.w; dx++) taken.set((b.y + dy) * W + b.x + dx, b);
            }
        }
    }

    /** Swaps a fully built state into the live engine. Only plain assignments: cannot fail half-way. */
    static _commit(engine, state) {
        const w = engine.world;
        const ai = engine.ai;
        const ws = state.world;
        w.seed = ws.seed;
        w.rng = createSimRng(ws.rngState === null ? (ws.seed ^ Math.imul(ws.tickCount, 0x9e3779b1)) >>> 0 : ws.seed);
        if (ws.rngState !== null) w.rng.state = ws.rngState;
        const windAngle = windAngleForSeed(ws.seed);
        w.wind = ws.wind ? { x: ws.wind.x, y: ws.wind.y } : { x: Math.cos(windAngle), y: Math.sin(windAngle) };
        w.preset = ws.preset;
        w.tickCount = ws.tickCount;
        w.ageIndex = ws.ageIndex;
        w.ageTimer = ws.ageTimer;
        w.seasonPhase = ws.seasonPhase;
        w.seasonTimer = ws.seasonTimer;
        w.laws = { ...w.laws, ...ws.laws };
        w.majorEvents = ws.majorEvents;
        w.activityEvents = ws.activityEvents;
        w.events = w.majorEvents;
        w.burningTiles.clear();
        w.lavaTiles.clear();
        w.dirtyTiles?.clear?.();

        const T = state.tiles;
        let idx = 0;
        for (let y = 0; y < w.height; y++) {
            for (let x = 0; x < w.width; x++) {
                const t = w.tiles[y][x];
                const type = T.tileType[idx];
                t.type = type;
                t.elevation = T.elevation[idx];
                t.resource = T.resource[idx];
                t.resourceAmount = T.resourceAmount[idx];
                t.blood = T.blood[idx];
                t.paved = T.paved[idx];
                t.hasStilts = T.stilts[idx] === 1;
                t.cleared = T.cleared[idx] === 1;
                t.zoneOwner = T.zoneOwner[idx];
                t.temperature = T.temp ? T.temp[idx] : 0.5;
                t.moisture = T.moist ? T.moist[idx] : (t.isWater() ? 1 : 0.5);
                t.vegetation = T.veg ? T.veg[idx] : (type === TileType.FOREST ? 0.9 : type === TileType.GRASS ? 0.45 : 0);
                const fd = T.fireDuration ? T.fireDuration[idx] : 0;
                if (fd > 0 && !t.isWater() && type !== TileType.LAVA) {
                    t.fireDuration = fd;
                    t.isBurning = true;
                    w.burningTiles.add(t);
                } else {
                    t.fireDuration = 0;
                    t.isBurning = false;
                }
                if (type === TileType.LAVA) w.lavaTiles.add(t);
                idx++;
            }
        }

        const prevAiTick = ai.aiTick ?? 0;
        ai.reset();
        if (state.ids) ai.ids.copyFrom(state.ids);
        ai.aiTick = ws.aiTick !== null ? ws.aiTick : prevAiTick;
        if (ws.aiTimers) {
            ai.foundingTimer = ws.aiTimers.founding;
            ai.diplomacyTimer = ws.aiTimers.diplomacy;
            ai.familyTimer = ws.aiTimers.family;
            ai.colonizeTimer = ws.aiTimers.colonize;
            ai.warfareTimer = ws.aiTimers.warfare;
        }
        ai.dangerZones = (state.dangerZones || []).map((z) => ({ ...z }));
        ai.ufos = (state.ufos || []).map((u) => ({ ...u }));
        ai._activateContext?.();
        ai.spatialGrid?.clear?.();
        for (const v of state.villages) {
            // Saved as ticks left: rebase on the restored AI tick.
            if (v.raidCooldownUntil > 0) v.raidCooldownUntil += ai.aiTick;
            if (v.caravanRaidedUntil > 0) v.caravanRaidedUntil += ai.aiTick;
            if (v.confederatedUntil > 0) v.confederatedUntil += ai.aiTick;
            ai.villages.push(v);
            ai.villageMap.set(v.id, v);
        }
        for (const c of state.campaigns ?? []) ai.campaigns.set(c.id, c);
        for (const t of state.treaties ?? []) {
            let terms = t.terms;
            if (terms && terms.nextPaymentIn != null) {
                terms = { ...terms, nextPayment: ai.aiTick + terms.nextPaymentIn };
                delete terms.nextPaymentIn;
            }
            ai.treaties.set(treatyKey(t.kingdoms[0], t.kingdoms[1], t.type), { type: t.type, since: ai.aiTick - t.age, until: ai.aiTick + t.left, terms });
        }
        for (const wr of state.wars ?? []) {
            const ledger = { since: ai.aiTick - wr.age, deaths: wr.deaths, lost: wr.lost, score: wr.score, rejectedAt: -Infinity };
            if (wr.callFor != null) ledger.callFor = wr.callFor;
            ai.wars?.set(treatyKey(wr.kingdoms[0], wr.kingdoms[1]), ledger);
        }
        for (const [k, c] of state.councils ?? []) ai.councils?.set(k, c);
        for (const e of state.entities) {
            ai.entities.push(e);
            ai.entityMap.set(e.id, e);
        }
        ai.vessels = state.vessels;
        engine.vfx?.resetWorld?.(); // effects of the previous world (decals, meteors, UFO beams…) go with it
        engine.vfx?.syncUfos?.(ai.ufos);
        syncBuildingTiles(w, ai.villages, true);
        w.needsFullRedraw = true;
    }

    static saveToLocalStorage(engine) {
        const payload = SaveManager.serialize(engine);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        return payload;
    }

    /** Writes the autosave slot. Returns true on success; on failure (e.g. quota) warns and returns false. */
    static saveAutosave(engine) {
        try {
            const payload = SaveManager.serialize(engine);
            localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
            return true;
        } catch (err) {
            console.warn('[RE.Rinascita] Autosave failed:', err);
            return false;
        }
    }

    /**
     * Returns the newest stored save (manual slot or autosave, by `savedAt`) as a raw JSON string,
     * or null when none exists. Unparseable entries rank last so a valid save is preferred,
     * but are still returned when they are the only one (so the caller can report the corruption).
     */
    static readLatestRaw(storage = globalThis.localStorage) {
        if (!storage) return null;
        const candidates = [];
        for (const key of [STORAGE_KEY, AUTOSAVE_KEY]) {
            let raw = null;
            try {
                raw = storage.getItem(key);
            } catch {
                raw = null;
            }
            if (!raw) continue;
            let time = -Infinity;
            try {
                const parsed = Date.parse(JSON.parse(raw)?.savedAt);
                time = Number.isFinite(parsed) ? parsed : -1;
            } catch {
                time = -Infinity;
            }
            candidates.push({ raw, time });
        }
        if (candidates.length === 0) return null;
        candidates.sort((a, b) => b.time - a.time);
        return candidates[0].raw;
    }

    /** Loads the newest stored save. Throws NoSaveError when none exists, or the load/validation error. */
    static loadFromLocalStorage(engine) {
        const raw = SaveManager.readLatestRaw();
        if (!raw) throw new NoSaveError();
        const data = JSON.parse(raw);
        SaveManager.deserialize(engine, data);
        return data;
    }

    static exportToJson(engine) {
        const payload = SaveManager.serialize(engine);
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `re-rinascita-${engine.world.preset}-${engine.world.seed}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    static importFromJson(engine, file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const data = JSON.parse(String(reader.result));
                    SaveManager.deserialize(engine, data);
                    resolve(data);
                } catch (err) {
                    reject(err);
                }
            };
            reader.onerror = () => reject(new Error('Failed to read JSON file.'));
            reader.readAsText(file);
        });
    }
}
