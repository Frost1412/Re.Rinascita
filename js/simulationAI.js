/**
 * Agent-based AI System managing Entities, Villages, Buildings,
 * Diplomacy, Village Founding, Population Growth, and Watchtower Defense.
 */

import { CONFIG, TileType } from './config.js';
import { RACES, RaceId, MEAT_FAUNA_RACES, WILD_BREEDING_RACES, habitatCrossesDeepWater, raceBehavior, raceCulture, homelandScore, PERSONALITY_DEFS } from './race.js';
const MEAT_FAUNA_SET = new Set(MEAT_FAUNA_RACES);
import { Building, BUILDING_DEFS, BuildingType, buildingAtTile, buildingCenter, buildingDoorPoint, getFootprint, occupyFootprint, releaseFootprint, syncBuildingTiles } from './building.js';
import { Village, trustTier, treatyKey, treatyKingdoms } from './village.js';
import { Entity, EntityState, BOSS_THREAT_MULT } from './entity.js';
import { Vessel } from './vessel.js';
import { dist, isTileWalkable } from './pathfinding.js';
import {
    ArmyGroup,
    CombatClass,
    assignCombatClass,
    chooseDefensiveDoctrine,
    chooseMonsterDoctrine,
    chooseOffensiveTactic,
    recordTacticOutcome,
    DEFENSIVE_DOCTRINES,
    RAID_TACTIC,
    RAID_MIN_PARTY,
    RAID_MAX_PARTY,
    RAID_LOOT_PER_RAIDER,
    MONSTER_MAX_DRAFT,
    routeCrossesDeepWater,
} from './warfare.js';
import { simRandom, IdCounters, activateSimIds, activateSimRng } from './simContext.js';
import { applyBloodLesson, inheritCulture, inheritVillageCulture, RL_INSIGHT_SECONDS, RL_LESSON_GRACE_SECONDS, RL_LESSON_RADIUS } from './rlBrain.js';
import { updateBeastPressure, PROWL_ALARM_DIST } from './beastPressure.js';
import { DiplomacyMethods, WAR_REASON_EVENTS } from './diplomacy.js';
import { StatecraftMethods, governmentOf, STAB_FESTIVAL, STAB_TOWN_LOST, STAB_TOWN_CEDED } from './statecraft.js';
import { TreatyMethods } from './treaties.js';
import { CouncilMethods } from './council.js';
import { MindAIMethods, colonistScore, topBy, addAffinity, affinityOf, isKin, loyaltyOf, AFFINITY_MARRIAGE, AFFINITY_KIN, LOYALTY_REBEL } from './mind.js';
import { SocialAIMethods } from './social.js';

/** The AI's audio placed at tile coords (x, y) for the next play call; floor keeps big moments audible off-screen. */
function sfxAt(ai, x, y, floor = 0) {
    const a = ai?.audio;
    return a?.at ? a.at(x * ai.world.tileSize, y * ai.world.tileSize, floor ? { floor } : null) : a;
}

/** Spawned civilised people start aged ADULT_AGE_MIN..+SPAN of their lifespan (childhood ends at 0.14). */
const ADULT_AGE_MIN = 0.15;
const ADULT_AGE_SPAN = 0.15;
/** Spawned (not born) wildlife and monsters start at a random age in [0, WILD_SPAWN_AGE_MAX) of their lifespan. */
const WILD_SPAWN_AGE_MAX = 0.45;
/** Wildlife breeding: max births per ecosystem cycle (12 s), mate distance, parent cooldown base (s). */
const WILD_BIRTHS_PER_CYCLE = 4;
const WILD_MATE_RANGE = 7;
const WILD_BREED_COOLDOWN_BASE = 15;
/** Migration-floor order: non-hostile species (prey, guardians) before predators. */
const WILD_MIGRATION_ORDER = Object.freeze([
    ...WILD_BREEDING_RACES.filter((r) => !RACES[r].isHostile),
    ...WILD_BREEDING_RACES.filter((r) => RACES[r].isHostile),
]);
/** Share of the wildlife entity budget the bred species may fill together (rest: sea predators, monsters). */
const WILD_CAPACITY_SHARE = 0.85;
/** Seconds between ecosystem cycles (the colonize timer that calls _updateWildlifeEcosystem). */
const WILD_CYCLE_SECONDS = 12;
/** Slimes split on a violent death while their generation is below this (at most two splits per lineage). */
export const SLIME_MAX_SPLITS = 2;
/** HP per second a burning footprint tile takes off its building. */
export const FIRE_BUILDING_DPS = 3;
/** Raid parties (race culture `raids`): reach, plunder rate per raider per second, time at the target. */
export const RAID_RANGE = 52;
/** A stateless people needs this many adults to found a new homeland; at most this many go. */
export const DIASPORA_MIN_ADULTS = 3;
export const DIASPORA_MAX_SETTLERS = 14;
/** Grown-ups a fleeing last town needs to found a refuge (see _tryExodus); its children grow up there. */
export const EXODUS_MIN_ADULTS = 1;
/** A last town overrun down to this many people sends its refugees away. */
export const EXODUS_POP = 8;
/** Rebels secede only while the world has fewer villages than this (as many as colonies may found). */
export const REBELLION_WORLD_CAP = 18;
/**
 * Buying peace from a bigger enemy kingdom. Trade-first realms (humans) offer tribute once a war has
 * run TRIBUTE_AFTER_SECONDS (war timer) at the base price; any other realm that is not a blood
 * hegemon later and dearer (diplomats 30 s / x1.5, expansionists 50 s / x1.75).
 */
export const TRIBUTE_AFTER_SECONDS = 10;
export const TRIBUTE_TERMS = Object.freeze({
    diplomatic: Object.freeze({ after: 30, priceMult: 1.5 }),
    expansionist: Object.freeze({ after: 50, priceMult: 1.75 }),
});
/** Tribute price: base plus this much per head of the paying kingdom (gold first, then spare food). */
export const TRIBUTE_BASE = 10;
export const TRIBUTE_PER_OWN_HEAD = 1.2;
/** What a tribute is paid in, in order. */
export const TRIBUTE_GOODS = Object.freeze(['gold', 'iron', 'food', 'stone']);
/** Reference truce length (a T2 truce); truces are as long as TRUCE_TICKS_BY_ERA (diplomacy.js) gives for the pair's era. */
export const TRUCE_TICKS = 2000;
/** Imperial war odds against a target whose alliance (allies, or a trader's pact partners) outnumbers the aggressor. */
export const ALLIANCE_DETERRENCE = 0.4;
export const RAID_PLUNDER_RATE = 1.2;
export const RAID_PLUNDER_SECONDS = 20;
/** Ticks between two raids of a village, and how long a raided market's caravans stay home. */
export const RAID_COOLDOWN_TICKS = 600;
export const RAID_CARAVAN_TICKS = 600;
/** Minimum ticks before a confederated realm/village can confederate again (10 years). */
export const CONFEDERATION_COOLDOWN_TICKS = 1200;
/** Harbour trade: food shipped per sale, food the seller keeps back, gold the buyer pays, trust gained. */
export const HARBOR_TRADE_FOOD = 4;
const HARBOR_TRADE_FOOD_RESERVE = 16;
export const HARBOR_TRADE_GOLD = 2;
const HARBOR_TRADE_TRUST = 1;
/** Only kingdoms with a village this close (tiles) to a living boss monster join a crisis pact. */
export const CRISIS_PACT_RADIUS = 24;
/** Mythic bosses whose presence near two warring kingdoms forces a crisis pact. */
const BOSS_RACES = new Set([RaceId.DRAGON, RaceId.KRAKEN, RaceId.CRABZILLA]);

export class AISystem {
    /**
     * @param {import('./world.js').World} world
     */
    constructor(world, audio = null) {
        this.world = world;
        this.audio = audio;

        /** @type {Entity[]} */
        this.entities = [];
        /** @type {Map<number, Entity>} */
        this.entityMap = new Map();

        /** @type {Village[]} */
        this.villages = [];
        /** @type {Map<number, Village>} */
        this.villageMap = new Map();

        // Spatial hash buckets (cellSize = 8 tiles) to avoid O(N^2) neighbor queries
        this.cellSize = 8;
        /** @type {Map<number, Entity[]>} */
        this.spatialGrid = new Map();
        this.aiTick = 0;

        this.maxEntities = 260;
        this.maxCivilizedEntities = 260;
        /**
         * Wild animals & monsters (corral livestock excluded): reserved so citizens never take these slots.
         * Sized so meat game (whose capacities are budget-bound on every map) carries a huntable
         * surplus above its floors.
         */
        this.maxWildlifeEntities = 116;
        /** Corral livestock owned by villages. */
        this.maxLivestockEntities = 48;
        this._speciesCounts = new Map();
        this.foundingTimer = 0;
        this.diplomacyTimer = 0;
        this.familyTimer = 0;
        this.colonizeTimer = 0;
        /** @type {Vessel[]} Race-specific multi-passenger & fishing vessels */
        this.vessels = [];
        /** @type {Map<number, ArmyGroup>} Active coordinated war campaigns */
        this.campaigns = new Map();
        /**
         * Treaties between kingdoms, keyed by the kingdom pair and type (treatyKey in village.js):
         * { type, since, until (aiTick), terms }. Types: truce (terms of a bought truce name its tribute),
         * nap, alliance, marriage (terms.spouses), vassal (terms.overlord / vassal / nextPayment / paid)
         * — see treaties.js.
         * @type {Map<string, {type: string, since: number, until: number, terms: object|null}>}
         */
        this.treaties = new Map();
        /**
         * War ledger, keyed like truces: { since (aiTick), deaths: [a, b], lost: [a, b] (towns),
         * score (positive: the lower kingdom id is winning), rejectedAt, callFor? (the kingdom an ally
         * joined this war for: it ends with that kingdom's peace) } — see diplomacy.js, treaties.js.
         * @type {Map<string, {since: number, deaths: number[], lost: number[], score: number, rejectedAt: number}>}
         */
        this.wars = new Map();
        /**
         * Kingdom councils (civ-intel T7, council.js), fifth era on: kingdom id -> { q, n (learned value
         * and visits per context x decree), arm (the realm's decree), ctx, pending (the open horizon),
         * updates, rewardSum }. Citizens each kingdom lost before old age since the start (the reward's
         * deaths term; not saved: a load opens a fresh horizon).
         */
        this.councils = new Map();
        this._councilDeaths = new Map();
        this.warfareTimer = 0;
        /** @type {{t: number, fn: () => void}[]} Pending timed simulation events (see scheduleSimEvent) */
        this.simEvents = [];
        /** @type {{x: number, y: number, r: number, t: number}[]} Short-lived danger zones creatures avoid (see addDanger) */
        this.dangerZones = [];
        /** @type {{x: number, y: number, vx: number, vy: number, life: number, maxLife: number, beamTimer: number, beamActive: number}[]} Simulation-driven UFO saucers */
        this.ufos = [];

        /** Per-world id counters for entities/buildings/villages/vessels/campaigns (reset with the world). */
        this.ids = new IdCounters();
        this._activateContext();
    }

    /** Seeded simulation RNG stream of this world (owned by World, reseeded on generate / load). */
    get rng() {
        return this.world.rng;
    }

    /** Makes this world's RNG stream and id counters the ones used by simRandom() / nextSimId(). */
    _activateContext() {
        activateSimRng(this.world.rng);
        activateSimIds(this.ids);
    }

    getCampaign(campaignId) {
        if (campaignId == null) return null;
        return this.campaigns.get(campaignId) || null;
    }

    // =========================================================================
    // Object Lifecycle (single place to add/remove entities, villages, vessels & campaigns)
    // =========================================================================

    _getCategoryCounts() {
        let civilized = 0;
        let wildlife = 0;
        let livestock = 0;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (!e.isAlive()) continue;
            if (e.raceDef?.isCivilized) civilized++;
            // Corral livestock belongs to a village and has its own budget, so ranching can never
            // take the wildlife slots (nor citizens' slots).
            else if (e.corralId !== null) livestock++;
            else wildlife++;
        }
        return { civilized, wildlife, livestock };
    }

    /** @param {boolean} [livestock] spawning corral livestock (own budget: maxLivestockEntities) */
    _canSpawnRace(raceId, livestock = false) {
        const counts = this._getCategoryCounts();
        if (livestock) return counts.livestock < this.maxLivestockEntities;
        if (RACES[raceId]?.isCivilized) return counts.civilized < this.maxEntities;
        return counts.wildlife < this.maxWildlifeEntities;
    }

    _getSpeciesCount(raceId) {
        if (this._speciesCounts.has(raceId)) return this._speciesCounts.get(raceId);
        let c = 0;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.isAlive() && e.race === raceId) c++;
        }
        return c;
    }

    /** Adds an entity to the simulation (respects split civilized/wildlife budgets); returns it, or null when at the cap. */
    _registerEntity(entity) {
        if (!this._canSpawnRace(entity.race, entity.corralId !== null)) return null;
        this.entities.push(entity);
        this.entityMap.set(entity.id, entity);
        if (entity.isAlive()) {
            this._speciesCounts.set(entity.race, (this._speciesCounts.get(entity.race) || 0) + 1);
        }
        return entity;
    }

    /**
     * Removes an entity from every index: entities list, entityMap, vessel passenger lists and campaign rosters.
     * @param {Entity} entity
     * @param {number} [index] - Known position in this.entities (skips the lookup)
     */
    /**
     * revo_v29 blood lesson: a citizen killed (not by old age) after a decision teaches its village
     * to fear that (state, action); villagers within RL_LESSON_RADIUS see the insight flash.
     */
    _rlBloodLesson(e) {
        const v = this.villageMap.get(e.villageId);
        // Only a death inside (or just after) the decision window teaches: older choices are not to
        // blame. Timed on the AI clock — the window timer itself stops while reflexes skip _rlTick.
        const sinceDecision = (this.aiTick - e.rl.decidedAtTick) / CONFIG.TICK_RATE;
        if (!v || !(sinceDecision <= e.rl.windowSec + RL_LESSON_GRACE_SECONDS)) return;
        if (!applyBloodLesson(v.rlCulture, e.rl.lastState, e.rl.lastAction, v.techLevel ?? 1)) return;
        const r2 = RL_LESSON_RADIUS * RL_LESSON_RADIUS;
        for (const o of this.entities) {
            if (o === e || !o.rl || o.villageId !== v.id || !o.isAlive()) continue;
            const dx = o.x - e.x;
            const dy = o.y - e.y;
            if (dx * dx + dy * dy > r2) continue;
            o.rl.insightFlash = RL_INSIGHT_SECONDS;
            o.rl.insightType = 'lesson';
        }
    }

    _removeEntity(entity, index = -1) {
        if (entity.rl && entity.villageId != null && !entity.isAlive() && entity.age < entity.maxAge) {
            this._councilDeath(this.villageMap.get(entity.villageId)?.kingdomId);
        }
        const i = index >= 0 && this.entities[index] === entity ? index : this.entities.indexOf(entity);
        if (i >= 0) this.entities.splice(i, 1);
        if (this.entityMap.get(entity.id) === entity) this.entityMap.delete(entity.id);
        if (this._speciesCounts.has(entity.race)) {
            this._speciesCounts.set(entity.race, Math.max(0, (this._speciesCounts.get(entity.race) || 1) - 1));
        }
        for (const s of this.vessels) {
            const k = s.passengers.indexOf(entity.id);
            if (k >= 0) s.passengers.splice(k, 1);
        }
        entity.onVesselId = null;
        const camp = this.getCampaign(entity.campaignId);
        if (camp) {
            camp.memberIds = camp.memberIds.filter((mid) => mid !== entity.id);
            if (camp.commanderId === entity.id) camp.commanderId = camp.memberIds[0] ?? null;
        }
        entity.campaignId = null;
    }

    /** Disbands a campaign: members drop their orders (state IDLE, no target) and the ArmyGroup is deleted. */
    /**
     * Ends a campaign: members return to civilian duty with one last field ration (no starving march
     * home); the attacker remembers the tactic and how the wave ended ('win' | 'loss' | null).
     */
    _disbandCampaign(campaignId, outcome = null) {
        const camp = this.campaigns.get(campaignId);
        if (!camp) return;
        for (const mid of camp.memberIds) {
            const e = this.entityMap.get(mid);
            if (e && e.campaignId === campaignId) {
                e.campaignId = null;
                e.state = EntityState.IDLE;
                e.target = null;
                e.hunger = Math.min(e.hunger, 50);
            }
        }
        const attacker = this.villageMap.get(camp.villageId);
        if (attacker && camp.isRaid) {
            // Raid parties keep no wave-tactic memory. Survivors carry their loot home whether they
            // walked back or the war ended under them (peace, the target fell); a routed party drops it.
            if (outcome !== 'loss' && camp.memberIds.some((id) => this.entityMap.get(id)?.isAlive())) this._deliverRaidLoot(attacker, camp);
        } else if (attacker) {
            recordTacticOutcome(attacker, camp.tacticId, outcome);
            if (attacker.activeTactic === camp.tacticId) attacker.activeTactic = null;
        }
        this.campaigns.delete(campaignId);
    }

    /**
     * A raid party home with its loot: the stores take it in, the warriors earn renown (XP, morale)
     * and the raiding culture's spirits lift (stability).
     */
    _deliverRaidLoot(attacker, camp) {
        let total = 0;
        for (const [k, n] of Object.entries(camp.loot || {})) {
            if (n <= 0) continue;
            attacker.resources[k] = (attacker.resources[k] || 0) + n;
            total += n;
        }
        attacker.raidLoot = (attacker.raidLoot || 0) + total;
        attacker.raidsHome = (attacker.raidsHome || 0) + 1;
        attacker.stability = Math.min(100, (attacker.stability ?? 75) + (total > 0 ? 3 : 1));
        for (const mid of camp.memberIds) {
            const e = this.entityMap.get(mid);
            if (!e) continue;
            e.gainXp(total > 0 ? 10 : 3);
            if (e.memory) e.memory.morale = Math.min(100, (e.memory.morale ?? 70) + 8);
        }
        if (total > 0) this.world.logEvent('war', 'event.raidHome', `${attacker.name} (+${Math.round(total)})`, attacker.centerX, attacker.centerY);
    }

    /**
     * Weakest enemy outpost for a raid: villages at war with `v` within RAID_RANGE tiles, scored by
     * garrison (population, towers), capital status and distance; markets (caravan goods) attract.
     */
    _pickRaidTarget(v) {
        // Raiders leave the town a war wave is marching on to the wave and hit the outposts around it.
        const waveTargets = new Set();
        for (const c of this.campaigns.values()) if (c.villageId === v.id && !c.isRaid) waveTargets.add(c.targetVillageId);
        let best = null;
        let bestScore = Infinity;
        for (const o of this.villages) {
            if (o.kingdomId === v.kingdomId || !v.isAtWarWith(o.id) || waveTargets.has(o.id)) continue;
            const d = dist(v.centerX, v.centerY, o.centerX, o.centerY);
            if (d > RAID_RANGE) continue;
            const towers = o.countActive(BuildingType.WATCHTOWER) + o.countActive(BuildingType.TURRET);
            const score = o.population + towers * 6 + (o.isCapital ? 8 : 0) + d * 0.35 - (o.countActive(BuildingType.MARKET) > 0 ? 6 : 0);
            if (score < bestScore) {
                bestScore = score;
                best = o;
            }
        }
        return best;
    }

    /** Raid upkeep every warfare update: loot while at the target, then carry it home. */
    _advanceRaid(cid, camp, attacker, target, dt) {
        if (camp.phase === 'staging') {
            let staged = 0;
            for (const mid of camp.memberIds) {
                const e = this.entityMap.get(mid);
                if (e && dist(e.x, e.y, camp.stageX, camp.stageY) <= 6) staged++;
            }
            if (camp.timer >= 3.5 || staged >= Math.ceil(camp.memberIds.length * 0.6)) {
                camp.phase = 'marching';
                camp.timer = 0;
            }
            return;
        }
        let near = 0;
        let sx = 0;
        let sy = 0;
        for (const mid of camp.memberIds) {
            const e = this.entityMap.get(mid);
            if (!e) continue;
            sx += e.x;
            sy += e.y;
            if (dist(e.x, e.y, target.centerX + 0.5, target.centerY + 0.5) <= 10) near++;
        }
        if (camp.memberIds.length > 0) {
            camp.anchorX = sx / camp.memberIds.length;
            camp.anchorY = sy / camp.memberIds.length;
        }
        if (camp.phase === 'marching') {
            if (near > 0) {
                camp.phase = 'raiding';
                camp.timer = 0;
            }
        } else if (camp.phase === 'raiding') {
            // Plunder the stores (caravan goods first where a market trades), up to what they can carry.
            const carried = Object.values(camp.loot).reduce((a, b) => a + b, 0);
            let room = camp.lootCap - carried;
            let take = near * RAID_PLUNDER_RATE * dt;
            const hasMarket = target.countActive(BuildingType.MARKET) > 0;
            const order = hasMarket ? ['gold', 'food', 'wood', 'stone'] : ['food', 'gold', 'wood', 'stone'];
            for (const k of order) {
                if (take <= 0 || room <= 0) break;
                const n = Math.min(take, room, Math.max(0, (target.resources[k] || 0) - 2));
                if (n <= 0) continue;
                target.resources[k] -= n;
                camp.loot[k] = (camp.loot[k] || 0) + n;
                take -= n;
                room -= n;
            }
            if (hasMarket && near > 0) target.caravanRaidedUntil = this.aiTick + RAID_CARAVAN_TICKS;
            if (room <= 0.5 || camp.timer >= RAID_PLUNDER_SECONDS) {
                camp.phase = 'returning';
                camp.timer = 0;
            }
        } else if (camp.phase === 'returning') {
            if (dist(camp.anchorX, camp.anchorY, attacker.centerX + 0.5, attacker.centerY + 0.5) <= 7 || camp.timer >= 45) {
                this._disbandCampaign(cid, 'raid_home');
            }
        }
    }

    /** Finds the nearest walkable land tile centre around (x, y) for unloading passengers. */
    _findUnloadSpot(x, y, maxRadius = 12) {
        const tx = Math.floor(x);
        const ty = Math.floor(y);
        for (let r = 0; r <= maxRadius; r++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const tile = this.world.getTile(tx + dx, ty + dy);
                    if (tile && tile.isLand() && isTileWalkable(this.world, tx + dx, ty + dy)) {
                        return { x: tx + dx + 0.5, y: ty + dy + 0.5 };
                    }
                }
            }
        }
        return null;
    }

    /**
     * Removes a vessel, first unloading every passenger still aboard onto the nearest walkable land
     * (near the vessel first, then near its home dock) so nobody is left frozen with a stale onVesselId.
     * @param {number|Vessel} vesselOrIndex
     */
    _discardVessel(vesselOrIndex) {
        const idx = typeof vesselOrIndex === 'number' ? vesselOrIndex : this.vessels.indexOf(vesselOrIndex);
        const s = this.vessels[idx];
        if (!s) return;
        const spot = this._findUnloadSpot(s.x, s.y) || this._findUnloadSpot(s.homeX, s.homeY, 24);
        const ids = s.disembarkAll();
        for (const e of this.entities) {
            if (e.onVesselId === s.id && !ids.includes(e.id)) ids.push(e.id);
        }
        for (let k = 0; k < ids.length; k++) {
            const pe = this.entityMap.get(ids[k]);
            if (!pe || pe.onVesselId !== s.id) continue;
            pe.onVesselId = null;
            pe.path = [];
            if (spot) {
                const ang = (k * 2.39996) % (Math.PI * 2);
                const nx = spot.x + Math.cos(ang) * 0.35;
                const ny = spot.y + Math.sin(ang) * 0.35;
                const ok = isTileWalkable(this.world, Math.floor(nx), Math.floor(ny)) && this.world.getTile(Math.floor(nx), Math.floor(ny))?.isLand();
                pe.x = ok ? nx : spot.x;
                pe.y = ok ? ny : spot.y;
            }
        }
        this.vessels.splice(idx, 1);
    }

    /** Drops trust & blood-feud entries keyed by kingdoms that no longer own any village. */
    _pruneDeadKingdoms() {
        const live = new Set();
        for (const v of this.villages) live.add(v.kingdomId);
        for (const v of this.villages) {
            for (const k of Array.from(v.trust.keys())) if (!live.has(k)) v.trust.delete(k);
            for (const k of Array.from(v.bloodFeuds)) if (!live.has(k)) v.bloodFeuds.delete(k);
        }
        for (const store of [this.treaties, this.wars]) {
            for (const key of Array.from(store.keys())) {
                const [kA, kB] = treatyKingdoms(key);
                if (!live.has(kA) || !live.has(kB)) store.delete(key);
            }
        }
    }

    /**
     * Removes a village and every reference to it: territory, diplomacy/trust/feuds of other villages,
     * war & relief targets, campaigns from or against it, and its vessels (passengers unloaded).
     * @param {Village} village
     */
    _removeVillage(village) {
        const vid = village.id;
        village.clearTerritory(this.world);
        const idx = this.villages.indexOf(village);
        if (idx >= 0) this.villages.splice(idx, 1);
        if (this.villageMap.get(vid) === village) this.villageMap.delete(vid);
        for (const o of this.villages) {
            o.diplomacy.delete(vid);
            o.warIntel?.delete?.(vid);
            if (o.warTargetVillageId === vid) o.warTargetVillageId = null;
            if (o.reliefTargetVillageId === vid) o.reliefTargetVillageId = null;
        }
        for (const [cid, camp] of Array.from(this.campaigns.entries())) {
            if (camp.villageId === vid || camp.targetVillageId === vid) this._disbandCampaign(cid);
        }
        for (let i = this.vessels.length - 1; i >= 0; i--) {
            if (this.vessels[i].villageId === vid) this._discardVessel(i);
        }
        for (const e of this.entities) {
            if (e.villageId === vid) {
                e.villageId = null;
                e.homeBuildingId = null;
                e.workBuildingId = null;
            }
        }
        this._pruneDeadKingdoms();
    }

    /** Rebuilds the spatial hash grid once per tick for O(1) bucket lookups. */
    _rebuildSpatialHash() {
        this.spatialGrid.clear();
        this._speciesCounts.clear();
        const cs = this.cellSize;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (!e.isAlive()) continue;
            this._speciesCounts.set(e.race, (this._speciesCounts.get(e.race) || 0) + 1);
            if (e.onVesselId != null) continue;
            const cx = Math.floor(e.x / cs);
            const cy = Math.floor(e.y / cs);
            const key = (cx << 16) ^ (cy & 0xffff);
            let bucket = this.spatialGrid.get(key);
            if (!bucket) {
                bucket = [];
                this.spatialGrid.set(key, bucket);
            }
            bucket.push(e);
        }
    }

    /** Invokes callback for every alive entity within radius using spatial buckets. */
    _forEntitiesInRadius(qx, qy, radius, cb) {
        const cs = this.cellSize;
        const minCx = Math.floor((qx - radius) / cs);
        const maxCx = Math.floor((qx + radius) / cs);
        const minCy = Math.floor((qy - radius) / cs);
        const maxCy = Math.floor((qy + radius) / cs);

        for (let cy = minCy; cy <= maxCy; cy++) {
            for (let cx = minCx; cx <= maxCx; cx++) {
                const bucket = this.spatialGrid.get((cx << 16) ^ (cy & 0xffff));
                if (!bucket) continue;
                for (let i = 0; i < bucket.length; i++) {
                    cb(bucket[i]);
                }
            }
        }
    }

    /**
     * Audits cross-object references (debug / tests). Returns human-readable violations; empty means consistent.
     * @returns {string[]}
     */
    checkInvariants() {
        const out = [];
        const vesselById = new Map(this.vessels.map((s) => [s.id, s]));
        const liveKingdoms = new Set(this.villages.map((v) => v.kingdomId));
        const buildingById = new Map();
        for (const v of this.villages) for (const b of v.buildings) buildingById.set(b.id, b);

        for (const e of this.entities) {
            if (this.entityMap.get(e.id) !== e) out.push(`entity ${e.id} missing from entityMap`);
            if (e.onVesselId != null) {
                const s = vesselById.get(e.onVesselId);
                if (!s) out.push(`entity ${e.id} aboard missing vessel ${e.onVesselId}`);
                else if (!s.passengers.includes(e.id)) out.push(`entity ${e.id} not in passengers of vessel ${s.id}`);
            }
            for (const key of ['homeBuildingId', 'workBuildingId']) {
                if (e[key] != null && !buildingById.has(e[key])) out.push(`entity ${e.id} ${key} ${e[key]} does not exist`);
            }
            if (e.villageId != null && !this.villageMap.has(e.villageId)) out.push(`entity ${e.id} in missing village ${e.villageId}`);
        }
        const listed = new Set(this.entities);
        for (const [id, e] of this.entityMap) {
            if (!listed.has(e)) out.push(`entityMap entry ${id} not in entities`);
        }
        for (const s of this.vessels) {
            if (!this.villageMap.has(s.villageId)) out.push(`vessel ${s.id} owned by missing village ${s.villageId}`);
        }
        if (this.villages.length !== this.villageMap.size) out.push('villages / villageMap size mismatch');
        for (const v of this.villages) {
            if (this.villageMap.get(v.id) !== v) out.push(`village ${v.id} missing from villageMap`);
            for (const k of v.diplomacy.keys()) if (!this.villageMap.has(k)) out.push(`village ${v.id} diplomacy -> missing village ${k}`);
            for (const k of v.trust.keys()) if (!liveKingdoms.has(k)) out.push(`village ${v.id} trust -> dead kingdom ${k}`);
            for (const k of v.bloodFeuds) if (!liveKingdoms.has(k)) out.push(`village ${v.id} bloodFeud -> dead kingdom ${k}`);
            if (v.warTargetVillageId != null && !this.villageMap.has(v.warTargetVillageId)) out.push(`village ${v.id} warTarget missing`);
            for (const b of v.buildings) {
                if (b.ruined && b.constructed) out.push(`building ${b.id} (${b.type}) ruined && constructed`);
            }
            for (const [k, val] of Object.entries(v.resources)) {
                if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) out.push(`village ${v.id} resource ${k}=${val}`);
            }
        }
        for (const key of this.treaties.keys()) {
            if (!treatyKingdoms(key).every((k) => liveKingdoms.has(k))) out.push(`treaty ${key} -> dead kingdom`);
        }
        for (const key of this.wars.keys()) {
            if (!treatyKingdoms(key).every((k) => liveKingdoms.has(k))) out.push(`war ledger ${key} -> dead kingdom`);
        }
        for (const [cid, camp] of this.campaigns) {
            if (!this.villageMap.has(camp.villageId)) out.push(`campaign ${cid} from missing village ${camp.villageId}`);
            if (!this.villageMap.has(camp.targetVillageId)) out.push(`campaign ${cid} against missing village ${camp.targetVillageId}`);
        }
        return out;
    }

    /** Clears all agents & villages (e.g., when generating a new world). */
    reset() {
        this.ids.reset();
        this._activateContext();
        this.aiTick = 0;
        this.entities = [];
        this.entityMap.clear();
        this.villages = [];
        this.villageMap.clear();
        this.foundingTimer = 0;
        this.diplomacyTimer = 0;
        this.familyTimer = 0;
        this.colonizeTimer = 0;
        this.vessels = [];
        this.campaigns.clear();
        this.treaties.clear();
        this.wars.clear();
        this.councils.clear();
        this._councilDeaths.clear();
        this.warfareTimer = 0;
        this._speciesCounts.clear();
        this._buildingSig = null;
        this.simEvents = [];
        this.dangerZones = [];
        this.ufos = [];
        this._infectedCivCount = 0;
        this._wildlifeCalls = 0;
        this._wildHabitat = null;
        this._wildCaps = null;
        this._wildCountKey = null;
        this._wildCountCache = null;
        if (this.world?.tiles) syncBuildingTiles(this.world, this.villages);
    }

    /** Spawns a deterministic simulation-owned UFO saucer driven by ai.step(dt) and simRandom(). */
    spawnUfo(wx, wy) {
        this._activateContext();
        const angle = simRandom() * Math.PI * 2;
        const ufo = {
            x: wx,
            y: wy,
            vx: Math.cos(angle) * 52,
            vy: Math.sin(angle) * 52,
            life: 11.0,
            maxLife: 11.0,
            beamTimer: 0.9,
            beamActive: 0,
        };
        this.ufos.push(ufo);
        return ufo;
    }

    _updateUfos(dt) {
        if (this.ufos.length === 0) return;
        const ts = this.world.tileSize;
        for (let i = this.ufos.length - 1; i >= 0; i--) {
            const u = this.ufos[i];
            u.life -= dt;
            if (u.life <= 0) {
                this.ufos[i] = this.ufos[this.ufos.length - 1];
                this.ufos.pop();
                continue;
            }
            u.x += u.vx * dt;
            u.y += u.vy * dt + Math.sin(u.life * 4) * 14 * dt;
            u.beamActive = Math.max(0, u.beamActive - dt);
            u.beamTimer -= dt;
            if (u.beamTimer <= 0) {
                u.beamTimer = 1.65;
                u.beamActive = 0.45;
                const tx = Math.floor(u.x / ts);
                const ty = Math.floor(u.y / ts);
                const tile = this.world.getTile(tx, ty);
                if (tile && !tile.isWater()) {
                    tile.type = TileType.ASH;
                    tile.vegetation = 0;
                    this.world.markDirty(tile);
                }
                this.damageEntitiesInRadius(tx + 0.5, ty + 0.5, 2.6, 55, 2.2, false);
                this.damageBuildingsInRadius(tx + 0.5, ty + 0.5, 2.2, 110);
                if (this.vfx) {
                    if (this.vfx.isVisible?.(u.x, u.y)) {
                        this.vfx.emit?.(u.x, u.y + 18, 0, 120, 3, '#72efdd', 0.25, 0, true, true);
                        this.vfx.spawnFlash?.(u.x, u.y + 26, 30, '#72efdd', 0.4);
                    }
                    this.vfx.addShake?.(4, u.x, u.y);
                    this.vfx.spawnExplosion?.(u.x, u.y + 24, 0.75);
                }
                sfxAt(this, tx + 0.5, ty + 0.5)?.playPlasmaZap?.();
            }
        }
    }

    /**
     * Runs `fn` after `delay` simulated seconds, from inside step(): simulation effects of god powers
     * (e.g. a meteor impact) must not depend on the renderer / VFX callbacks running.
     */
    scheduleSimEvent(delay, fn) {
        this.simEvents.push({ t: delay, fn });
    }

    /**
     * Danger map: marks a circular zone (god-power impact, explosion) that creatures flee from and
     * avoid for `seconds` simulated seconds. Burning tiles are read live from the world (dangerAt).
     */
    addDanger(x, y, radius, seconds = 4) {
        if (this.dangerZones.length >= 32) this.dangerZones.shift();
        this.dangerZones.push({ x, y, r: radius, t: seconds });
    }

    _tickDangerZones(dt) {
        if (this.dangerZones.length === 0) return;
        for (const z of this.dangerZones) z.t -= dt;
        this.dangerZones = this.dangerZones.filter((z) => z.t > 0);
    }

    /**
     * Danger score at (x, y): danger zones covering the point (1 at the centre, fading to 0 at the
     * edge; skipped when `zones` is false, e.g. for fearless bosses) plus, for non-fire-immune creatures, burning tiles underfoot (2) and next to it (1 each).
     */
    dangerAt(x, y, fireImmune = false, zones = true) {
        let d = 0;
        for (let i = 0; zones && i < this.dangerZones.length; i++) {
            const z = this.dangerZones[i];
            const dd = Math.hypot(x - z.x, y - z.y);
            if (dd < z.r) d += 1 - dd / z.r;
        }
        if (!fireImmune && this.world.burningTiles.size > 0) {
            const tx = Math.floor(x);
            const ty = Math.floor(y);
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    const t = this.world.getTile(tx + ox, ty + oy);
                    if (t?.isBurning) d += ox === 0 && oy === 0 ? 2 : 1;
                }
            }
        }
        return d;
    }

    /** Centre of the danger around (x, y) (zones in range, burning tiles within 2 tiles), or null. */
    dangerSource(x, y, fireImmune = false, zones = true) {
        let sx = 0;
        let sy = 0;
        let n = 0;
        for (const z of zones ? this.dangerZones : []) {
            if (Math.hypot(x - z.x, y - z.y) < z.r) {
                sx += z.x * 2;
                sy += z.y * 2;
                n += 2;
            }
        }
        if (!fireImmune && this.world.burningTiles.size > 0) {
            const tx = Math.floor(x);
            const ty = Math.floor(y);
            for (let oy = -2; oy <= 2; oy++) {
                for (let ox = -2; ox <= 2; ox++) {
                    const t = this.world.getTile(tx + ox, ty + oy);
                    if (t?.isBurning) {
                        sx += t.x + 0.5;
                        sy += t.y + 0.5;
                        n++;
                    }
                }
            }
        }
        return n > 0 ? { x: sx / n, y: sy / n } : null;
    }

    /** Wild (non-corral) live count of a species, cached per AI tick. */
    getWildSpeciesCount(raceId) {
        const key = `${this.aiTick}:${this.entities.length}`;
        if (this._wildCountKey !== key || !this._wildCountCache) {
            this._wildCountKey = key;
            const c = new Map();
            for (let i = 0; i < this.entities.length; i++) {
                const e = this.entities[i];
                if (e.isAlive() && e.corralId === null && !e.raceDef?.isCivilized) c.set(e.race, (c.get(e.race) || 0) + 1);
            }
            this._wildCountCache = c;
        }
        return this._wildCountCache.get(raceId) || 0;
    }

    /**
     * True if citizens may hunt this animal: wild meat game whose species stays above its wildlife
     * minimum (wildFloor) after the kill, so hunting never pushes a species into the migration floor.
     */
    isHuntableGame(e) {
        if (!e || !e.isAlive() || e.corralId !== null) return false;
        const def = RACES[e.race];
        if (!def || (def.meatYield ?? 0) <= 0 || def.isCivilized) return false;
        return this.getWildSpeciesCount(e.race) > (def.wildFloor ?? 3);
    }

    _runSimEvents(dt) {
        if (this.simEvents.length === 0) return;
        const due = [];
        for (const ev of this.simEvents) {
            ev.t -= dt;
            if (ev.t <= 0) due.push(ev);
        }
        if (due.length === 0) return;
        this.simEvents = this.simEvents.filter((ev) => ev.t > 0);
        for (const ev of due) ev.fn();
    }

    /** Populates a freshly generated world with small starter groups & wildlife. */
    seedStarterWorld() {
        this.reset();
        const civilized = [RaceId.HUMAN, RaceId.ELF, RaceId.DWARF, RaceId.ORC];
        for (const race of civilized) {
            const spot = this._findSuitableLandSpot(race);
            if (spot) {
                for (let i = 0; i < 4; i++) {
                    const ox = spot.x + (simRandom() - 0.5) * 2.2;
                    const oy = spot.y + (simRandom() - 0.5) * 2.2;
                    const tile = this.world.getTile(Math.floor(ox), Math.floor(oy));
                    // Always place starter citizens firmly on dry land!
                    if (tile && tile.isLand()) {
                        this.spawnEntity(race, ox, oy);
                    } else {
                        this.spawnEntity(race, spot.x + 0.5, spot.y + 0.5);
                    }
                }
            }
        }
        // Wildlife ecosystem
        for (let i = 0; i < 6; i++) {
            const s = this._findSuitableLandSpot(RaceId.SHEEP);
            if (s) this.spawnEntity(RaceId.SHEEP, s.x + 0.5, s.y + 0.5);
        }
        for (let i = 0; i < 5; i++) {
            const c = this._findSuitableLandSpot(RaceId.CHICKEN);
            if (c) this.spawnEntity(RaceId.CHICKEN, c.x + 0.5, c.y + 0.5);
        }
        for (let i = 0; i < 4; i++) {
            const cr = this._findBiomeSpot(TileType.SAND);
            if (cr) this.spawnEntity(RaceId.CRAB, cr.x + 0.5, cr.y + 0.5);
        }
        for (let i = 0; i < 2; i++) {
            const b = this._findBiomeSpot(TileType.FOREST);
            if (b) this.spawnEntity(RaceId.BEAR, b.x + 0.5, b.y + 0.5);
        }
        for (let i = 0; i < 2; i++) {
            const w = this._findSuitableLandSpot(RaceId.WOLF);
            if (w) this.spawnEntity(RaceId.WOLF, w.x + 0.5, w.y + 0.5);
        }
        // Rich fantasy continent wildlife & mythical guardians
        const bonusSpawns = [
            [RaceId.DEER, TileType.FOREST, 4],
            [RaceId.BOAR, TileType.FOREST, 3],
            [RaceId.RABBIT, TileType.GRASS, 4],
            [RaceId.FOX, TileType.FOREST, 2],
            [RaceId.PENGUIN, TileType.SNOW, 3],
            [RaceId.SCORPION, TileType.SAND, 3],
            [RaceId.TURTLE, TileType.SAND, 2],
            [RaceId.SLIME, TileType.GRASS, 2],
            [RaceId.UNICORN, TileType.FOREST, 1],
            [RaceId.ENT, TileType.FOREST, 1],
            [RaceId.WISP, TileType.FOREST, 2],
            [RaceId.GRIFFIN, TileType.MOUNTAIN, 1],
        ];
        for (const [rId, biome, cnt] of bonusSpawns) {
            for (let i = 0; i < cnt; i++) {
                const p = this._findBiomeSpot(biome);
                if (p) this.spawnEntity(rId, p.x + 0.5, p.y + 0.5);
            }
        }
    }

    _findBiomeSpot(biomeType) {
        const w = this.world.width;
        const h = this.world.height;
        for (let i = 0; i < 160; i++) {
            const tx = 4 + Math.floor(simRandom() * (w - 8));
            const ty = 4 + Math.floor(simRandom() * (h - 8));
            const tile = this.world.getTile(tx, ty);
            if (tile && tile.type === biomeType) return { x: tx, y: ty };
        }
        return this._findSuitableLandSpot(RaceId.SHEEP);
    }

    _findSuitableLandSpot(raceId) {
        const w = this.world.width;
        const h = this.world.height;
        const def = RACES[raceId];
        const fireImmune = def?.fireImmune ?? false;
        const favored = def?.favoredBiomes || [TileType.GRASS];

        // Civilised races: the best-scoring homeland (homelandScore: forest for elves, mountains
        // for dwarves, open plains and coast for humans, grass / ash for orcs) of 120 samples.
        if (raceCulture(raceId)) {
            let best = null;
            let bestScore = -Infinity;
            for (let i = 0; i < 120; i++) {
                const tx = 6 + Math.floor(simRandom() * (w - 12));
                const ty = 6 + Math.floor(simRandom() * (h - 12));
                const tile = this.world.getTile(tx, ty);
                if (!tile || !tile.isLand() || !isTileWalkable(this.world, tx, ty, fireImmune)) continue;
                if (this.entities.some((e) => e.race !== raceId && dist(e.x, e.y, tx, ty) < 18)) continue;
                const sc = homelandScore(raceId, this.world, tx, ty);
                if (sc > bestScore) {
                    bestScore = sc;
                    best = { x: tx, y: ty };
                }
            }
            if (best) return best;
        }

        // Pass 1: strongly prefer each race's ideal homeland biome (e.g., Elves->Forest, Dwarves->Mountain, Humans->Grass, Orcs->Sand/Ash)
        for (let i = 0; i < 180; i++) {
            const tx = 6 + Math.floor(simRandom() * (w - 12));
            const ty = 6 + Math.floor(simRandom() * (h - 12));
            const tile = this.world.getTile(tx, ty);
            if (!tile || !isTileWalkable(this.world, tx, ty, fireImmune)) continue;
            if (!favored.includes(tile.type)) continue;
            if (this.entities.some((e) => e.race !== raceId && dist(e.x, e.y, tx, ty) < 18)) continue;
            return { x: tx, y: ty };
        }

        // Pass 2: graceful fallback for restricted presets (e.g. Desert World)
        for (let i = 0; i < 120; i++) {
            const tx = 8 + Math.floor(simRandom() * (w - 16));
            const ty = 8 + Math.floor(simRandom() * (h - 16));
            const tile = this.world.getTile(tx, ty);
            if (!tile || !isTileWalkable(this.world, tx, ty, fireImmune)) continue;
            if (tile.type === TileType.SHALLOW_WATER) continue;
            if (this.entities.some((e) => e.race !== raceId && dist(e.x, e.y, tx, ty) < 16)) continue;
            return { x: tx, y: ty };
        }
        return null;
    }

    /** Finds the nearest dry land tile around (tx, ty) for stranded swimmers. */
    findNearestLandTile(tx, ty, maxRadius = 10) {
        for (let r = 1; r <= maxRadius; r++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const tile = this.world.getTile(tx + dx, ty + dy);
                    if (tile && tile.isLand() && tile.type !== TileType.LAVA) {
                        return { x: tx + dx, y: ty + dy };
                    }
                }
            }
        }
        return null;
    }

    /**
     * Spawns a single entity near tile coordinates (tx, ty).
     * @param {number|null} [corralId] spawn as livestock of this Corral (livestock budget)
     */
    spawnEntity(raceId, tx, ty, villageId = null, corralId = null) {
        this._activateContext();
        if (!this._canSpawnRace(raceId, corralId !== null)) return null;
        const def = RACES[raceId];
        if (!def) return null;

        let gx = Math.max(0.5, Math.min(this.world.width - 0.5, tx));
        let gy = Math.max(0.5, Math.min(this.world.height - 0.5, ty));
        // Never spawn inside a building footprint: step out onto its door instead.
        const inside = buildingAtTile(this.world, Math.floor(gx), Math.floor(gy));
        if (inside && this.world.getTile(Math.floor(gx), Math.floor(gy))?.blocked) {
            const door = buildingDoorPoint(inside);
            gx = door.x;
            gy = door.y;
        }
        // Non-land habitats (amphibious, aquatic, flying) may be placed on deep water. Aquatic
        // creatures dropped on land flop back to the nearest water (Entity._rescueFromWater).
        const allowWater = habitatCrossesDeepWater(raceId);
        if (!isTileWalkable(this.world, Math.floor(gx), Math.floor(gy), def.fireImmune, allowWater)) {
            return null;
        }

        const e = new Entity(raceId, gx, gy, villageId);
        // Spawned (not born) people — founders, replenishment, god spawns — arrive as young adults.
        // Births construct their Entity directly and keep age 0.
        if (def.isCivilized) e.age = e.maxAge * (ADULT_AGE_MIN + simRandom() * ADULT_AGE_SPAN);
        // Spawned animals / monsters get a random age so a seeded cohort does not die on one tick.
        // Wildlife births reset this to 0 (see _updateWildlifeEcosystem).
        else {
            e.age = e.maxAge * WILD_SPAWN_AGE_MAX * simRandom();
            // Home range / lair anchor: where the creature was born or first appeared.
            e.homeX = gx;
            e.homeY = gy;
        }
        e.corralId = corralId;
        return this._registerEntity(e);
    }

    getEntity(id) {
        return this.entityMap.get(id) || null;
    }

    /** Finds the closest alive entity near floating grid coordinates (gx, gy). */
    findNearestEntityAt(gx, gy, maxDist = 1.6) {
        let best = null;
        let bestD = maxDist;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (!e.isAlive() || e.memory?.indoors) continue; // out of sight
            const d = dist(e.x, e.y, gx, gy);
            if (d < bestD) {
                bestD = d;
                best = e;
            }
        }
        return best;
    }

    /** Counts living entities by race ID (every race in RACES, zero when absent). */
    getPopulationByRace() {
        const counts = {};
        for (const id of Object.keys(RACES)) counts[id] = 0;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.isAlive() && counts[e.race] !== undefined) {
                counts[e.race]++;
            }
        }
        return counts;
    }

    getVillage(id) {
        return this.villageMap.get(id) || null;
    }

    getBuildingAt(tx, ty) {
        const tile = this.world.getTile(tx, ty);
        if (!tile) return null;
        const indexed = buildingAtTile(this.world, tx, ty);
        if (indexed) return indexed;
        if (tile.zoneOwner === null) return null;
        const v = this.getVillage(tile.zoneOwner);
        return v ? v.getBuildingAt(tx, ty) : null;
    }

    /**
     * Advances all entities, villages, diplomacy, and watchtowers by dt seconds.
     * Uses spatial hashing and staggered AI buckets (20% of units per tick) to
     * keep CPU overhead minimal even with 200+ active agents.
     * @param {number} dt
     */
    step(dt) {
        this._activateContext();
        this.aiTick++;
        // Per-tile building footprints (buildingId / blocked) are re-derived from the building lists
        // whenever any list changes size (and every 20 ticks regardless), so no add/remove path can
        // leave a stale blocker behind. Placement/upgrade/removal also update tiles immediately.
        let sig = this.villages.length;
        for (let i = 0; i < this.villages.length; i++) sig = (Math.imul(sig, 31) + this.villages[i].buildings.length + this.villages[i].id) | 0;
        if (sig !== this._buildingSig || this.aiTick % 20 === 0 || !this.world.buildingIndex) {
            this._buildingSig = sig;
            syncBuildingTiles(this.world, this.villages);
        }
        this._rebuildSpatialHash();
        this._runSimEvents(dt);
        this._updateUfos(dt);
        this._tickDangerZones(dt);
        updateBeastPressure(this);
        let infectedCiv = 0;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.infected && e.raceDef?.isCivilized && e.isAlive()) infectedCiv++;
        }
        /** Infected citizens alive (healthy citizens keep their distance only while > 0). */
        this._infectedCivCount = infectedCiv;

        // 1. Staggered AI updates (20% of units run full FSM update per tick with 5x dt)
        // Guarantees every unit updates cleanly every 5 ticks (~4 Hz decision rate) with ~80% lower CPU cost.
        const bucket = this.aiTick % 5;
        const scaledDt = dt * 5;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.id % 5 === bucket) {
                e.update(scaledDt, this);
            }
        }

        // 2. Remove dead entities (infected rise as Zombies, Phoenix rebirth, Slime split!)
        const newZombies = [];
        const newSlimes = [];
        for (let i = this.entities.length - 1; i >= 0; i--) {
            const e = this.entities[i];
            if (!e.isAlive()) {
                // Phoenix legendary rebirth from ashes (once!)
                if (e.race === RaceId.PHOENIX && !e.hasReborn) {
                    e.dead = false;
                    e.hasReborn = true;
                    e.hp = Math.round(e.maxHp * 0.85);
                    if (e.age >= e.maxAge) e.age = 0; // young again, or old age takes it a second time at once
                    this.vfx?.spawnBurst(e.x * this.world.tileSize, e.y * this.world.tileSize, 12, { color: '#ff9f1c', minSpeed: 15, maxSpeed: 45, size: 2.5, life: 0.7, gravity: -20 });
                    this.vfx?.spawnPillar?.(e.x * this.world.tileSize, e.y * this.world.tileSize, '#ff9f1c', 16, 0.9);
                    this.vfx?.spawnRing?.(e.x * this.world.tileSize, e.y * this.world.tileSize, 28, '#ffd166', 0.55);
                    sfxAt(this, e.x, e.y)?.playPhoenixRebirth?.();
                    this.world.logEvent('festival', 'event.phoenixRebirth', e.name);
                    continue;
                }
                // Slimes split in two on a violent death (not old age), at most SLIME_MAX_SPLITS times per lineage.
                if (e.race === RaceId.SLIME && e.age < e.maxAge && (e.slimeGen ?? 0) < SLIME_MAX_SPLITS) {
                    const gen = (e.slimeGen ?? 0) + 1;
                    newSlimes.push({ x: e.x + 0.3, y: e.y, gen }, { x: e.x - 0.3, y: e.y, gen });
                }
                const deadTile = this.world.getTile(Math.floor(e.x), Math.floor(e.y));
                if (this.world.laws.bloodEffects && deadTile && deadTile.isLand() && deadTile.type !== TileType.LAVA) {
                    deadTile.blood = Math.min(3, (deadTile.blood || 0) + (e.role === 'leader' ? 2 : 1));
                }
                if (this.vfx) {
                    const ts = this.world.tileSize;
                    const wx = e.x * ts;
                    const wy = e.y * ts;
                    this.vfx.spawnDeath?.(wx, wy, e.race, e.role === 'leader', !!e.raceDef?.isCivilized, !!this.world.laws.bloodEffects);
                    if (this.world.laws.bloodEffects) {
                        const bc =
                            e.race === RaceId.ORC ? '#7a1c24' :
                            e.race === RaceId.ZOMBIE ? '#5a189a' :
                            e.race === RaceId.SKELETON ? '#dee2e6' :
                            e.race === RaceId.DEMON ? '#ff6d00' :
                            e.race === RaceId.GOLEM ? '#72efdd' : '#b5172e';
                        this.vfx.spawnBurst(wx, wy, 5, { color: bc, minSpeed: 12, maxSpeed: 38, size: 2, life: 0.45, gravity: 70 });
                    }
                    // Gentle rising soul particle (bright gold for fallen Leaders!)
                    if (e.raceDef.isCivilized) {
                        this.vfx.spawnBurst(wx, wy - 6, e.role === 'leader' ? 4 : 1, {
                            color: e.role === 'leader' ? '#ffd166' : '#cbf3f0',
                            minSpeed: 8,
                            maxSpeed: 16,
                            size: 2,
                            life: 1.0,
                            gravity: -28,
                        });
                    }
                }
                if (e.relic && e.villageId !== null) {
                    // v20.0 Relic Inheritance: pass legendary relic to eldest living child or spouse!
                    const heir = this.entities.find((o) =>
                        o.isAlive() && o.id !== e.id && o.villageId === e.villageId && !o.relic &&
                        ((Array.isArray(o.parentIds) && o.parentIds.includes(e.id)) || o.id === e.spouseId)
                    );
                    if (heir) {
                        heir.relic = { ...e.relic, inheritedFrom: e.name };
                        this.world.logEvent('crown', 'event.relicInherit', `${e.relic.name} → ${heir.name}`, heir.x, heir.y);
                    }
                }
                if (e.role === 'leader' && e.villageId !== null) {
                    const v = this.villageMap.get(e.villageId);
                    if (v) {
                        const key = (v.leaderRating ?? 5) >= 7 ? 'event.stateFuneral' : 'event.rulerDied';
                        this.world.logEvent('skull', key, `${v.name}: ${e.name}`, v.centerX, v.centerY);
                        sfxAt(this, v.centerX + 0.5, v.centerY + 0.5, 0.3)?.playRoyalFuneral?.();
                        this.crowdReact(v.centerX + 0.5, v.centerY + 0.5, 14, 'mourn', { villageId: v.id, seconds: 5 });
                        // Remember the fallen ruler so the election can favour their children.
                        v.lastLeaderId = e.id;
                        v.leaderId = null;
                    }
                }
                if (e.rl && e.villageId !== null && e.age < e.maxAge) this._rlBloodLesson(e);
                if (e.raceDef.isCivilized) {
                    this._recordWarDeath(e);
                    // Those standing by bow their heads.
                    if (e.villageId !== null) this.crowdReact(e.x, e.y, 3.5, 'mourn', { villageId: e.villageId, chance: 0.6, exceptId: e.id });
                }
                if (e.infected && e.race !== RaceId.ZOMBIE && e.race !== RaceId.DEMON) {
                    newZombies.push({ x: e.x, y: e.y });
                }
                this._removeEntity(e, i);
            }
        }
        for (const z of newZombies) {
            this.spawnEntity(RaceId.ZOMBIE, z.x, z.y, null);
        }
        for (const s of newSlimes) {
            const child = this.spawnEntity(RaceId.SLIME, s.x, s.y, null);
            if (child) {
                child.slimeGen = s.gen;
                child.age = 0;
            }
        }

        // 3. Recompute village populations & group members in ONE O(N) pass
        const membersByVillage = new Map();
        for (let i = 0; i < this.villages.length; i++) {
            const v = this.villages[i];
            v.population = 0;
            membersByVillage.set(v.id, []);
        }
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (e.villageId !== null) {
                const v = this.villageMap.get(e.villageId);
                if (v) {
                    v.population++;
                    if (e.isAlive()) membersByVillage.get(v.id).push(e);
                } else {
                    e.villageId = null;
                    e.homeBuildingId = null;
                    e.workBuildingId = null;
                }
            }
        }

        for (let i = this.villages.length - 1; i >= 0; i--) {
            const v = this.villages[i];
            if (v.population <= 0) {
                // v26.0 If wiped out by an invading army, TRANSFER THE CITY to the conqueror with an Occupation Garrison instead of deleting it!
                if (v.isAtWar()) {
                    const conquerors = [];
                    let captor = null;
                    this._forEntitiesInRadius(v.centerX + 0.5, v.centerY + 0.5, 14, (e) => {
                        if (e.isAlive() && e.villageId !== null && e.role !== 'leader' && v.isAtWarWith(e.villageId)) { // a king is no garrison
                            conquerors.push(e);
                            if (!captor) captor = this.villageMap.get(e.villageId);
                        }
                    });
                    if (captor && conquerors.length > 0) {
                        const oldHall = v.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
                        if (oldHall && !oldHall.ruined) oldHall.takeDamage(oldHall.maxHp + 10);
                        const garrison = conquerors.filter((e) => this.villageMap.get(e.villageId)?.kingdomId === captor.kingdomId).slice(0, Math.min(4, Math.max(2, Math.floor(conquerors.length * 0.35))));
                        for (const g of garrison) {
                            g.occupierKingdomId = captor.kingdomId; // the captor's men, told apart from locals by origin
                            g.villageId = v.id;
                            g.campaignId = null;
                            g.homeBuildingId = null;
                            g.workBuildingId = null;
                        }
                        v.population = garrison.length;
                        this._conquerVillage(v, captor, garrison);
                        continue;
                    }
                }
                this._removeVillage(v);
                continue;
            }

            v.expansionTimer += dt;
            v.planTimer += dt;
            v.growthTimer += dt;

            if (v.expansionTimer >= 2.2) {
                v.expansionTimer = 0;
                if (this.world.laws.expansion) {
                    v.tryExpand(this.world);
                    v._bridgeCooldown = (v._bridgeCooldown || 0) + 1;
                    if (v._bridgeCooldown >= 3) {
                        v._bridgeCooldown = 0;
                        v.tryBuildSmartBridge(this.world);
                    }
                }
            }

            if (v.planTimer >= 2.8) {
                v.planTimer = 0;
                if (this.world.laws.expansion) v.tryPlanBuilding(this.world);
            }

            // Assign roles & run Royal Succession / Stability / Assassination / Rebellion
            const members = membersByVillage.get(v.id) || [];
            v._members = members;
            // Children never hold adult roles (e.g. from an older save): send them back to play.
            for (const m of members) {
                if (m.isChild() && (m.role === 'soldier' || m.role === 'scout' || m.role === 'leader')) {
                    if (m.role === 'leader' && v.leaderId === m.id) v.leaderId = null;
                    m.role = 'worker';
                    m.caste = 'worker';
                    m.isBannerBearer = false;
                    m.unitClass = null;
                }
            }
            const curLeader = members.find((m) => m.role === 'leader') || null;
            if (!curLeader && members.length > 0) {
                this._electWithClaims(v, members, v.leaderName !== '');
            } else if (curLeader) {
                v.leaderId = curLeader.id;
                v.leaderName = curLeader.name;
                v.refreshRulerStatus(curLeader.getLeaderScore());
            }

            // v11.0 Living Civilization Brain: King Decree (every 5s) & Task Board (every 1s)
            v.decreeTimer = (v.decreeTimer ?? 0) + dt;
            if (v.decreeTimer >= 5.0) {
                v.decreeTimer = 0;
                v.evaluateDecree(this.world, this);
            }
            v.taskTimer = (v.taskTimer ?? 0) + dt;
            if (v.taskTimer >= 1.0) {
                v.taskTimer = 0;
                v.refreshTaskBoard(this.world, this);
            }

            // Assign stable professions matching citizen personality, else from the race's culture
            // pool (human farmers, dwarven miners, elven scholars and foresters, orc herders).
            const profPool = raceCulture(v.race)?.professions || ['builder', 'lumberjack', 'miner', 'farmer', 'fisher', 'scholar', 'healer'];
            for (let mi = 0; mi < members.length; mi++) {
                const m = members[mi];
                if (m.role !== 'worker') continue;
                if (m.profession && m.profession !== 'laborer' && m.profession !== 'builder') continue;
                if (m.personality === 'scholar' || m.personality === 'mystic') m.profession = 'scholar';
                else if (m.personality === 'kind' || m.personality === 'pacifist') m.profession = 'healer';
                else if (m.personality === 'diligent') m.profession = 'builder';
                else m.profession = profPool[m.id % profPool.length];
            }

            // Appoint 1–2 dedicated Scouts (prefers 'explorer' / 'brave' personality, boosted by ScoutPost)
            const scoutCap = v.countActive(BuildingType.SCOUT_POST) > 0 ? 2 : (members.length >= 6 ? 1 : 0);
            let scoutCount = 0;
            for (const m of members) if (m.role === 'scout') scoutCount++;
            if (scoutCount < scoutCap && members.length >= 4) {
                const candidate = members.find((m) => m.role === 'worker' && !m.isChild() && (m.personality === 'explorer' || m.personality === 'brave'))
                    || members.find((m) => m.role === 'worker' && !m.isChild());
                if (candidate) {
                    candidate.role = 'scout';
                    candidate.scoutPhase = 'depart';
                }
            }

            // Periodic society stability drift based on ruler competence
            if (simRandom() < dt * 0.14) {
                if (v.leaderRating >= 7.5) {
                    v.stability = Math.min(100, v.stability + 2);
                } else if (v.leaderRating < 4.2) {
                    v.stability = Math.max(0, v.stability - 2.5);
                } else {
                    v.stability = Math.min(100, v.stability + (v.stability < 65 ? 1 : 0));
                }
                v.refreshRulerStatus(v.leaderRating);

                // Royal Assassination / Coup when stability is critically low & ruler is weak!
                // The government sets the odds and how weak a ruler must be (a warlord falls sooner).
                const govt = governmentOf(v.government);
                const coupChance = this._coupChance(v, members, curLeader);
                if (curLeader && v.leaderRating < govt.coupRating && v.stability < 25 && members.length >= 4 && simRandom() < coupChance) {
                    const challengers = members.filter((m) => m.id !== curLeader.id && !m.isChild());
                    // The usurper: martial, ambitious, set on the throne, and no friend of the ruler.
                    const claim = (m) => m.leaderStats.warfare + m.kills + (m.personality === 'ambitious' ? 4 : 0) +
                        (m.goal?.kind === 'throne' ? 4 + 4 * m.goal.progress : 0) + Math.max(0, LOYALTY_REBEL - loyaltyOf(m)) / 10;
                    challengers.sort((a, b) => claim(b) - claim(a));
                    const usurper = challengers[0];
                    if (usurper) {
                        this.world.logEvent('war', 'event.coup', `${v.name}: ${usurper.name} → ${curLeader.name}`);
                        this.vfx?.spawnExplosion((v.centerX + 0.5) * this.world.tileSize, (v.centerY + 0.5) * this.world.tileSize, 0.7);
                        this.vfx?.spawnPillar?.((v.centerX + 0.5) * this.world.tileSize, (v.centerY + 0.5) * this.world.tileSize, '#ff595e', 18, 0.95);
                        sfxAt(this, v.centerX + 0.5, v.centerY + 0.5, 0.3)?.playCoupAlarm?.();
                        curLeader.role = 'soldier';
                        curLeader.caste = 'worker';
                        curLeader.takeDamage(curLeader.maxHp * 0.6);
                        if (v.governorId === curLeader.id) v.governorId = null; // the captor's governor is overthrown
                        usurper.role = 'leader';
                        usurper.caste = 'leader';
                        v.leaderId = usurper.id;
                        v.leaderName = usurper.name;
                        v.successionCount++;
                        v.stability = Math.min(100, v.stability + 15);
                        v.refreshRulerStatus(usurper.getLeaderScore());
                    }
                }
                // A charismatic ruler (stabilityBonus) steadies the realm.
                const stab = curLeader?.personality ? PERSONALITY_DEFS[curLeader.personality]?.stabilityBonus : 0;
                if (stab) v.stability = Math.min(100, v.stability + stab);
            }

            this._tryRebellion(v, members, dt);
            // civ-intel T4: the state day (government, treasury, stability, occupation unrest, uprisings).
            this._stateTick(v, members, dt);

            // Dynamic Military Mobilization: 25% peace -> 42% war -> 50% Blood Feud total war! Martial
            // cultures (aggression) keep a bigger standing army in peace (orc 0.3, elf 0.2); at war every
            // people mobilises alike; an unpaid army shrinks (see _levyRatio).
            const soldierRatio = this._levyRatio(v);
            const targetSoldiers = Math.max(1, Math.floor(members.length * soldierRatio));
            let soldierCount = members.filter((m) => m.role === 'soldier').length;
            for (const m of members) {
                if (soldierCount >= targetSoldiers) break;
                if (m.role === 'worker' && !m.isChild()) {
                    m.role = 'soldier';
                    if (m.caste !== 'noble') m.caste = 'soldier';
                    soldierCount++;
                }
            }
            // Demobilisation: at peace (no war, no defence under way) the surplus above the peacetime
            // quota goes back to civilian work, one soldier per second, rookies (fewest kills) first.
            v._demobTimer = (v._demobTimer ?? 0) + dt;
            if (v._demobTimer >= 1.0) {
                v._demobTimer = 0;
                if (!v.isAtWar() && !v.activeDefense && v.reliefTargetVillageId === null && soldierCount > targetSoldiers + 1) {
                    let pick = null;
                    for (const m of members) {
                        if (m.role !== 'soldier' || m.campaignId != null || m.onVesselId != null || m.state === EntityState.DEFEND) continue;
                        if (!pick || (m.kills ?? 0) < (pick.kills ?? 0) || ((m.kills ?? 0) === (pick.kills ?? 0) && m.id > pick.id)) pick = m;
                    }
                    if (pick) {
                        pick.role = 'worker';
                        if (pick.caste === 'soldier') pick.caste = 'worker';
                        pick.isBannerBearer = false;
                        pick.unitClass = null;
                        pick.workBuildingId = null;
                        pick.memory.holdFromId = null;
                        pick.syncMilitaryStats(v);
                        soldierCount--;
                    }
                }
            }
            // Assign 1 Banner Bearer (War Standard) + balanced Combat Classes & military stats!
            const soldiers = members.filter((m) => m.role === 'soldier');
            let hasBanner = false;
            for (const s of soldiers) {
                if (s.isBannerBearer && !hasBanner) hasBanner = true;
                else s.isBannerBearer = false;
                if (!s.unitClass) s.unitClass = assignCombatClass(s, v, soldiers);
                s.syncMilitaryStats(v);
            }
            if (!hasBanner && soldiers.length > 0) {
                soldiers[0].isBannerBearer = true;
            }
            for (const m of members) {
                if (m.role !== 'soldier') m.syncMilitaryStats(v);
            }

            // v23.0 Assign Fixed Homes: move citizens OUT of Town Hall into newly built Houses (max 4 per House, keeping families together!)
            const realHouses = v.buildings.filter((b) => b.constructed && !b.ruined && b.type === BuildingType.HOUSE);
            const townHall = v.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
            const houses = realHouses.length > 0 ? realHouses : (townHall ? [townHall] : []);
            // Home/job/guild assignment runs at ~1 Hz (first pass immediately) instead of every tick.
            v._assignTimer = (v._assignTimer ?? 1) + dt;
            const runAssignment = v._assignTimer >= 1.0;
            if (runAssignment) v._assignTimer = 0;
            if (houses.length === 0 && runAssignment) {
                // No house and no hall: nothing to live in, so drop stale (foreign / demolished) homes.
                for (const m of members) if (m.homeBuildingId !== null) m.homeBuildingId = null;
            }
            if (houses.length > 0 && runAssignment) {
                const occupancy = new Map();
                for (const m of members) {
                    if (m.homeBuildingId !== null) occupancy.set(m.homeBuildingId, (occupancy.get(m.homeBuildingId) || 0) + 1);
                }
                const houseIds = new Set(houses.map((h) => h.id));
                const activeBuildingIds = new Set();
                for (const b of v.buildings) if (b.constructed && !b.ruined) activeBuildingIds.add(b.id);
                // Workers per building, computed once per village pass and kept current as jobs are handed out.
                let workLoad = null;
                for (let mi = 0; mi < members.length; mi++) {
                    const m = members[mi];
                    const stuckInHall = realHouses.length > 0 && townHall && m.homeBuildingId === townHall.id;
                    const invalidHome = m.homeBuildingId === null || !houseIds.has(m.homeBuildingId);
                    if (invalidHome || stuckInHall) {
                        const spouse = m.spouseId !== null ? this.entityMap.get(m.spouseId) : null;
                        const parent = (m.parentIds?.length > 0) ? this.entityMap.get(m.parentIds[0]) : null;
                        // A spouse's / parent's home is only shared when it is one of this village's homes.
                        if (spouse && spouse.villageId === v.id && houseIds.has(spouse.homeBuildingId) && (!realHouses.length || spouse.homeBuildingId !== townHall?.id)) {
                            m.homeBuildingId = spouse.homeBuildingId;
                        } else if (parent && parent.villageId === v.id && houseIds.has(parent.homeBuildingId) && (!realHouses.length || parent.homeBuildingId !== townHall?.id)) {
                            m.homeBuildingId = parent.homeBuildingId;
                        } else {
                            // Pick the least-occupied House (spreads population evenly across all neighborhoods!)
                            const bestHouse = houses.reduce((a, b) => ((occupancy.get(a.id) || 0) <= (occupancy.get(b.id) || 0) ? a : b));
                            m.homeBuildingId = bestHouse.id;
                        }
                        occupancy.set(m.homeBuildingId, (occupancy.get(m.homeBuildingId) || 0) + 1);
                    }
                    // v26.0 Load-Balanced Workplace Assignment (fixes .find() pileup into first Farm/Mine!)
                    if (m.role === 'worker' && !m.isChild?.()) {
                        const hasValidWork = m.workBuildingId !== null && activeBuildingIds.has(m.workBuildingId);
                        if (!hasValidWork) {
                            const matchTypes =
                                m.profession === 'farmer' ? [BuildingType.FARM, BuildingType.WINDMILL, BuildingType.GREENHOUSE] :
                                m.profession === 'miner' ? [BuildingType.MINE, BuildingType.QUARRY, BuildingType.SMITHY, BuildingType.FOUNDRY] :
                                m.profession === 'scholar' ? [BuildingType.LIBRARY, BuildingType.ACADEMY, BuildingType.UNIVERSITY, BuildingType.OBSERVATORY] :
                                m.profession === 'fisher' ? [BuildingType.FISHING_HUT, BuildingType.HARBOR, BuildingType.DOCKYARD] :
                                [BuildingType.WORKSHOP, BuildingType.MARKET, BuildingType.WOOD_HUT];
                            const candidates = v.buildings.filter((b) => b.constructed && !b.ruined && matchTypes.includes(b.type));
                            if (!workLoad) {
                                workLoad = new Map();
                                for (const om of members) {
                                    if (om.workBuildingId !== null) workLoad.set(om.workBuildingId, (workLoad.get(om.workBuildingId) || 0) + 1);
                                }
                            }
                            if (m.workBuildingId !== null) workLoad.set(m.workBuildingId, (workLoad.get(m.workBuildingId) || 0) - 1);
                            if (candidates.length > 0) {
                                candidates.sort((a, b) => (workLoad.get(a.id) || 0) - (workLoad.get(b.id) || 0));
                                m.workBuildingId = candidates[0].id;
                                workLoad.set(m.workBuildingId, (workLoad.get(m.workBuildingId) || 0) + 1);
                            } else {
                                m.workBuildingId = null;
                            }
                        }
                    }
                    // v20.0 Guild affiliation & Master Apprenticeship!
                    if (m.caste === 'noble' || m.role === 'leader') m.guild = 'council';
                    else if (m.profession === 'scholar') m.guild = 'scholar';
                    else if (m.profession === 'scout' || m.profession === 'fisher') m.guild = 'navigator';
                    else if (m.role === 'worker') m.guild = 'artisan';
                }
            }
            if (houses.length > 0) {
                // Master artisans/scholars (skillLevel >= 4) mentor nearby youths (skillLevel === 1)
                const masters = members.filter((m) => (m.skillLevel ?? 1) >= 4);
                if (masters.length > 0 && simRandom() < dt * 0.4) {
                    for (const master of masters) {
                        const apprentice = members.find((y) => y.id !== master.id && (y.skillLevel ?? 1) === 1 && dist(y.x, y.y, master.x, master.y) < 3.5);
                        if (apprentice) apprentice.gainSkillXp(8);
                    }
                }
            }

            // Harbor Trade Routes (see _tryHarborTrade)
            v.tradeTimer += dt;
            if (v.tradeTimer >= 18 && v.countActive(BuildingType.HARBOR) > 0) {
                v.tradeTimer = 0;
                this._tryHarborTrade(v);
            }

            // v26.0 Realistic City Siege & Capture Progress (0..100%) — replaces impossible members.length <= 2!
            if (v.isAtWar()) {
                const hall = v.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
                const hallDown = !hall || hall.ruined || hall.hp <= 0;
                const liveCoreTowers = v.buildings.filter((b) =>
                    b.constructed && !b.ruined && b.hp > 0 &&
                    (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET) &&
                    dist(buildingCenter(b).x, buildingCenter(b).y, v.centerX + 0.5, v.centerY + 0.5) <= 5.5
                ).length;

                let attackersInCore = 0;
                let defendersInCore = 0;
                let leadCaptor = null;
                this._forEntitiesInRadius(v.centerX + 0.5, v.centerY + 0.5, 7.2, (e) => {
                    if (!e.isAlive() || e.villageId === null) return;
                    if (v.isAtWarWith(e.villageId)) {
                        attackersInCore++;
                        if (!leadCaptor) leadCaptor = this.villageMap.get(e.villageId);
                    } else if (e.villageId === v.id && (e.role === 'soldier' || e.role === 'leader' || e.isMilitia)) {
                        defendersInCore++;
                    }
                });

                // Mandatory Town Hall demolition: city cannot be captured while its Town Hall still stands!
                let canCapture = attackersInCore > 0 && hallDown;
                // A people's last town capitulates instead of falling (diplomacy.js _capitulate).
                if (canCapture && leadCaptor && leadCaptor.id !== v.id && this._lastOfRace(v)) {
                    this._capitulate(v, leadCaptor);
                    canCapture = false;
                }

                if (canCapture && leadCaptor && leadCaptor.id !== v.id) {
                    v.capturingKingdomId = leadCaptor.kingdomId;
                    const rate = 16 + attackersInCore * 2.5;
                    v.captureProgress = Math.min(100, (v.captureProgress || 0) + rate * dt);
                } else {
                    v.captureProgress = Math.max(0, (v.captureProgress || 0) - 6.5 * dt);
                    if (v.captureProgress <= 0) v.capturingKingdomId = null;
                }

                if (v.captureProgress >= 100 && leadCaptor && leadCaptor.id !== v.id) {
                    this._conquerVillage(v, leadCaptor, members);
                    if (v.annexedInto != null) continue;
                }
            } else {
                v.captureProgress = Math.max(0, (v.captureProgress || 0) - 10 * dt);
                if (v.captureProgress <= 0) v.capturingKingdomId = null;
            }

            // Passive output from specialized era & knowledge buildings (Campfire -> Library -> Academy -> Portal -> Wonder)
            const curYear = Math.floor(this.world.tickCount / 120) + 1;
            const campfires = v.countActive(BuildingType.CAMPFIRE);
            const libraries = v.countActive(BuildingType.LIBRARY);
            const academies = v.countActive(BuildingType.ACADEMY);
            const monuments = v.countActive(BuildingType.MONUMENT);
            const workshops = v.countActive(BuildingType.WORKSHOP);
            const portals = v.countActive(BuildingType.PORTAL);
            const wonders = v.countActive(BuildingType.WONDER);
            const knowledgeRate =
                campfires * 0.55 +
                libraries * 0.95 +
                academies * 1.45 +
                v.countActive(BuildingType.UNIVERSITY) * 1.85 +
                v.countActive(BuildingType.OBSERVATORY) * 1.7 +
                v.countActive(BuildingType.PRINTING_PRESS) * 1.5 +
                v.countActive(BuildingType.RESEARCH_LAB) * 2.2 +
                v.countActive(BuildingType.WORLD_LIBRARY) * 2.8 +
                v.countActive(BuildingType.ASTRAL_OBSERVATORY) * 2.6 +
                portals * 1.9 +
                wonders * 2.4;
            if (knowledgeRate > 0) {
                v.addTech(knowledgeRate * dt, this.world);
            }
            // v18.0 Peaceful Relic Forging: master artisans (skillLevel >= 3) & monarchs craft relics at Smithy/Workshop/Artisan Plaza/Academy
            const hasForge = (
                v.countActive(BuildingType.SMITHY) > 0 ||
                v.countActive(BuildingType.WORKSHOP) > 0 ||
                v.countActive(BuildingType.ARTISAN_PLAZA) > 0 ||
                v.countActive(BuildingType.AETHER_FORGE) > 0 ||
                v.countActive(BuildingType.ACADEMY) > 0
            );
            if (hasForge && simRandom() < dt * 0.045) {
                const artisan = members.find((m) => !m.relic && (m.skillLevel >= 3 || m.role === 'leader'));
                if (artisan && typeof artisan.forgeRelic === 'function') {
                    const rel = artisan.forgeRelic(v, Math.floor(this.world.tickCount / 120) + 1);
                    if (rel) {
                        this.vfx?.spawnPillar?.(artisan.x * this.world.tileSize, artisan.y * this.world.tileSize, '#ffd166', 12, 0.9);
                        this.world.logEvent('⚔', 'event.relic', `${rel.name} (${v.name})`, artisan.x, artisan.y);
                    }
                }
            }
            if (monuments > 0 && simRandom() < dt * 0.16) {
                v.stability = Math.min(100, v.stability + 1);
            }
            // Free hand-outs only keep young hamlets (and towns with no rock / forest in reach) going;
            // grown villages live on what their quarrymen, miners and woodcutters bring in.
            const youngHamlet = v.population < 10;
            const survey = (v.resources.stone < 8 || v.resources.wood < 18) ? v.getResourceSurvey(this.world, this.aiTick * 0.05) : null;
            const mines = v.countActive(BuildingType.MINE);
            if (mines > 0) {
                v.runMines(this.world, dt, this.aiTick * 0.05); // stone, plus ore where a mine sits on veins
            } else if (v.resources.stone < 8 && (youngHamlet || survey.rock.length === 0) && simRandom() < dt * 0.32) {
                v.resources.stone += 1; // Local cobblestone scavenging so flat-land villages never stall!
            }
            if (workshops > 0 && simRandom() < dt * 0.28) {
                v.resources.iron += 1;
                if (simRandom() < 0.4) v.resources.gold += 1;
            }
            const goldMakers = v.countActive(BuildingType.MARKET) + v.countActive(BuildingType.MINT) + v.countActive(BuildingType.BANK);
            if (goldMakers > 0 && simRandom() < dt * (0.22 * goldMakers)) {
                v.resources.gold += 1;
            }
            const crystalMakers = v.countActive(BuildingType.OBSERVATORY) + v.countActive(BuildingType.TEMPLE) + v.countActive(BuildingType.ACADEMY) + portals + wonders;
            if (crystalMakers > 0 && simRandom() < dt * (0.14 * crystalMakers)) {
                v.resources.crystal += 1;
                v.stability = Math.min(100, v.stability + 0.5);
            }
            const woodMakers = v.countActive(BuildingType.WOOD_HUT) + v.countActive(BuildingType.NURSERY) + v.countActive(BuildingType.BOTANICAL_GARDEN);
            if ((woodMakers > 0 || (v.resources.wood < 18 && (youngHamlet || survey.forest.length === 0))) && simRandom() < dt * (0.22 + woodMakers * 0.25)) {
                v.resources.wood += 2;
            }

            // Forest keepers (elves) tend the groves they harvest: the nearest worked trees grow back.
            if (raceCulture(v.race)?.forestKeeper && simRandom() < dt * 0.7) {
                const grove = v.getResourceSurvey(this.world, this.aiTick * 0.05).forest;
                for (const g of grove) {
                    const gt = this.world.getTile(g.x, g.y);
                    if (gt && gt.type === TileType.FOREST && (gt.resourceAmount ?? 4) < 5) {
                        gt.resourceAmount = (gt.resourceAmount ?? 4) + 1;
                        break;
                    }
                }
            }

            // Race-Unique Renewable Ecosystem Balance:
            if (simRandom() < dt * 0.12 && v.tiles.size > 0) {
                const tileKeys = Array.from(v.tiles);
                const pickKey = tileKeys[Math.floor(simRandom() * tileKeys.length)];
                const [kx, ky] = pickKey.split(',').map(Number);
                const rt = this.world.getTile(kx, ky);
                if (rt && !rt.isBurning && !rt.cleared && !rt.paved && rt.buildingId == null && !v.getBuildingAt(kx, ky)) {
                    const distFromCenter = Math.hypot(kx - v.centerX, ky - v.centerY);
                    const inOuterForestBelt = distFromCenter > (v.getUrbanRadius ? v.getUrbanRadius() * 0.72 : 8);
                    if (v.race === RaceId.ELF) {
                        // Elf Grove Singing: heal ASH -> GRASS, replant FOREST only in outer forestry belt!
                        if (rt.type === TileType.ASH) {
                            rt.type = TileType.GRASS;
                            rt.vegetation = 0.5;
                            this.world.markDirty(rt);
                        } else if (rt.type === TileType.GRASS && inOuterForestBelt && v.resources.wood < 45) {
                            rt.type = TileType.FOREST;
                            rt.resourceAmount = 5;
                            this.world.markDirty(rt);
                            this.vfx?.spawnBurst((kx + 0.5) * this.world.tileSize, (ky + 0.5) * this.world.tileSize, 3, { color: '#72efdd', minSpeed: 6, maxSpeed: 18, size: 1.5, life: 0.65, gravity: -12 });
                            this.world.logEvent('festival', 'event.groveSinging', v.name);
                        } else if (!rt.resource && rt.type === TileType.GRASS && simRandom() < 0.3) {
                            rt.resource = simRandom() < 0.5 ? 'herb' : 'berry';
                            rt.resourceAmount = 4;
                            this.world.markDirty(rt);
                        }
                    } else if (rt.type === TileType.GRASS && inOuterForestBelt && (v.resources.wood < 26 || v.getForestReserveCount(this.world) < 14)) {
                        // Sustainable Forestry: all empires replant trees in outer timber belt when reserve is low!
                        rt.type = TileType.FOREST;
                        rt.resourceAmount = 4;
                        this.world.markDirty(rt);
                        this.vfx?.spawnBurst((kx + 0.5) * this.world.tileSize, (ky + 0.5) * this.world.tileSize, 2, { color: '#74d680', minSpeed: 4, maxSpeed: 14, size: 1.5, life: 0.55, gravity: -10 });
                        this.world.logEvent('festival', 'event.replant', v.name);
                    } else if (v.race === RaceId.DWARF && rt.type === TileType.MOUNTAIN && !rt.resource && workshops > 0) {
                        // Dwarf Runic Crystallization: regenerate iron/gold ore veins on mountain tiles
                        rt.resource = simRandom() < 0.68 ? 'iron' : 'gold';
                        rt.resourceAmount = 5;
                        this.world.markDirty(rt);
                        this.vfx?.spawnBurst((kx + 0.5) * this.world.tileSize, (ky + 0.5) * this.world.tileSize, 3, { color: '#ffd166', minSpeed: 6, maxSpeed: 16, size: 1.5, life: 0.55, gravity: -8 });
                        this.world.logEvent('tech', 'event.oreVein', `${v.name} (${rt.resource})`);
                    }
                }
            }

            // Seasonal Festival bonus when the village's Town Hall is in its race's favored season!
            const hallTile = this.world.getTile(v.centerX, v.centerY);
            const curSeason = this.world.getEffectiveSeason(hallTile);
            const favoredSeason = RACES[v.race]?.favoredSeason;
            const inFestival = favoredSeason && curSeason === favoredSeason;
            // A season lasts 10 years: celebrate once per season instance (keyed by its start tick), not once per year.
            const seasonKey = (this.world.tickCount ?? 0) - (this.world.seasonTimer ?? 0);
            if (inFestival && v.festivalSeason !== seasonKey) {
                v.festivalSeason = seasonKey;
                v.addTech(6, this.world);
                v.resources.food += 4;
                for (const m of members) {
                    m.hp = Math.min(m.maxHp, m.hp + 12);
                    if (m.mind) m.mind.joy++; // lifts loyalty at the next mind window (civ-intel T6)
                }
                this._shiftStability(v, STAB_FESTIVAL);
                this.world.logEvent('festival', 'event.festival', `${v.name} (${curSeason})`);
                this.crowdReact(v.centerX + 0.5, v.centerY + 0.5, 16, 'dance', { villageId: v.id, seconds: 9 });
            }

            // Natural population growth when housing & food allow (scaled by World Age & Festival)
            const ageGrowth = (this.world.currentAge?.growthMult ?? 1) * (inFestival ? 1.3 : 1);
            if (v.growthTimer >= 7.5 / ageGrowth) {
                v.growthTimer = 0;
                // Organic family growth handles >= 6 pop; keep starter camp replenishment below 6 so young villages thrive!
                if (v.population < 6 && v.population < v.maxPop && v.resources.food >= 6 && this._canSpawnRace(v.race)) {
                    v.resources.food -= 3;
                    this.spawnEntity(v.race, v.centerX + 0.5, v.centerY + 0.5, v.id);
                }
            }
            // Sustainable village pantry & farm harvest so growing cities never starve out
            const farms = v.countActive(BuildingType.FARM) + v.countActive(BuildingType.BAKERY) + v.countActive(BuildingType.GREENHOUSE) + v.countActive(BuildingType.NURSERY);
            if ((farms > 0 || (v.resources.food < 16 && (youngHamlet || v.countActive(BuildingType.FISHING_HUT) === 0))) && simRandom() < dt * (0.28 + farms * 0.22)) {
                v.resources.food += farms > 0 ? 2 : 1;
            }

            // Passive food/stone/tech from Windmill & Nursery buildings
            const windmills = v.countActive(BuildingType.WINDMILL);
            const nurseries = v.countActive(BuildingType.NURSERY);
            if (windmills > 0 && simRandom() < dt * 0.35) {
                v.resources.food += 3;
            }
            if (nurseries > 0 && simRandom() < dt * 0.25) {
                v.addTech(0.8, this.world);
            }

            // Watchtower & Turret auto-defense (ruined towers STOP firing; fortress_stand focuses siege units!)
            for (const b of v.buildings) {
                if ((b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET) && b.constructed && !b.ruined && b.hp > 0) {
                    b.attackCooldown = Math.max(0, b.attackCooldown - dt);
                    if (b.attackCooldown <= 0) {
                        const def = BUILDING_DEFS[b.type];
                        const bc = buildingCenter(b);
                        const enemy = this._findTowerTarget(bc.x, bc.y, v, def.attackRange);
                        if (enemy) {
                            const kind = v.techLevel >= 6 ? 'plasma' : (b.type === BuildingType.TURRET && v.techLevel >= 4 ? 'cannon' : 'stone');
                            this.vfx?.spawnProjectile(
                                bc.x * this.world.tileSize,
                                b.y * this.world.tileSize,
                                enemy.x * this.world.tileSize,
                                enemy.y * this.world.tileSize,
                                kind
                            );
                            const camp = this.getCampaign(enemy.campaignId);
                            const docBonus = v.activeDefense ? (DEFENSIVE_DOCTRINES[v.activeDefense]?.towerBonus ?? 1) : 1;
                            const dmg = def.attackDamage * (v.techLevel >= 6 ? 1.35 : 1) * docBonus;
                            enemy.takeDamage(dmg, { fromTower: true, tacticTowerResist: camp?.tactic?.towerResist || 0, sourceVillageId: v.id });
                            b.attackCooldown = b.type === BuildingType.TURRET ? 1.15 : 1.4;
                        }
                    }
                }
            }
        }

        // 3.4. Fire burns buildings: every second each burning footprint tile scorches its building.
        this._fireDamageTimer = (this._fireDamageTimer ?? 0) + dt;
        if (this._fireDamageTimer >= 1.0) {
            const secs = this._fireDamageTimer;
            this._fireDamageTimer = 0;
            if (this.world.burningTiles.size > 0 && this.world.buildingIndex) {
                for (const t of this.world.burningTiles) {
                    if (t.buildingId == null) continue;
                    const b = this.world.buildingIndex.get(t.buildingId);
                    if (b && b.constructed && !b.ruined && b.type !== BuildingType.BRIDGE) {
                        if (b.takeDamage(FIRE_BUILDING_DPS * secs)) {
                            const owner = this.villageMap.get(b.villageId);
                            owner?.recalcMaxPop();
                        }
                    }
                }
            }
        }

        // 3.5. Coordinated Tactical Warfare Campaigns & Active Defense Doctrines (v26.0)
        this.warfareTimer += dt;
        if (this.warfareTimer >= 1.5) {
            this._updateWarfareCampaigns(this.warfareTimer);
            this.warfareTimer = 0;
        }

        // 4. Periodic village founding check (3+ unhomed citizens gathered far from other villages)
        this.foundingTimer += dt;
        if (this.foundingTimer >= 2.0) {
            this.foundingTimer = 0;
            this._tryFoundVillages();
        }

        // 5. Periodic diplomacy check (Peace / War between villages of different races)
        this.diplomacyTimer += dt;
        if (this.diplomacyTimer >= 10.0) {
            this.diplomacyTimer = 0;
            this._updateCouncils();
            this._updateTreaties();
            this._updateDiplomacy();
            this._updateTreatyProposals();
            this._updateImperialGeopolitics();
        }
        this.familyTimer += dt;
        if (this.familyTimer >= 3.5) {
            this.familyTimer = 0;
            this._updateFamilies();
        }
        this.colonizeTimer += dt;
        if (this.colonizeTimer >= 12.0) {
            this.colonizeTimer = 0;
            this._tryOverseasColonization();
            this._tryDiasporaHomeland();
            this._spawnAmbientOceanPredators();
            this._updateWildlifeEcosystem();
            this._updateCorralRanching();
            this._updatePeaceMutualAid();
            this._runEngineeringAndCaravans();
        }
        this._updateVessels(dt);
    }

    /**
     * Odds of a coup in `v` this roll: the race's temper (aggression), the most ambitious challenger's
     * coupMult, the government's coupMult and (civ-intel T6) its backers — the share of malcontents
     * (loyalty below LOYALTY_REBEL) among the grown subjects: x0.5 with none, x2 when all are.
     */
    _coupChance(v, members, curLeader) {
        let coupMult = 1;
        let adults = 0;
        let malcontents = 0;
        for (const m of members) {
            if (m.id === curLeader?.id) continue;
            const cm = m.personality ? PERSONALITY_DEFS[m.personality]?.coupMult : null;
            if (cm && cm > coupMult) coupMult = cm;
            if (m.isChild()) continue;
            adults++;
            if (loyaltyOf(m) < LOYALTY_REBEL) malcontents++;
        }
        const support = adults > 0 ? malcontents / adults : 0;
        return 0.25 * (RACES[v.race]?.aggression ?? 0.32) * coupMult * governmentOf(v.government).coupMult * (0.5 + 1.5 * support);
    }

    /**
     * Civil War / Rebellion: secession only when stability collapses critically (< 14) & the world has
     * room (REBELLION_WORLD_CAP villages); the government sets the odds.
     */
    _tryRebellion(v, members, dt) {
        if (v.stability < 14 && members.length >= 12 && this.villages.length < REBELLION_WORLD_CAP &&
            simRandom() < dt * 0.03 * governmentOf(v.government).rebellionMult) {
            const rebelSpot = this.findNearestLandTile(v.centerX + (simRandom() < 0.5 ? 12 : -12), v.centerY + (simRandom() < 0.5 ? 10 : -10), 8);
            // The three least loyal (the most ambitious among equals) lead the secession.
            const defectors = this._rebelParticipants(v, members, 3);
            if (rebelSpot && defectors.length > 0 && !this.world.getTile(rebelSpot.x, rebelSpot.y)?.zoneOwner) {
                const rebelVillage = new Village(v.race, rebelSpot.x, rebelSpot.y, this.world);
                this._ensureUniqueVillageName(rebelVillage);
                inheritVillageCulture(rebelVillage.rlCulture, v.rlCulture, v.techLevel);
                for (const d of defectors) {
                    const camp = this.getCampaign(d.campaignId);
                    if (camp) camp.memberIds = camp.memberIds.filter((mid) => mid !== d.id);
                    d.villageId = rebelVillage.id;
                    d.homeBuildingId = null;
                    d.workBuildingId = null;
                    d.campaignId = null;
                    d.x = rebelSpot.x + 0.5;
                    d.y = rebelSpot.y + 0.5;
                    d.path = [];
                }
                this.villages.push(rebelVillage);
                this.villageMap.set(rebelVillage.id, rebelVillage);
                // The rebels break with the whole kingdom, not just the town they left.
                this._setKingdomRelation(rebelVillage.kingdomId, v.kingdomId, 'war');
                rebelVillage.electNewLeader(defectors, this.world, false);
                v.stability = 45;
                this.world.logEvent('war', 'event.rebellion', `${v.name} → ${rebelVillage.name}`);
            }
        }
    }

    /**
     * Harbor Trade Route: a coastal town ships food to a foreign harbour at peace, which pays in gold
     * from its own stock (no sale when either side cannot spare it); trade builds trust. True on a sale.
     */
    _tryHarborTrade(v) {
        const partner = this.villages.find((o) => o.kingdomId !== v.kingdomId && !v.isAtWarWith(o.id) && (o.resources.gold || 0) >= HARBOR_TRADE_GOLD && o.countActive(BuildingType.HARBOR) > 0);
        if (partner && v.resources.food >= HARBOR_TRADE_FOOD + HARBOR_TRADE_FOOD_RESERVE) {
            v.resources.food -= HARBOR_TRADE_FOOD;
            partner.resources.food += HARBOR_TRADE_FOOD;
            partner.resources.gold -= HARBOR_TRADE_GOLD;
            v.resources.gold += HARBOR_TRADE_GOLD;
            this._adjustKingdomTrust(v.kingdomId, partner.kingdomId, HARBOR_TRADE_TRUST);
            this._adjustKingdomTrust(partner.kingdomId, v.kingdomId, HARBOR_TRADE_TRUST);
            this.vfx?.spawnText?.((v.centerX + 0.5) * this.world.tileSize, v.centerY * this.world.tileSize - 6, `+${HARBOR_TRADE_GOLD}g`, '#ffd166', 1.1);
            sfxAt(this, v.centerX + 0.5, v.centerY + 0.5)?.playTradeBell?.();
            this.world.logEvent('village', 'event.trade', `${v.name} ↔ ${partner.name}`);
            return true;
        }
        return false;
    }

    /** Measures connected water body size (bounded BFS) to detect enclosed inland lakes! */
    _measureWaterBody(startX, startY, limit = 80) {
        const w = this.world;
        const start = w.getTile(startX, startY);
        if (!start || !start.isWater()) return { size: 0, tiles: [], touchesEdge: false };
        const visited = new Set([`${startX},${startY}`]);
        const queue = [[startX, startY]];
        const tiles = [];
        let touchesEdge = false;
        while (queue.length > 0 && tiles.length < limit) {
            const [cx, cy] = queue.shift();
            tiles.push([cx, cy]);
            if (cx <= 1 || cy <= 1 || cx >= w.width - 2 || cy >= w.height - 2) touchesEdge = true;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = cx + dx;
                const ny = cy + dy;
                const k = `${nx},${ny}`;
                if (visited.has(k)) continue;
                const nt = w.getTile(nx, ny);
                if (nt && nt.isWater()) {
                    visited.add(k);
                    queue.push([nx, ny]);
                }
            }
        }
        return { size: tiles.length, tiles, touchesEdge, visited };
    }

    /** Finds a straight 1..6 tile land isthmus connecting an enclosed lake to another water body! */
    _findCanalPath(lakeInfo, maxLen = 6) {
        const w = this.world;
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        let bestPath = null;
        for (const [lx, ly] of lakeInfo.tiles) {
            for (const [dx, dy] of dirs) {
                const strip = [];
                for (let step = 1; step <= maxLen + 1; step++) {
                    const tx = lx + dx * step;
                    const ty = ly + dy * step;
                    const t = w.getTile(tx, ty);
                    if (!t) break;
                    if (t.isWater()) {
                        if (strip.length >= 1 && strip.length <= maxLen && !lakeInfo.visited.has(`${tx},${ty}`)) {
                            if (!bestPath || strip.length < bestPath.length) bestPath = strip;
                        }
                        break;
                    }
                    if (t.type === TileType.LAVA || t.type === TileType.MOUNTAIN) break;
                    const blockedByCore = this.villages.some((v) => v.centerX === tx && v.centerY === ty);
                    if (blockedByCore || t.buildingId != null) break;
                    strip.push(t);
                }
            }
        }
        return bestPath;
    }

    /** Carves a navigable canal from an enclosed harbor lake to open water, or carves a mountain pass & runs overland caravans! */
    _tryExcavateCanal(v) {
        if (v.resources.stone < 3 || v.resources.wood < 2) return false;
        const dock = v.buildings.find((b) =>
            b.constructed && (b.type === BuildingType.HARBOR || b.type === BuildingType.SHIPYARD || b.type === BuildingType.FISHING_HUT)
        );
        if (!dock) return false;
        const wp = this._findWaterTileNear(dock.x, dock.y, getFootprint(dock).w, getFootprint(dock).h);
        if (!wp) return false;
        const lake = this._measureWaterBody(Math.floor(wp.x), Math.floor(wp.y), 75);
        if (lake.size >= 65 || lake.touchesEdge) return false; // Already connected to open sea!

        const canal = this._findCanalPath(lake, 6);
        if (!canal || canal.length === 0) return false;

        // Excavate 1 canal tile per cycle so the waterway visibly grows!
        const tile = canal[0];
        v.resources.stone -= 3;
        v.resources.wood -= 2;
        tile.type = TileType.SHALLOW_WATER;
        tile.elevation = 0.28;
        tile.paved = 0;
        tile.hasStilts = false;
        this.world.sanitizeTileForBiome(tile);
        this.world.markDirty(tile);
        this.vfx?.spawnBurst?.((tile.x + 0.5) * this.world.tileSize, (tile.y + 0.5) * this.world.tileSize, 6, {
            color: '#9c6644', minSpeed: 10, maxSpeed: 28, size: 2, life: 0.55, gravity: 65,
        });
        if (canal.length === 1) {
            this.world.logEvent('⚓', 'event.canal', `${v.name}`, tile.x, tile.y);
        }
        return true;
    }

    _runEngineeringAndCaravans() {
        for (const v of this.villages) {
            // 1. Maritime Canal Excavation if harbor is landlocked in a lake
            if (this._tryExcavateCanal(v)) continue;

            // 2. Overland Mountain Pass carving when miners have stone & mountains block expansion
            if (v.resources.stone >= 12 && (v.countActive(BuildingType.MINE) > 0 || v.countActive(BuildingType.QUARRY) > 0)) {
                for (const key of v.tiles) {
                    const [tx, ty] = key.split(',').map(Number);
                    const t = this.world.getTile(tx, ty);
                    if (t && t.type === TileType.MOUNTAIN) {
                        const nL = this.world.getTile(tx, ty - 1)?.isLand() && this.world.getTile(tx, ty - 1)?.type !== TileType.MOUNTAIN;
                        const sL = this.world.getTile(tx, ty + 1)?.isLand() && this.world.getTile(tx, ty + 1)?.type !== TileType.MOUNTAIN;
                        const eL = this.world.getTile(tx + 1, ty)?.isLand() && this.world.getTile(tx + 1, ty)?.type !== TileType.MOUNTAIN;
                        const wL = this.world.getTile(tx - 1, ty)?.isLand() && this.world.getTile(tx - 1, ty)?.type !== TileType.MOUNTAIN;
                        if ((nL && sL) || (eL && wL)) {
                            v.resources.stone -= 4;
                            t.type = TileType.GRASS;
                            t.paved = 2;
                            this.world.markDirty(t);
                            this.world.logEvent('⛏', 'event.mountainPass', `${v.name}`, tx, ty);
                            break;
                        }
                    }
                }
            }

            // 3. Overland Market Caravan trade between peaceful neighboring cities. Trade-first
            // cultures (humans) send caravans to any peaceful neighbour, market or not, and farther.
            // A town whose caravans were just raided waits for the roads to be safe again.
            const tradeFirst = Boolean(raceCulture(v.race)?.tradeFirst);
            if (v.countActive(BuildingType.MARKET) > 0 && (v.caravanRaidedUntil ?? 0) <= this.aiTick && simRandom() < (tradeFirst ? 0.6 : 0.35)) {
                const partner = this.villages.find((o) =>
                    o.id !== v.id && !v.isAtWarWith(o.id) && (tradeFirst || o.countActive(BuildingType.MARKET) > 0) &&
                    (o.caravanRaidedUntil ?? 0) <= this.aiTick && dist(v.centerX, v.centerY, o.centerX, o.centerY) < (tradeFirst ? 48 : 38)
                );
                if (partner) {
                    v.resources.gold += 3;
                    partner.resources.gold += 3;
                    this._adjustKingdomTrust(v.kingdomId, partner.kingdomId, 4);
                    this._adjustKingdomTrust(partner.kingdomId, v.kingdomId, 4);
                    this.world.logEvent('trade', 'event.caravan', `${v.name} ↔ ${partner.name}`, v.centerX, v.centerY);
                }
            }

            // 4. Low-tax Market Day celebration boosting morale!
            if (v.taxRate === 'low' && v.countActive(BuildingType.MARKET) > 0 && simRandom() < 0.14) {
                v.stability = Math.min(100, (v.stability ?? 75) + 2);
                this.world.logEvent('festival', 'event.marketDay', `${v.name}`, v.centerX, v.centerY);
            }
        }
    }

    _ensureUniqueVillageName(village) {
        const base = village.name;
        const used = new Set(this.villages.map((o) => o.name));
        if (!used.has(base)) return;
        const romans = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
        for (const r of romans) {
            const candidate = `${base} ${r}`;
            if (!used.has(candidate)) {
                village.name = candidate;
                return;
            }
        }
        village.name = `${base} ${Math.floor(11 + simRandom() * 88)}`;
    }

    /**
     * Self-sustaining wildlife ecosystem (every species in WILD_BREEDING_RACES):
     * 1) Breeding: a mature, non-corralled pair of the same species within WILD_MATE_RANGE tiles, both
     *    off their breeding cooldown (seconds, ticked down here), may have one young while the wild population is below the
     *    species' carrying capacity (favoured-biome area / rangeTiles, clamped to [wildFloor, wildCap]).
     * 2) Migration floor: species below wildFloor are topped up from their habitat (outer wilds first).
     */
    _updateWildlifeEcosystem() {
        this._wildlifeCalls = (this._wildlifeCalls || 0) + 1;

        // One pass: wild (non-corralled) animals per species and their breeding-ready adults.
        const wildCount = new Map();
        const ready = new Map();
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (!e.isAlive() || e.corralId !== null || !(e.raceDef?.rangeTiles > 0)) continue;
            wildCount.set(e.race, (wildCount.get(e.race) || 0) + 1);
            if (e.breedCooldown > 0) e.breedCooldown = Math.max(0, e.breedCooldown - WILD_CYCLE_SECONDS);
            if (e.age >= e.maxAge * 0.14 && e.age <= e.maxAge * 0.85 && !(e.breedCooldown > 0)) {
                let list = ready.get(e.race);
                if (!list) ready.set(e.race, (list = []));
                list.push(e);
            }
        }

        const { wildlife } = this._getCategoryCounts();
        if (wildlife >= this.maxWildlifeEntities) return;

        // 1. Breeding (rotating start so no species is always first in line for the per-call cap)
        let births = 0;
        const n = WILD_BREEDING_RACES.length;
        for (let k = 0; k < n && births < WILD_BIRTHS_PER_CYCLE; k++) {
            const rId = WILD_BREEDING_RACES[(this._wildlifeCalls + k) % n];
            const count = wildCount.get(rId) || 0;
            if (count < 2 || count >= this.getWildCapacity(rId)) continue;
            if (!this._canSpawnRace(rId)) break;
            const adults = ready.get(rId);
            if (!adults || adults.length < 2) continue;
            for (let i = 0; i < adults.length; i++) {
                const a = adults[i];
                const mate = adults.find((o, idx) => idx > i && dist(a.x, a.y, o.x, o.y) <= WILD_MATE_RANGE);
                if (!mate || simRandom() >= 0.65) continue;
                const bx = Math.max(1.5, Math.min(this.world.width - 1.5, (a.x + mate.x) * 0.5 + (simRandom() - 0.5) * 0.9));
                const by = Math.max(1.5, Math.min(this.world.height - 1.5, (a.y + mate.y) * 0.5 + (simRandom() - 0.5) * 0.9));
                const baby = this.spawnEntity(rId, bx, by, null);
                if (!baby) break;
                baby.age = 0;
                baby.breedCooldown = 0;
                const cooldown = WILD_BREED_COOLDOWN_BASE + a.raceDef.maxAge * 0.25;
                a.breedCooldown = cooldown;
                mate.breedCooldown = cooldown;
                births++;
                this.vfx?.spawnBurst?.(baby.x * this.world.tileSize, baby.y * this.world.tileSize - 4, 2, { color: '#ff8fab', minSpeed: 4, maxSpeed: 10, size: 1.5, life: 0.6, gravity: -14 });
                break;
            }
        }

        // 2. Migration floor (repopulates depleted habitats from outer wilds/belts)
        this._repopulateBiomeFauna(wildCount);
    }

    /**
     * Favoured-biome tile samples (every 2nd tile in x and y) per species, and the derived carrying
     * capacities; refreshed every ~60 s (terrain and towns change).
     */
    _wildHabitatSamples() {
        const calls = this._wildlifeCalls || 0;
        if (this._wildHabitat && calls - this._wildHabitatAt < 5) return this._wildHabitat;
        const w = this.world;
        /** tile type -> sampled tiles of that type (flat index y * width + x) */
        const byType = new Map();
        for (let y = 2; y < w.height - 2; y += 2) {
            for (let x = 2; x < w.width - 2; x += 2) {
                const t = w.getTile(x, y);
                if (!t || t.paved || t.buildingId != null) continue;
                let list = byType.get(t.type);
                if (!list) byType.set(t.type, (list = []));
                list.push(y * w.width + x);
            }
        }
        const out = new Map();
        for (const rId of WILD_BREEDING_RACES) {
            let c = 0;
            for (const b of RACES[rId].favoredBiomes || []) c += byType.get(b)?.length || 0;
            out.set(rId, c);
        }
        this._wildHabitatTiles = byType;
        this._wildHabitat = out;
        this._wildHabitatAt = calls;
        // Carrying capacity per species: favoured area / rangeTiles, clamped to [wildFloor, wildCap].
        // When the species together would exceed WILD_CAPACITY_SHARE of the wildlife budget, the part
        // above each floor is scaled down so that no prolific species can crowd the others out.
        const caps = new Map();
        let sum = 0;
        let above = 0;
        for (const rId of WILD_BREEDING_RACES) {
            const def = RACES[rId];
            const floor = def.wildFloor ?? 2;
            const c = Math.max(floor, Math.min(def.wildCap ?? 12, Math.floor((out.get(rId) || 0) / def.rangeTiles)));
            caps.set(rId, c);
            sum += c;
            above += c - floor;
        }
        const budget = Math.floor(this.maxWildlifeEntities * WILD_CAPACITY_SHARE);
        if (sum > budget && above > 0) {
            const k = Math.max(0, budget - (sum - above)) / above;
            for (const rId of WILD_BREEDING_RACES) {
                const floor = RACES[rId].wildFloor ?? 2;
                caps.set(rId, floor + Math.floor((caps.get(rId) - floor) * k));
            }
        }
        this._wildCaps = caps;
        return out;
    }

    /** Carrying capacity of a wild species on this map (see _wildHabitatSamples). */
    getWildCapacity(raceId) {
        if (!RACES[raceId]?.rangeTiles) return 0;
        this._wildHabitatSamples();
        return this._wildCaps.get(raceId) || 0;
    }

    /**
     * Habitat tile for a migrating animal: of up to 24 random sampled favoured-biome tiles, the one
     * farthest from every town (the outer wilds), unclaimed territory first.
     */
    _pickMigrationSpot(def) {
        const w = this.world;
        const pool = [];
        for (const b of def.favoredBiomes || []) {
            const list = this._wildHabitatTiles?.get(b);
            if (list) pool.push(list);
        }
        const total = pool.reduce((n, l) => n + l.length, 0);
        if (total === 0) return null;
        const pick = () => {
            let k = Math.floor(simRandom() * total);
            for (const l of pool) {
                if (k < l.length) return l[k];
                k -= l.length;
            }
            return pool[0][0];
        };
        let best = null;
        let bestScore = -Infinity;
        for (let attempt = 0; attempt < 24; attempt++) {
            const idx = pick();
            const tx = idx % w.width;
            const ty = Math.floor(idx / w.width);
            const t = w.getTile(tx, ty);
            if (!t || !def.favoredBiomes.includes(t.type) || t.paved || t.buildingId != null || t.isBurning || t.type === TileType.LAVA) continue;
            let near = 60;
            for (const v of this.villages) near = Math.min(near, dist(tx, ty, v.centerX, v.centerY));
            const score = near + (t.zoneOwner == null ? 20 : 0);
            if (score > bestScore) {
                bestScore = score;
                best = { x: tx, y: ty };
            }
        }
        return best;
    }

    _repopulateBiomeFauna(wildCount = null) {
        const habitat = this._wildHabitatSamples();
        let spawned = 0;
        // Prey first, predators after (a predator migrating into an empty larder would starve the prey).
        for (const rId of WILD_MIGRATION_ORDER) {
            if (spawned >= 4) break;
            if (!this._canSpawnRace(rId)) break;
            const def = RACES[rId];
            if (!def) continue;
            if ((habitat.get(rId) || 0) < 4) continue;

            const floor = def.wildFloor ?? 4;
            const cur = wildCount ? (wildCount.get(rId) || 0) : this._getSpeciesCount(rId);
            if (cur >= floor) continue;

            const toSpawn = Math.min(2, floor - cur);
            for (let n = 0; n < toSpawn && spawned < 4; n++) {
                const spot = this._pickMigrationSpot(def);
                if (spot) {
                    const e = this.spawnEntity(rId, spot.x + 0.5, spot.y + 0.5, null);
                    if (e) {
                        e.age = e.maxAge * (0.18 + simRandom() * 0.2);
                        spawned++;
                    }
                }
            }
        }
    }

    /**
     * v27.0 Eternal Corral Ranching (T1 -> T6 across all 4 races):
     * - Restocks empty corrals with 2 starter breeding animals
     * - Breeds 1..4 herd members safely inside fence (Orcs +35% faster)
     * - Sustainably culls mature surplus while ALWAYS preserving >= 2 breeding stock!
     */
    _updateCorralRanching() {
        const speciesByRace = {
            [RaceId.ORC]:   [RaceId.BOAR, RaceId.SHEEP],
            [RaceId.HUMAN]: [RaceId.SHEEP, RaceId.CHICKEN],
            [RaceId.DWARF]: [RaceId.BOAR, RaceId.SHEEP],
            [RaceId.ELF]:   [RaceId.DEER, RaceId.RABBIT],
        };

        for (const v of this.villages) {
            const corrals = v.buildings.filter((b) => b.type === BuildingType.CORRAL && b.constructed && !b.ruined);
            if (corrals.length === 0) continue;

            const pool = speciesByRace[v.race] || [RaceId.SHEEP, RaceId.CHICKEN];
            const procBonus = (v.countActive(BuildingType.TANNERY) > 0 || v.countActive(BuildingType.BAKERY) > 0) ? 1.35 : 1.0;

            for (const b of corrals) {
                const door = buildingDoorPoint(b);
                const center = buildingCenter(b);
                const herd = [];
                for (let i = 0; i < this.entities.length; i++) {
                    const e = this.entities[i];
                    if (e.isAlive() && e.corralId === b.id) herd.push(e);
                }

                // 1. Restock empty corral with 2 starter breeding animals
                if (herd.length === 0 && v.resources.food >= 8) {
                    let added = 0;
                    for (let k = 0; k < 2; k++) {
                        const sp = pool[k % pool.length];
                        if (!this._canSpawnRace(sp, true)) break;
                        const animal = this.spawnEntity(sp, door.x + (k === 0 ? -0.35 : 0.35), door.y, null, b.id);
                        if (animal) {
                            animal.corralId = b.id;
                            animal.age = animal.maxAge * 0.25;
                            herd.push(animal);
                            added++;
                        }
                    }
                    if (added > 0) {
                        v.resources.food = Math.max(0, v.resources.food - 4);
                        this.world.logEvent('festival', 'event.breeding', `${v.name} (${herd[0].race})`);
                    }
                    continue;
                }

                // 2. Ranch Breeding (capacity 5 per Corral)
                if (herd.length >= 1 && herd.length < 5) {
                    const sp = herd[0].race || pool[0];
                    const breedChance = v.race === RaceId.ORC ? 0.72 : (v.race === RaceId.ELF ? 0.45 : 0.55);
                    if (this._canSpawnRace(sp, true) && simRandom() < breedChance) {
                        const baby = this.spawnEntity(sp, door.x + (simRandom() - 0.5) * 0.6, door.y, null, b.id);
                        if (baby) {
                            baby.corralId = b.id;
                            baby.age = 0;
                            herd.push(baby);
                            this.vfx?.spawnBurst?.(center.x * this.world.tileSize, center.y * this.world.tileSize - 6, 3, { color: '#ff8fab', minSpeed: 5, maxSpeed: 14, size: 1.5, life: 0.7, gravity: -16 });
                        }
                    }
                }

                // 3. Sustainable Culling: harvest meat while ALWAYS retaining >= 2 breeding stock!
                const minKeep = v.race === RaceId.ELF ? 4 : 2;
                const oldEnough = herd.some((a) => a.age >= a.maxAge * 0.65);
                const canCull = v.race === RaceId.ELF
                    ? herd.length >= 5
                    : (herd.length >= 4 || (herd.length >= minKeep + 1 && oldEnough));

                if (canCull && herd.length > minKeep) {
                    const sorted = herd.slice().sort((a, b) => b.age - a.age);
                    const victim = sorted[0];
                    if (victim) {
                        const baseYield = RACES[victim.race]?.meatYield ?? 8;
                        const amt = Math.round(baseYield * procBonus);
                        this._removeEntity(victim);
                        v.resources.meat = (v.resources.meat ?? 0) + amt;
                        v.resources.food += amt;
                        this.vfx?.spawnText?.(center.x * this.world.tileSize, center.y * this.world.tileSize - 8, `+${amt}🍖`, '#ff9f1c', 1.1);
                        this.world.logEvent('festival', 'event.ranchHarvest', `${v.name} (+${amt})`, b.x, b.y);
                    }
                }
            }
        }
    }

    _spawnAmbientOceanPredators() {
        const w = this.world;
        const sharks = this.entities.filter((e) => e.isAlive() && e.race === RaceId.REEF_SHARK).length;
        const serpents = this.entities.filter((e) => e.isAlive() && e.race === RaceId.SEA_SERPENT).length;
        if (sharks >= 3 && serpents >= 2) return;
        for (let attempt = 0; attempt < 20; attempt++) {
            const tx = 2 + Math.floor(simRandom() * (w.width - 4));
            const ty = 2 + Math.floor(simRandom() * (w.height - 4));
            const tile = w.getTile(tx, ty);
            if (!tile || tile.type !== TileType.DEEP_WATER) continue;
            if (this.villages.some((v) => dist(tx, ty, v.centerX, v.centerY) < 10)) continue;
            const pick = sharks < 3 ? RaceId.REEF_SHARK : RaceId.SEA_SERPENT;
            this.spawnEntity(pick, tx + 0.5, ty + 0.5, null);
            return;
        }
    }

    /** First water tile touching the tile (bx, by), or the w x h footprint anchored there. */
    _findWaterTileNear(bx, by, w = 1, h = 1) {
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
        if (w === 1 && h === 1) {
            for (const [dx, dy] of dirs) {
                const t = this.world.getTile(bx + dx, by + dy);
                if (t && t.isWater()) return { x: t.x + 0.5, y: t.y + 0.5 };
            }
            return null;
        }
        for (let y = by - 1; y <= by + h; y++) {
            for (let x = bx - 1; x <= bx + w; x++) {
                if (x >= bx && x < bx + w && y >= by && y < by + h) continue;
                const t = this.world.getTile(x, y);
                if (t && t.isWater()) return { x: t.x + 0.5, y: t.y + 0.5 };
            }
        }
        return null;
    }

    _findMarineTarget(vessel, maxRadius = 18) {
        const w = this.world;
        const cx = Math.floor(vessel.homeX);
        const cy = Math.floor(vessel.homeY);
        let best = null;
        let bestDist = Infinity;
        for (let dy = -maxRadius; dy <= maxRadius; dy += 2) {
            for (let dx = -maxRadius; dx <= maxRadius; dx += 2) {
                const t = w.getTile(cx + dx, cy + dy);
                if (!t || !t.isWater()) continue;
                const isRich = t.resource === 'fish' || t.resource === 'pearl' || t.resource === 'kelp';
                if (vessel.kind === 'fishing' && !isRich) continue;
                const d = Math.hypot(dx, dy);
                if (vessel.kind === 'trader' && d < 5) continue;
                if (d < bestDist) {
                    bestDist = d;
                    best = { x: t.x + 0.5, y: t.y + 0.5, resource: t.resource || 'fish' };
                }
            }
        }
        if (!best) {
            for (let i = 0; i < 16; i++) {
                const ang = simRandom() * Math.PI * 2;
                const rad = 3 + simRandom() * 9;
                const tx = Math.floor(cx + Math.cos(ang) * rad);
                const ty = Math.floor(cy + Math.sin(ang) * rad);
                const t = w.getTile(tx, ty);
                if (t && t.isWater()) return { x: t.x + 0.5, y: t.y + 0.5, resource: t.resource || 'fish' };
            }
        }
        return best;
    }

    /** Spawns & simulates race-specific fishing & exploration Vessels from Fishing Huts & Harbors. */
    _updateVessels(dt) {
        if (this.vessels.length < 18) {
            for (const v of this.villages) {
                const docks = v.buildings.filter((b) =>
                    b.constructed && (b.type === BuildingType.FISHING_HUT || b.type === BuildingType.HARBOR)
                );
                if (docks.length === 0) continue;
                v.hasBoats = true;
                const owned = this.vessels.filter((s) => s.villageId === v.id);
                const hasFisher = owned.some((s) => s.kind === 'fishing');
                const hasTrader = owned.some((s) => s.kind === 'trader');

                if (!hasFisher) {
                    const dock = docks.find((b) => b.type === BuildingType.FISHING_HUT) || docks[0];
                    const waterPt = this._findWaterTileNear(dock.x, dock.y, getFootprint(dock).w, getFootprint(dock).h);
                    if (waterPt) {
                        this.vessels.push(new Vessel(v.race, 'fishing', v.id, waterPt.x, waterPt.y));
                    }
                } else if (!hasTrader && v.techLevel >= 2 && docks.some((b) => b.type === BuildingType.HARBOR)) {
                    const harbor = docks.find((b) => b.type === BuildingType.HARBOR);
                    const waterPt = this._findWaterTileNear(harbor.x, harbor.y, getFootprint(harbor).w, getFootprint(harbor).h);
                    if (waterPt) {
                        this.vessels.push(new Vessel(v.race, 'trader', v.id, waterPt.x, waterPt.y));
                    }
                }
            }
        }

        for (let i = this.vessels.length - 1; i >= 0; i--) {
            const s = this.vessels[i];
            const v = this.villageMap.get(s.villageId);
            if (!v) {
                this._discardVessel(i);
                continue;
            }
            const curTile = this.world.getTile(Math.floor(s.x), Math.floor(s.y));
            if (!curTile || !curTile.isWater()) {
                const rescue = this._findWaterTileNear(Math.floor(s.homeX), Math.floor(s.homeY));
                if (!rescue) {
                    this._discardVessel(i);
                    continue;
                }
                s.x = rescue.x;
                s.y = rescue.y;
                s.homeX = rescue.x;
                s.homeY = rescue.y;
            }

            // Warships only sail while their campaign exists and the owner is still at war with the target.
            if (s.kind === 'warship') {
                const camp = this.getCampaign(s.campaignId);
                const missionLive = Boolean(camp) && s.targetVillageId != null && v.isAtWarWith(s.targetVillageId) &&
                    this.villageMap.has(s.targetVillageId);
                if (!missionLive) {
                    if (s.state === 'boarding' || s.state === 'docked') {
                        this._discardVessel(i);
                        continue;
                    }
                    if (s.state === 'outbound') {
                        s.state = 'returning';
                        s.timer = 0;
                    }
                    s.campaignId = null;
                    s.targetVillageId = null;
                    s.beachhead = null;
                }
            }

            if (s.state === 'boarding') {
                s.timer += dt;
                // Recruit eligible citizens (or campaign soldiers for warships!) near the dock to physically board!
                // The full-entity scan (and the navigate orders it issues) runs at ~4 Hz, first pass immediately.
                s._recruitTimer = (s._recruitTimer ?? 0.25) + dt;
                const recruitNow = s._recruitTimer >= 0.25;
                if (recruitNow) s._recruitTimer = 0;
                const candidates = !recruitNow ? [] : s.kind === 'warship'
                    ? this.entities.filter((e) => e.isAlive() && e.villageId === v.id && (e.role === 'soldier' || e.role === 'leader') && e.campaignId === s.campaignId && e.onVesselId == null && !s.passengers.includes(e.id))
                    : this.entities.filter((e) => e.isAlive() && e.villageId === v.id && e.role !== 'leader' && !e.isChild?.() && e.onVesselId == null && !s.passengers.includes(e.id));
                for (const c of candidates) {
                    if (s.passengers.length >= (s.kind === 'warship' ? s.capacity : s.minCrew)) break;
                    const d = dist(c.x, c.y, s.homeX, s.homeY);
                    if (d <= 5.5) {
                        if (s.board(c.id)) {
                            c.onVesselId = s.id;
                            c.x = s.x;
                            c.y = s.y;
                            c.path = [];
                        }
                    } else {
                        c._navigateTo?.(this, s.homeX, s.homeY, 84);
                    }
                }
                // A warship waits for its whole company, or for as many as it holds, before the stragglers' time is up.
                const company = s.kind === 'warship' ? this.getCampaign(s.campaignId)?.memberIds.length ?? 0 : 0;
                const warshipReady = s.kind === 'warship' && (s.passengers.length >= Math.min(s.capacity, Math.max(s.minCrew, company)) || (s.timer >= 10 && s.passengers.length >= 3));
                if (warshipReady || (s.kind !== 'warship' && s.readyToSail())) {
                    s.state = 'outbound';
                    s.timer = 0;
                } else if (s.kind === 'warship' && s.timer >= 14 && s.passengers.length === 0) {
                    this._discardVessel(i);
                    continue;
                } else if (s.kind !== 'warship' && s.timer >= 20) {
                    // Crew never assembled: abandon the voyage and put anyone aboard back ashore.
                    this._discardVessel(i);
                    continue;
                }
            } else if (s.state === 'docked') {
                s.timer += dt;
                if (s.timer >= 2.2) {
                    s.timer = 0;
                    const tgt = this._findMarineTarget(s, s.kind === 'trader' ? 22 : 16);
                    if (tgt) {
                        s.tx = tgt.x;
                        s.ty = tgt.y;
                        s.targetResource = tgt.resource;
                        s.state = 'outbound';
                    }
                }
            } else if (s.state === 'outbound') {
                // Sea monster ambush & large Galleon defensive cannon/arrow volley!
                s.attackCooldown = Math.max(0, (s.attackCooldown || 0) - dt);
                const monster = this.entities.find((e) =>
                    e.isAlive() && e.isAquatic?.() && dist(e.x, e.y, s.x, s.y) < 3.6
                );
                if (monster) {
                    if (s.isLarge && s.attackCooldown <= 0) {
                        s.attackCooldown = 1.1;
                        monster.takeDamage(28);
                        this.vfx?.spawnProjectile?.(s.x * this.world.tileSize, s.y * this.world.tileSize - 6, monster.x * this.world.tileSize, monster.y * this.world.tileSize, 'cannon');
                    }
                    if (simRandom() < dt * 0.85) {
                        const sunk = s.takeDamage(monster.getDamage?.(this) || 16);
                        if (sunk) {
                            this.vfx?.spawnExplosion?.(s.x * this.world.tileSize, s.y * this.world.tileSize, 0.7);
                            this.world.logEvent('☠', 'event.shipwreck', `${v.name}`, s.x, s.y);
                            this._discardVessel(i);
                            continue;
                        }
                    }
                }
                const arrived = s.stepToward(dt, this.world, s.tx, s.ty);
                s.timer += dt;
                if (arrived || s.timer >= 20) {
                    s.timer = 0;
                    if (s.kind === 'warship') {
                        // Amphibious Beachhead Disembarkation + Naval Cannon Support!
                        const shore = s.beachhead || this.findNearestLandTile(Math.floor(s.x), Math.floor(s.y), 6);
                        const camp = this.getCampaign(s.campaignId);
                        if (shore) {
                            const landed = s.disembarkAll();
                            for (let k = 0; k < landed.length; k++) {
                                const pe = this.entityMap.get(landed[k]);
                                if (!pe || !pe.isAlive()) continue;
                                const ang = (k * 2.39996) % (Math.PI * 2);
                                pe.onVesselId = null;
                                pe.x = Math.max(1, Math.min(this.world.width - 2, shore.x + 0.5 + Math.cos(ang) * 1.1));
                                pe.y = Math.max(1, Math.min(this.world.height - 2, shore.y + 0.5 + Math.sin(ang) * 1.1));
                                pe.path = [];
                            }
                            if (camp) {
                                camp.phase = 'assaulting';
                                camp.anchorX = shore.x + 0.5;
                                camp.anchorY = shore.y + 0.5;
                            }
                            // One naval bombardment shot covers the landing.
                            const enemyCity = this.getVillage(s.targetVillageId);
                            if (enemyCity) {
                                const bld = enemyCity.buildings.find((b) => b.constructed && !b.ruined);
                                if (bld) {
                                    if (bld.takeDamage(55)) enemyCity.recalcMaxPop();
                                    const bc = buildingCenter(bld);
                                    this.vfx?.spawnProjectile?.(s.x * this.world.tileSize, s.y * this.world.tileSize - 6, bc.x * this.world.tileSize, bc.y * this.world.tileSize, 'cannon');
                                    this.vfx?.spawnExplosion?.(bc.x * this.world.tileSize, bc.y * this.world.tileSize, 0.7);
                                }
                            }
                            this.world.logEvent('war', 'event.navalAssault', `${v.kingdomName} → ${enemyCity?.name || ''}`, shore.x, shore.y);
                        }
                        // Landing done: the warship sails home empty and is decommissioned there.
                        s.campaignId = null;
                        s.targetVillageId = null;
                        s.beachhead = null;
                        s.state = 'returning';
                        continue;
                    }
                    if (s.kind === 'expedition') {
                        this._settleExpedition(s, v);
                        this._discardVessel(i);
                        continue;
                    }
                    if (s.kind === 'fishing') {
                        const mult = s.cargoMult || 1;
                        if (s.targetResource === 'pearl') s.cargo.pearl += Math.round(2 * mult);
                        else if (s.targetResource === 'kelp') s.cargo.kelp += Math.round(4 * mult);
                        else s.cargo.fish += Math.round(5 * mult);
                    } else {
                        s.cargo.gold += Math.round(3 * (s.cargoMult || 1));
                        s.cargo.fish += 2;
                        if (v.knownNodes && v.knownNodes.length < 18) {
                            v.knownNodes.push({ kind: s.targetResource || 'fish', x: Math.floor(s.x), y: Math.floor(s.y) });
                        }
                    }
                    s.state = 'returning';
                }
            } else if (s.state === 'returning') {
                const back = s.stepToward(dt, this.world, s.homeX, s.homeY);
                s.timer += dt;
                if (back || s.timer >= 16) {
                    s.timer = 0;
                    const foodGain = s.cargo.fish + s.cargo.kelp;
                    const goldGain = s.cargo.gold + s.cargo.pearl;
                    if (foodGain > 0) v.resources.food += foodGain;
                    if (goldGain > 0) v.resources.gold += goldGain;
                    if (foodGain > 0 || goldGain > 0) {
                        const label = goldGain > 0 ? `+${foodGain}f +${goldGain}g` : `+${foodGain}f`;
                        this.vfx?.spawnText?.(s.homeX * this.world.tileSize, s.homeY * this.world.tileSize - 6, label, goldGain > 0 ? '#ffd166' : '#72efdd', 1.0);
                    }
                    s.cargo.fish = 0;
                    s.cargo.kelp = 0;
                    s.cargo.pearl = 0;
                    s.cargo.gold = 0;
                    if (s.kind === 'warship') {
                        this._discardVessel(i);
                        continue;
                    }
                    s.state = 'docked';
                }
            }
        }
    }

    /** Social Family System (v11.2): marriage pairing, widowed cleanup & trait-inheriting childbirth. */
    _updateFamilies() {
        const entityById = new Map();
        const villageMembers = new Map();
        for (const e of this.entities) {
            if (!e.isAlive()) continue;
            entityById.set(e.id, e);
            if (e.villageId !== null && e.raceDef.isCivilized) {
                if (!villageMembers.has(e.villageId)) villageMembers.set(e.villageId, []);
                villageMembers.get(e.villageId).push(e);
            }
        }

        // 1. Clean up deceased spouses (allow widowed adults to remarry later)
        for (const e of entityById.values()) {
            if (e.spouseId !== null && !entityById.has(e.spouseId)) {
                e.spouseId = null;
                e.spouseName = null;
            } else if (e.spouseId !== null && e.id < e.spouseId) {
                this._reuniteCouple(e, entityById.get(e.spouseId));
            }
        }

        // 2. Per-village marriages & childbirth
        for (const v of this.villages) {
            const members = villageMembers.get(v.id);
            if (!members || members.length < 2) continue;

            // A) Match one unmarried adult couple per cycle
            const singles = members.filter((m) => m.canMarry());
            if (singles.length >= 2) {
                // civ-intel T6: the one closest to `a`'s heart (mutual affinity), not the first single
                // (ties: the first, of the other gender when there is one). Never close kin.
                const a = singles[0];
                const eligible = singles.filter((o) => o.id !== a.id && !isKin(a, o));
                let pool = eligible.filter((o) => o.gender !== a.gender);
                if (pool.length === 0) pool = eligible;
                let b = pool[0];
                let bestBond = -1;
                for (const o of pool) {
                    const bond = affinityOf(a, o.id) + affinityOf(o, a.id);
                    if (bond > bestBond) {
                        bestBond = bond;
                        b = o;
                    }
                }
                if (b && b.id !== a.id) {
                    a.spouseId = b.id;
                    b.spouseId = a.id;
                    a.spouseName = b.name;
                    b.spouseName = a.name;
                    addAffinity(a, b.id, AFFINITY_MARRIAGE);
                    addAffinity(b, a.id, AFFINITY_MARRIAGE);
                    a._goalAct?.('marry');
                    b._goalAct?.('marry');
                    this.vfx?.spawnBurst?.(a.x * this.world.tileSize, a.y * this.world.tileSize - 6, 4, {
                        color: '#ff8fab',
                        minSpeed: 6,
                        maxSpeed: 16,
                        size: 1.5,
                        life: 0.7,
                        gravity: -16,
                    });
                    this.world.logEvent('village', 'event.marriage', `${a.name} ♥ ${b.name} (${v.name})`);
                    for (const s of [a, b]) if (s._isSociable?.()) s._pose('react', 'cheer', 2.6, 'heart');
                    this.crowdReact(a.x, a.y, 4, 'cheer', { villageId: v.id, emote: 'heart', chance: 0.5 });
                }
            }

            // B) Married couples bear children when housing & food allow (thriving cities grow cleanly!)
            if (members.length < v.maxPop && v.resources.food >= 8 && this._canSpawnRace(v.race)) {
                const coupleA = members.find((m) => {
                    if (m.spouseId === null || m.isElder() || m.hunger >= 72 || m.childrenCount >= 5) return false;
                    const sp = entityById.get(m.spouseId);
                    return Boolean(sp && sp.villageId === v.id && !sp.isElder() && sp.hunger < 72 && m.id < sp.id);
                });
                if (coupleA) {
                    const coupleB = entityById.get(coupleA.spouseId);
                    // A child is of its parents' people (the mother's, else the father's), not of the
                    // village's: a province that changed hands keeps bearing children of its own race.
                    const mother = coupleA.gender === 'f' ? coupleA : coupleB.gender === 'f' ? coupleB : coupleA;
                    // Born at the mother's door, or the town hall's: not halfway to a father at sea or at war.
                    const nest = v.buildings.find((b) => b.id === mother.homeBuildingId && b.constructed) || v.getTownHall?.() || null;
                    const { x: cx, y: cy } = nest ? buildingDoorPoint(nest) : { x: v.centerX + 0.5, y: v.centerY + 1.5 };
                    const child = this._registerEntity(new Entity(mother.race, cx, cy, v.id));
                    if (!child) continue;
                    v.resources.food = Math.max(0, v.resources.food - 4);
                    child.age = 0;
                    child.parentIds = [coupleA.id, coupleB.id];
                    if (coupleA.clanName) child.clanName = coupleA.clanName;
                    if (coupleA.leaderStats && coupleB.leaderStats) {
                        for (const k of ['stewardship', 'wisdom', 'warfare', 'diplomacy']) {
                            const avg = Math.round((coupleA.leaderStats[k] + coupleB.leaderStats[k]) / 2);
                            const jitter = Math.floor(simRandom() * 3) - 1;
                            child.leaderStats[k] = Math.max(1, Math.min(10, avg + jitter));
                        }
                    }
                    const parentTraits = [...new Set([...(coupleA.traits || []), ...(coupleB.traits || [])])];
                    if (parentTraits.length > 0 && simRandom() < 0.45) {
                        const inherited = parentTraits[Math.floor(simRandom() * parentTraits.length)];
                        if (!child.traits.includes(inherited)) child.traits.push(inherited);
                    }
                    inheritCulture(child.rl, v.rlCulture, v.techLevel);
                    if (simRandom() < 0.5 && coupleA.personality) {
                        child.personality = simRandom() < 0.5 ? coupleA.personality : (coupleB.personality || coupleA.personality);
                    }
                    coupleA.childrenCount++;
                    coupleB.childrenCount++;
                    for (const parent of [coupleA, coupleB]) {
                        addAffinity(parent, child.id, AFFINITY_KIN);
                        addAffinity(child, parent.id, AFFINITY_KIN);
                        parent._goalAct?.('child');
                    }
                    this.vfx?.spawnBurst?.(cx * this.world.tileSize, cy * this.world.tileSize - 6, 5, {
                        color: '#ffd166',
                        minSpeed: 6,
                        maxSpeed: 18,
                        size: 1.5,
                        life: 0.75,
                        gravity: -18,
                    });
                    this.world.logEvent('village', 'event.birth', `${child.name} (${coupleA.name} & ${coupleB.name})`);
                    this.crowdReact(cx, cy, 3, 'cheer', { villageId: v.id, emote: 'heart', chance: 0.35 });
                }
            }
        }
    }

    _tryFoundVillages() {
        const unhomed = this.entities.filter((e) => e.raceDef.isCivilized && e.villageId === null);
        if (unhomed.length === 0) return;

        // First, let stray citizens join nearby same-race village
        for (const e of unhomed) {
            for (const v of this.villages) {
                if (v.race === e.race && dist(e.x, e.y, v.centerX, v.centerY) < 12) {
                    e.villageId = v.id;
                    e.homeBuildingId = null;
                    e.workBuildingId = null;
                    break;
                }
            }
        }

        // Check clusters of 3+ remaining unhomed citizens of same race far from existing villages
        const stillFree = unhomed.filter((e) => e.villageId === null);
        for (const leader of stillFree) {
            const site = this._bestHomelandNear(leader.race, Math.floor(leader.x), Math.floor(leader.y), 3);
            const tx = site.x;
            const ty = site.y;
            const tile = this.world.getTile(tx, ty);
            if (!tile || tile.isWater() || tile.type === TileType.LAVA || tile.zoneOwner !== null) continue;

            // Ensure far enough from existing villages
            if (this.villages.some((v) => dist(v.centerX, v.centerY, tx, ty) < 15)) continue;

            const group = stillFree.filter(
                (other) => other.villageId === null && other.race === leader.race && dist(other.x, other.y, leader.x, leader.y) < 7
            );

            if (group.length >= 3) {
                const village = new Village(leader.race, tx, ty, this.world);
                this._ensureUniqueVillageName(village);
                this.villages.push(village);
                this.villageMap.set(village.id, village);
                for (const member of group) {
                    member.villageId = village.id;
                    member.homeBuildingId = null;
                    member.workBuildingId = null;
                }
                sfxAt(this, tx + 0.5, ty + 0.5, 0.25)?.playVillageFounded?.();
                this.world.logEvent('🏰', 'event.village', `${village.name} (${village.race})`, tx, ty);
                break; // Found at most 1 village per check cycle
            }
        }
    }

    /**
     * Best town-centre tile for `raceId` within `r` tiles of (x, y) by homelandScore (unclaimed,
     * walkable land); (x, y) itself when nothing scores higher.
     */
    _bestHomelandNear(raceId, x, y, r) {
        let best = { x, y };
        if (!raceCulture(raceId)) return best;
        let bestScore = homelandScore(raceId, this.world, x, y);
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (!dx && !dy) continue;
                const t = this.world.getTile(x + dx, y + dy);
                if (!t || !t.isLand() || t.type === TileType.LAVA || t.zoneOwner !== null || t.blocked) continue;
                const sc = homelandScore(raceId, this.world, x + dx, y + dy) - Math.hypot(dx, dy) * 0.3;
                if (sc > bestScore) {
                    bestScore = sc;
                    best = { x: x + dx, y: y + dy };
                }
            }
        }
        return best;
    }

    /**
     * Finds an unclaimed habitable land spot across water or open frontier (14..54 tiles) for a
     * colony: near (distance) and suited to the race (homelandScore), coast a little preferred.
     * Mountain sites are open to races whose homeland is the mountains (dwarves).
     */
    _findColonizationTarget(v) {
        const w = this.world;
        let best = null;
        let bestDist = Infinity;
        const mountainFolk = (raceCulture(v.race)?.homeland?.centre?.mountain ?? 0) > 0;
        for (let ty = 4; ty < w.height - 4; ty += 3) {
            for (let tx = 4; tx < w.width - 4; tx += 3) {
                const tile = w.getTile(tx, ty);
                if (!tile || !tile.isLand()) continue;
                if (tile.type === TileType.LAVA || tile.type === TileType.SNOW) continue;
                if (tile.type === TileType.MOUNTAIN && !mountainFolk) continue;
                if (tile.zoneOwner !== null) continue;
                const dFromHome = dist(tx, ty, v.centerX, v.centerY);
                if (dFromHome < 14 || dFromHome > 54) continue;
                let tooClose = false;
                for (const other of this.villages) {
                    if (dist(tx, ty, other.centerX, other.centerY) < 24) {
                        tooClose = true;
                        break;
                    }
                }
                if (tooClose) continue;
                // Prefer tiles near coast so expedition ships can disembark cleanly
                const coastBonus = (
                    w.getTile(tx + 1, ty)?.isWater() ||
                    w.getTile(tx - 1, ty)?.isWater() ||
                    w.getTile(tx, ty + 1)?.isWater() ||
                    w.getTile(tx, ty - 1)?.isWater()
                ) ? -4 : 0;
                const score = dFromHome + coastBonus - homelandScore(v.race, w, tx, ty) * 1.5;
                if (score < bestDist) {
                    bestDist = score;
                    best = { x: tx, y: ty };
                }
            }
        }
        return best;
    }

    /**
     * Thriving kingdoms launch 10-crew Overseas Galleons OR 5-person Overland Pioneer Convoys (consolidated Great Empires: max 14 cities, 4/empire!).
     * `only`: try that town alone (a would-be founder's call, civ-intel T6). True when an expedition set out.
     */
    _tryOverseasColonization(only = null) {
        if (!this.world.laws.expansion || this.villages.length >= 14) return false;
        for (const v of only ? [only] : this.villages) {
            const sameKingdomCount = this.villages.filter((o) => o.kingdomId === v.kingdomId).length;
            if (sameKingdomCount >= 4) continue;
            if (this.vessels.some((s) => s.villageId === v.id && s.kind === 'expedition')) continue;
            if (v.population < 8 || v.resources.food < 16 || v.resources.wood < 12) continue;

            const target = this._findColonizationTarget(v);
            if (!target) continue;

            // Check if a straight line between home & target crosses deep water (overseas vs overland!)
            let crossesSea = false;
            const steps = Math.max(4, Math.ceil(dist(v.centerX, v.centerY, target.x, target.y)));
            for (let s = 1; s < steps; s++) {
                const lx = Math.floor(v.centerX + ((target.x - v.centerX) * s) / steps);
                const ly = Math.floor(v.centerY + ((target.y - v.centerY) * s) / steps);
                if (this.world.getTile(lx, ly)?.type === TileType.DEEP_WATER) {
                    crossesSea = true;
                    break;
                }
            }

            const dock = v.buildings.find((b) => b.constructed && (b.type === BuildingType.SHIPYARD || b.type === BuildingType.HARBOR || b.type === BuildingType.FISHING_HUT)) || v.buildings[0];
            const startWater = dock ? this._findWaterTileNear(dock.x, dock.y, getFootprint(dock).w, getFootprint(dock).h) : null;

            if (crossesSea && startWater) {
                const canSail = v.hasBoats || v.techLevel >= 2 || v.countActive(BuildingType.HARBOR) > 0 || v.countActive(BuildingType.SHIPYARD) > 0;
                if (!canSail || v.population < 12) continue;
                // civ-intel T6: the would-be founder first, then the least loyal and most restless.
                const colonists = topBy(this.entities
                    .filter((e) => e.isAlive() && e.villageId === v.id && e.role !== 'leader' && !e.isChild?.() && e.onVesselId == null && e.campaignId == null), colonistScore, 10);
                if (colonists.length < 10) continue;
                v.resources.wood = Math.max(0, v.resources.wood - 10);
                v.resources.food = Math.max(0, v.resources.food - 12);
                const ship = new Vessel(v.race, 'expedition', v.id, startWater.x, startWater.y);
                ship.tx = target.x + 0.5;
                ship.ty = target.y + 0.5;
                ship.targetLand = target;
                ship.state = 'boarding';
                for (const c of colonists) c.path = [{ x: startWater.x, y: startWater.y }];
                this.vessels.push(ship);
                this.world.logEvent('⛵', 'event.expedition', `${v.name}`, target.x, target.y);
                return true;
            } else if (!crossesSea) {
                // Overland Pioneer Convoy (4-5 citizens march overland to settle empty forests/plains!)
                const pioneers = topBy(this.entities
                    .filter((e) => e.isAlive() && e.villageId === v.id && e.role !== 'leader' && !e.isChild?.() && e.onVesselId == null && e.campaignId == null), colonistScore, 5);
                if (pioneers.length < 4) continue;
                const colony = this._settleExpedition({ passengers: pioneers.map((c) => c.id), targetLand: target }, v);
                // Convoy supplies are only spent once the colony actually exists
                if (colony) {
                    v.resources.wood = Math.max(0, v.resources.wood - 10);
                    v.resources.food = Math.max(0, v.resources.food - 12);
                }
                return !!colony;
            }
        }
        return false;
    }

    /**
     * A people without a town of its own (every village of its race conquered or lost) but with at
     * least DIASPORA_MIN_ADULTS adults living on, scattered in foreign towns or homeless, sets out
     * to found a new homeland on the land its culture favours (homelandScore), well away from every
     * other realm: one exodus per cycle, at most DIASPORA_MAX_SETTLERS people.
     */
    _tryDiasporaHomeland() {
        if (this.villages.length >= 18) return null;
        for (const race of [RaceId.HUMAN, RaceId.ELF, RaceId.DWARF, RaceId.ORC]) {
            if (this.villages.some((v) => v.race === race)) continue;
            const people = this.entities.filter((e) => e.isAlive() && e.race === race && e.onVesselId == null && e.role !== 'leader');
            const home = this._foundHomeland(race, people, DIASPORA_MIN_ADULTS);
            if (home) return home;
        }
        return null;
    }

    /**
     * Refugees: when a town of a civilised people none of whose towns stands safe (the last, or all
     * under attack) is overrun by `invaderCount` invaders (capture
     * under way, its hall below half, or down to EXODUS_POP people and outnumbered) its children, elders and half its working
     * adults (workers first, at least EXODUS_MIN_ADULTS) flee once and found a homeland elsewhere, so the people outlive the town. Called while
     * invaders are in town. Returns the new village or null.
     */
    _tryExodus(v, invaderCount = 0) {
        if (v.exodusDone || !raceCulture(v.race)) return null;
        const hall = v.getTownHall?.();
        const overrun = (v.captureProgress || 0) > 0 || (hall && hall.hp < hall.maxHp * 0.5) ||
            (v.population <= EXODUS_POP && invaderCount >= v.population);
        if (!overrun) return null;
        // Only where no town of the people stands safe (every other one is itself under attack).
        if (this.villages.some((o) => o !== v && o.race === v.race && !o.activeDefense)) return null;
        const members = this.entities.filter((e) => e.isAlive() && e.villageId === v.id && e.race === v.race && e.onVesselId == null);
        // Half the grown-ups (at least EXODUS_MIN_ADULTS) go with them: workers first, then soldiers as
        // escort, the ruler only when no one else is left to lead them.
        const rank = (e) => (e.role === 'worker' ? 0 : (e.role === 'leader' ? 2 : 1));
        const grown = members.filter((e) => !e.isChild() && !e.isElder())
            .sort((a, b) => rank(a) - rank(b) || a.id - b.id);
        const flee = [
            ...members.filter((e) => e.isChild() || e.isElder()),
            ...grown.slice(0, Math.max(EXODUS_MIN_ADULTS, Math.ceil(grown.length / 2))),
        ];
        v.exodusDone = true;
        const home = this._foundHomeland(v.race, flee, EXODUS_MIN_ADULTS);
        if (home) this.world.logEvent('🚩', 'event.exodus', `${v.name} → ${home.name}`, home.centerX, home.centerY);
        return home;
    }

    /**
     * Founds a new village of `race` for `people` (adults first, at most DIASPORA_MAX_SETTLERS; at
     * least `minAdults` grown-ups) on the best unclaimed homeland site >= 20 tiles from every town,
     * near the people's centroid; at peace with everyone. Returns it or null.
     */
    _foundHomeland(race, people, minAdults) {
        if (this.villages.length >= 18) return null;
        const adults = people.filter((e) => !e.isChild());
        if (adults.length < minAdults) return null;
        let cx = 0;
        let cy = 0;
        for (const e of adults) {
            cx += e.x;
            cy += e.y;
        }
        cx /= adults.length;
        cy /= adults.length;
        const w = this.world;
        let best = null;
        let bestScore = -Infinity;
        for (let i = 0; i < 160; i++) {
            const tx = 6 + Math.floor(simRandom() * (w.width - 12));
            const ty = 6 + Math.floor(simRandom() * (w.height - 12));
            const t = w.getTile(tx, ty);
            if (!t || !t.isLand() || t.type === TileType.LAVA || t.zoneOwner !== null || t.blocked) continue;
            if (this.villages.some((v) => dist(v.centerX, v.centerY, tx, ty) < 20)) continue;
            const sc = homelandScore(race, w, tx, ty) - dist(tx, ty, cx, cy) * 0.05;
            if (sc > bestScore) {
                bestScore = sc;
                best = { x: tx, y: ty };
            }
        }
        if (!best) return null;
        const home = new Village(race, best.x, best.y, w);
        this._ensureUniqueVillageName(home);
        // Adults first (they lead the exodus), then the children who come with them.
        const settlers = [...adults, ...people.filter((e) => e.isChild())].slice(0, DIASPORA_MAX_SETTLERS);
        // They carry what they learned in the town most of them lived in (their fallen city, or the
        // foreign town that sheltered the exiles).
        const mother = this._mostCommonVillage(settlers);
        if (mother) inheritVillageCulture(home.rlCulture, mother.rlCulture, mother.techLevel);
        for (const other of this.villages) {
            home.setRelation(other.id, 'peace');
            other.setRelation(home.id, 'peace');
        }
        this.villages.push(home);
        this.villageMap.set(home.id, home);
        for (const e of settlers) {
            const camp = e.campaignId != null ? this.campaigns.get(e.campaignId) : null;
            if (camp) camp.memberIds = camp.memberIds.filter((id) => id !== e.id);
            if (e.role === 'leader') {
                const old = this.villageMap.get(e.villageId);
                if (old && old.leaderId === e.id) old.leaderId = null;
                e.role = 'worker';
            }
            e.campaignId = null;
            e.villageId = home.id;
            e.homeBuildingId = null;
            e.workBuildingId = null;
            e.isMilitia = false;
            e.target = null;
            e.state = EntityState.IDLE;
            if (e.role === 'soldier' || e.role === 'scout') e.role = 'worker';
            e.x = best.x + 0.5 + (simRandom() - 0.5) * 1.6;
            e.y = best.y + 0.5 + (simRandom() - 0.5) * 1.6;
            e.path = [];
        }
        home.electNewLeader(settlers.filter((e) => !e.isChild()), w, false);
        sfxAt(this, best.x + 0.5, best.y + 0.5, 0.25)?.playVillageFounded?.();
        w.logEvent('🚩', 'event.homeland', `${home.name} (${race})`, best.x, best.y);
        return home;
    }

    /** The village most of `people` belong to (first in their order on a tie), or null. */
    _mostCommonVillage(people) {
        const count = new Map();
        let best = null;
        let bestN = 0;
        for (const e of people) {
            if (e.villageId == null) continue;
            const n = (count.get(e.villageId) || 0) + 1;
            count.set(e.villageId, n);
            if (n > bestN) {
                bestN = n;
                best = e.villageId;
            }
        }
        return best != null ? this.villageMap.get(best) ?? null : null;
    }

    _settleExpedition(ship, homeVillage) {
        const tgt = ship.targetLand || { x: Math.floor(ship.tx), y: Math.floor(ship.ty) };
        const w = this.world;
        const tile = w.getTile(tgt.x, tgt.y);
        if (!tile || !tile.isLand() || tile.zoneOwner !== null) return null;

        const colony = new Village(homeVillage.race, tgt.x, tgt.y, w);
        this._ensureUniqueVillageName(colony);
        colony.kingdomId = homeVillage.kingdomId;
        colony.kingdomName = homeVillage.kingdomName;
        colony.color = homeVillage.color;
        colony.isCapital = false;
        colony.hasBoats = homeVillage.hasBoats;
        colony.techLevel = Math.max(1, homeVillage.techLevel - 1);
        // A colony carries its mother city's doctrine and culture: grudges and friendships (trust,
        // blood feuds), dynasty, tax custom and its war council's tactic memory.
        colony.doctrine = homeVillage.doctrine;
        colony.trust = new Map(homeVillage.trust);
        colony.bloodFeuds = new Set(homeVillage.bloodFeuds);
        colony.dynastyName = homeVillage.dynastyName;
        colony.taxRate = homeVillage.taxRate;
        colony.government = homeVillage.government;
        if (Array.isArray(homeVillage.tacticHistory)) colony.tacticHistory = [...homeVillage.tacticHistory];
        if (homeVillage.tacticRecord) colony.tacticRecord = JSON.parse(JSON.stringify(homeVillage.tacticRecord));
        colony.lastTacticId = homeVillage.lastTacticId ?? null;
        inheritVillageCulture(colony.rlCulture, homeVillage.rlCulture, homeVillage.techLevel);

        // Inherit diplomacy of parent kingdom (never self-war!)
        for (const other of this.villages) {
            const rel = other.kingdomId === homeVillage.kingdomId ? 'peace' : (homeVillage.isAtWarWith(other.id) ? 'war' : 'peace');
            colony.setRelation(other.id, rel);
            other.setRelation(colony.id, rel);
        }

        const settlers = [];
        for (const pid of (ship.passengers || [])) {
            const e = this.entityMap.get(pid) || this.entities.find((x) => x.id === pid);
            if (!e || !e.isAlive()) continue;
            e.onVesselId = null;
            e.villageId = colony.id;
            e.campaignId = null;
            // Colonists leave their old house (and job) behind in the home village.
            e.homeBuildingId = null;
            e.workBuildingId = null;
            e.x = tgt.x + 0.5 + (simRandom() - 0.5) * 1.2;
            e.y = tgt.y + 0.5 + (simRandom() - 0.5) * 1.2;
            e.path = [];
            settlers.push(e);
        }
        this.villages.push(colony);
        this.villageMap.set(colony.id, colony);
        // civ-intel T6: a settler who set out to found a colony leads it, and has fulfilled its goal.
        const founders = settlers.filter((e) => e.goal?.kind === 'found_colony');
        const claims = founders.length > 0 ? new Map(founders.map((e) => [e.id, { bonus: 50 }])) : null;
        if (settlers.length > 0) colony.electNewLeader(settlers, w, false, claims);
        for (const e of founders) e._completeGoal(this, colony);
        sfxAt(this, tgt.x + 0.5, tgt.y + 0.5, 0.25)?.playVillageFounded?.();
        this.vfx?.spawnPillar?.((tgt.x + 0.5) * w.tileSize, (tgt.y + 0.5) * w.tileSize, colony.color || '#ffd166', 18, 1.1);
        this.world.logEvent('🚩', 'event.colonize', `${homeVillage.kingdomName} → ${colony.name}`, tgt.x, tgt.y);
        return colony;
    }

    /**
     * Makes `v` (already re-flagged to `lord`'s kingdom) share that kingdom's foreign policy:
     * relations toward every other village, trust & blood feuds (keyed by kingdom id) and doctrine.
     */
    _adoptKingdomStance(v, lord) {
        for (const other of this.villages) {
            if (other.id === v.id) continue;
            const rel = other.kingdomId === lord.kingdomId
                ? 'peace'
                : (lord.isAtWarWith(other.id) ? 'war' : 'peace');
            v.setRelation(other.id, rel);
            other.setRelation(v.id, rel);
        }
        v.trust = new Map(lord.trust);
        v.trust.delete(lord.kingdomId);
        v.bloodFeuds = new Set(lord.bloodFeuds);
        v.bloodFeuds.delete(lord.kingdomId);
        v.doctrine = lord.doctrine;
    }

    /** Sets every village pair of kingdoms kA and kB to `status`; a war opens the pair's war ledger, a peace closes it. */
    _setKingdomRelation(kA, kB, status) {
        if (kA === kB) return;
        if (status === 'war') this._warLedger(kA, kB);
        else this.wars.delete(treatyKey(kA, kB));
        for (const va of this.villages) {
            if (va.kingdomId !== kA) continue;
            for (const vb of this.villages) {
                if (vb.kingdomId !== kB) continue;
                va.setRelation(vb.id, status);
                vb.setRelation(va.id, status);
            }
        }
    }

    /** Balanced inter-race specialty barter trade when two kingdoms hold TRADE_PACT or ALLIED status. */
    _executeSpecialtyBarter(a, b) {
        const giveByRace = {
            human: ['food', 'meat', 'gold'],
            elf:   ['herb', 'wood'],
            dwarf: ['iron', 'stone'],
            orc:   ['meat', 'fish', 'stone'],
        };
        const aGive = giveByRace[a.race] || ['food', 'wood'];
        const bGive = giveByRace[b.race] || ['wood', 'stone'];
        const aRes = aGive.find((k) => (a.resources[k] ?? 0) >= 4);
        const bRes = bGive.find((k) => (b.resources[k] ?? 0) >= 4);
        if (aRes && bRes && aRes !== bRes) {
            const mult = (a.race === 'dwarf' || b.race === 'dwarf') ? 4 : 3;
            a.resources[aRes] -= 2;
            b.resources[aRes] = (b.resources[aRes] ?? 0) + mult;
            b.resources[bRes] -= 2;
            a.resources[bRes] = (a.resources[bRes] ?? 0) + mult;
            a.resources.gold += (a.race === 'human' ? 2 : 1);
            b.resources.gold += (b.race === 'human' ? 2 : 1);
            sfxAt(this, a.centerX + 0.5, a.centerY + 0.5)?.playTradeBell?.();
            this.vfx?.spawnText?.((a.centerX + 0.5) * this.world.tileSize, a.centerY * this.world.tileSize - 8, `+${mult} ${bRes}`, '#72efdd', 1.1);
            return true;
        }
        return false;
    }

    /**
     * v24.0 Imperial Geopolitics (diplomacy cadence): realms at war count the war's length, buy peace
     * early when outmatched (_tryBuyPeace) and weigh peace terms (_evaluatePeace, diplomacy.js);
     * saturated empires pursue a peaceful confederation, and any realm may declare a war of interest
     * on its best target (_considerWar: power, gain and distance, era-gated).
     */
    _updateImperialGeopolitics() {
        if (!this.world.laws.diplomacy || this.villages.length < 2) return;
        for (const v of this.villages) {
            if (!v.isAtWar()) continue;
            v.warTimer = (v.warTimer || 0) + 10;
            // A realm facing a bigger enemy buys peace: trade-first realms (humans) early and at
            // the base price, other non-hegemons later and dearer.
            const trader = Boolean(raceCulture(v.race)?.tradeFirst);
            const terms = trader ? { after: TRIBUTE_AFTER_SECONDS, priceMult: 1 } : TRIBUTE_TERMS[v.doctrine];
            if (terms && v.warTimer >= terms.after) this._tryBuyPeace(v, terms.priceMult);
        }
        // Exhaustion against war score: the loser offers terms, the winner takes them or fights on.
        this._evaluatePeace();

        for (const v of this.villages) {
            if (v.isAtWar()) continue;
            v.warTimer = 0;

            if (v.techLevel < 2 || v.population < 16) continue;
            const saturated = v.isBorderSaturated(this.world);
            // Diplomats only look abroad once their borders are full.
            if (v.doctrine === 'diplomatic' && !saturated) continue;

            // Nearest foreign city-state/village (confederation partner, a hegemon's first grudge)
            let nearest = null;
            let bestDist = Infinity;
            for (const o of this.villages) {
                if (o.kingdomId === v.kingdomId) continue;
                const d = dist(v.centerX, v.centerY, o.centerX, o.centerY);
                if (d < bestDist) {
                    bestDist = d;
                    nearest = o;
                }
            }
            if (!nearest) continue;

            // Blood Hegemons actively erode trust with foreign neighbors
            if (v.doctrine === 'blood_hegemon') {
                this._adjustKingdomTrust(v.kingdomId, nearest.kingdomId, -10);
                this._adjustKingdomTrust(nearest.kingdomId, v.kingdomId, -10);
            }

            // Path A: Peaceful Confederation at the kingdom level if deeply allied & >= 2.2x stronger
            // (never for blood_hegemon, and locked for CONFEDERATION_COOLDOWN_TICKS after joining)
            const tier = this._kingdomTier(v.kingdomId, nearest.kingdomId);
            const targetKingdomId = nearest.kingdomId;
            const targetVillages = this.villages.filter((o) => o.kingdomId === targetKingdomId);
            const onCooldown = targetVillages.some((o) => (o.confederatedUntil ?? 0) > this.aiTick);
            const myKingdomPop = this._kingdomPopulation(v.kingdomId);
            const theirKingdomPop = this._kingdomPopulation(targetKingdomId);
            if (
                saturated &&
                v.doctrine !== 'blood_hegemon' &&
                tier === 'allied' &&
                !onCooldown &&
                myKingdomPop >= Math.max(20, theirKingdomPop * 2.2)
            ) {
                const oldName = nearest.kingdomName;
                for (const tv of targetVillages) {
                    tv.kingdomId = v.kingdomId;
                    tv.kingdomName = v.kingdomName;
                    tv.color = v.color;
                    tv.isCapital = false;
                    tv.confederatedUntil = this.aiTick + CONFEDERATION_COOLDOWN_TICKS;
                    this._adoptKingdomStance(tv, v);
                }
                this._pruneDeadKingdoms();
                this.world.logEvent('crown', 'event.confederation', `${oldName} → ${v.kingdomName}`, nearest.centerX, nearest.centerY);
                return;
            }
            // Path B: a war of interest on the best target (gain x win odds over distance), and a blood
            // feud when the aggressor is a hegemon, the grudge runs deep, or orcs and elves meet.
            const pick = this._considerWar(v, saturated);
            if (pick) {
                const target = pick.target;
                // A realm that marches on a treaty partner breaks its word first (treaties.js).
                if (pick.betray) this._breakTreaties(v.kingdomId, target.kingdomId);
                v.warTargetVillageId = target.id;
                target.warTargetVillageId = v.id;
                this._adjustKingdomTrust(v.kingdomId, target.kingdomId, -50);
                this._adjustKingdomTrust(target.kingdomId, v.kingdomId, -50);
                if (v.doctrine === 'blood_hegemon' || this._kingdomTrust(v.kingdomId, target.kingdomId) <= -70 || (v.race === 'orc' && target.race === 'elf') || (v.race === 'elf' && target.race === 'orc')) {
                    v.bloodFeuds.add(target.kingdomId);
                    target.bloodFeuds.add(v.kingdomId);
                }
                this._setKingdomRelation(v.kingdomId, target.kingdomId, 'war');
                sfxAt(this, target.centerX + 0.5, target.centerY + 0.5, 0.35)?.playWarHorn?.();
                this.world.logEvent('war', WAR_REASON_EVENTS[pick.reason] ?? 'event.mobilize', `${v.kingdomName} → ${target.name} (${target.kingdomName})`, target.centerX, target.centerY);
                // The target's defensive allies and overlord answer the call to arms.
                this._callToArms(target.kingdomId, v.kingdomId);
                return;
            }
        }
    }

    /** Total population of a kingdom's villages. */
    _kingdomPopulation(kingdomId) {
        let n = 0;
        for (const o of this.villages) if (o.kingdomId === kingdomId) n += o.population;
        return n;
    }

    /**
     * True when `o` stands with `v` against an aggressor: a defensive alliance or v's overlord (treaties.js),
     * allied trust, or trade partners where either is a trade-first realm.
     */
    _isCoalitionPartner(v, o) {
        if (this._treaty(v.kingdomId, o.kingdomId, 'alliance') || this._overlordOf(v.kingdomId) === o.kingdomId) return true;
        const tier = this._kingdomTier(v.kingdomId, o.kingdomId);
        if (tier === 'allied') return true;
        return tier === 'trade_pact' && Boolean(raceCulture(v.race)?.tradeFirst || raceCulture(o.race)?.tradeFirst);
    }

    /**
     * Alliances deter: when the target's kingdom plus its coalition partners (allies; trade-pact
     * partners where a trade-first realm is involved, so human trade networks shelter their partners)
     * outnumber the aggressor's kingdom, the war odds drop to ALLIANCE_DETERRENCE.
     */
    _allianceDeterrence(aggressor, target) {
        let coalition = this._kingdomPopulation(target.kingdomId);
        const seen = new Set([aggressor.kingdomId, target.kingdomId]);
        for (const o of this.villages) {
            if (seen.has(o.kingdomId)) continue;
            seen.add(o.kingdomId);
            if (o.isAtWarWith(target.id)) continue;
            if (this._isCoalitionPartner(target, o)) coalition += this._kingdomPopulation(o.kingdomId);
        }
        return coalition >= this._kingdomPopulation(aggressor.kingdomId) ? ALLIANCE_DETERRENCE : 1;
    }

    /**
     * The tribute `v` would pay for peace (`priceMult` times the base price, which grows with its
     * kingdom's population): { price, pay } in TRIBUTE_GOODS it can spare, or null when it cannot.
     */
    _tributeBill(v, priceMult = 1) {
        const r = v.resources;
        const price = Math.round((TRIBUTE_BASE + this._kingdomPopulation(v.kingdomId) * TRIBUTE_PER_OWN_HEAD) * priceMult);
        // Paid in gold (the treasury first), then iron, then the food it can spare (3 per head kept), then stone.
        const spare = { gold: (r.gold || 0) + Math.max(0, v.treasury || 0), iron: r.iron || 0, food: Math.max(0, (r.food || 0) - v.population * 3), stone: r.stone || 0 };
        const pay = {};
        let left = price;
        for (const k of TRIBUTE_GOODS) {
            const n = Math.min(spare[k], left);
            if (n > 0) pay[k] = n;
            left -= n;
        }
        return left > 0 ? null : { price, pay };
    }

    /** Moves a tribute bill from `payer` (its gold from the treasury first) to `payee`. */
    _payTribute(payer, payee, bill) {
        for (const [k, n] of Object.entries(bill.pay)) {
            let fromStock = n;
            if (k === 'gold') {
                const fromTreasury = Math.min(Math.max(0, payer.treasury || 0), n);
                payer.treasury = (payer.treasury || 0) - fromTreasury;
                fromStock -= fromTreasury;
            }
            payer.resources[k] = Math.max(0, payer.resources[k] - fromStock);
            payee.resources[k] = (payee.resources[k] || 0) + n;
        }
    }

    /**
     * A village at war offers each enemy kingdom that outnumbers its own tribute (TRIBUTE_GOODS it
     * can spare; `priceMult` times the base price) for peace and a truce. Hegemons and blood feuds
     * take it less often. True when peace was bought.
     */
    _tryBuyPeace(v, priceMult = 1) {
        const ownPop = this._kingdomPopulation(v.kingdomId);
        for (const other of this.villages) {
            if (other.kingdomId === v.kingdomId || !v.isAtWarWith(other.id)) continue;
            if (this._kingdomPopulation(other.kingdomId) < ownPop) continue;
            const bill = this._tributeBill(v, priceMult);
            if (!bill) continue;
            const feud = v.bloodFeuds?.has(other.kingdomId) || other.bloodFeuds?.has(v.kingdomId);
            const accept = feud ? 0.25 : (other.doctrine === 'blood_hegemon' ? 0.35 : 0.7);
            if (simRandom() >= accept) continue;
            this._payTribute(v, other, bill);
            this._signTruce(v.kingdomId, other.kingdomId, this._truceTicks(v.kingdomId, other.kingdomId), { tributeFrom: v.kingdomId, tributeTo: other.kingdomId, priceMult });
            v.warTimer = 0;
            this.world.logEvent('☮', 'event.tribute', `${v.kingdomName} → ${other.kingdomName} (${bill.price})`, v.centerX, v.centerY);
            return true;
        }
        return false;
    }

    /** True while a truce between kingdoms kA and kB holds. Kept for the tests (the sim reads _bindingTreaty). */
    _hasTruce(kA, kB) {
        const t = this.treaties.get(treatyKey(kA, kB));
        return Boolean(t && t.type === 'truce' && t.until > this.aiTick);
    }

    /**
     * Makes peace between two kingdoms with a truce of `ticks` (default: by era, _truceTicks; neither
     * may declare war on the other meanwhile); grudges are reset to at least neutral and the war
     * ledger is closed. `terms` record the peace ({ kind: white | tribute | cession }); a tribute
     * truce names its tribute ({ tributeFrom, tributeTo, priceMult } and, paid yearly, { yearlyMult,
     * paymentsLeft, nextPayment }) so it can be paid, and — bought mid-war, without a `kind` —
     * renewed (see _updateTreaties).
     */
    _signTruce(kA, kB, ticks = null, terms = null) {
        if (kA === kB) return;
        ticks ??= this._truceTicks(kA, kB);
        this._setKingdomRelation(kA, kB, 'peace');
        // A truce still running keeps its start, end (if later) and tribute terms.
        const key = treatyKey(kA, kB);
        this.wars.delete(key);
        const prev = this.treaties.get(key);
        const live = prev && prev.until > this.aiTick ? prev : null;
        this.treaties.set(key, {
            type: 'truce',
            since: live ? live.since : this.aiTick,
            until: Math.max(this.aiTick + ticks, live ? live.until : 0),
            terms: terms ?? live?.terms ?? null,
        });
        for (const [x, y] of [[kA, kB], [kB, kA]]) {
            const tr = this._kingdomTrust(x, y);
            if (tr < 0) this._adjustKingdomTrust(x, y, -tr);
        }
        for (const a of this.villages) {
            if (a.kingdomId !== kA && a.kingdomId !== kB) continue;
            const foe = a.kingdomId === kA ? kB : kA;
            const tgt = a.warTargetVillageId != null ? this.villageMap.get(a.warTargetVillageId) : null;
            if (tgt && tgt.kingdomId === foe) a.warTargetVillageId = null;
        }
        // Allies called to arms for either side make peace with the other too.
        this._endAlliedWars(kA, kB);
    }

    /**
     * Treaty upkeep (diplomacy cadence): yearly tribute instalments come due (a payer that cannot pay
     * defaults and the truce ends); a blood feud ends once a truce has held FEUD_HEAL_TICKS; treaties
     * whose time is up end. A truce bought with tribute mid-war (_tryBuyPeace: terms without a `kind`)
     * is renewed instead while the payer can still afford the same tribute and the payee still
     * outnumbers it: the tributary keeps paying, so its overlord has no cause to march the moment the
     * truce runs out. Peace-treaty tribute (_concludePeace: terms with a `kind`) is one-off or yearly
     * for N years as agreed, and ends with its truce. Every other treaty type is kept by _treatyUpkeep
     * (treaties.js).
     */
    _updateTreaties() {
        for (const [key, t] of Array.from(this.treaties.entries())) {
            if (!this.treaties.has(key)) continue;
            if (t.type !== 'truce') {
                this._treatyUpkeep(key, t);
                continue;
            }
            const [kA, kB] = treatyKingdoms(key);
            if (t.until > this.aiTick) {
                this._payYearlyTribute(key, t);
                if (this.treaties.has(key)) this._healFeud(kA, kB, t);
                continue;
            }
            this._healFeud(kA, kB, t);
            const terms = t.terms?.kind == null ? t.terms : null;
            const payer = terms?.tributeFrom != null ? this._kingdomLead(terms.tributeFrom) : null;
            const payee = terms?.tributeTo != null ? this._kingdomLead(terms.tributeTo) : null;
            if (payer && payee && this._kingdomPopulation(payee.kingdomId) >= this._kingdomPopulation(payer.kingdomId)) {
                const bill = this._tributeBill(payer, terms.priceMult ?? 1);
                if (bill) {
                    this._payTribute(payer, payee, bill);
                    t.until = this.aiTick + this._truceTicks(kA, kB);
                    this.world.logEvent('☮', 'event.tribute', `${payer.kingdomName} → ${payee.kingdomName} (${bill.price})`, payer.centerX, payer.centerY);
                    continue;
                }
            }
            this._endTreaty(key, 'expired');
        }
    }

    /**
     * The village that speaks for a kingdom: its founding village, else its first own town (not an
     * occupied province), else its first village.
     */
    _kingdomLead(kingdomId) {
        const founder = this.villageMap.get(kingdomId);
        if (founder && founder.kingdomId === kingdomId) return founder;
        let first = null;
        for (const v of this.villages) {
            if (v.kingdomId !== kingdomId) continue;
            if (v.formerKingdomId == null) return v;
            first ??= v;
        }
        return first;
    }

    /** Kingdom kA's trust toward kingdom kB (every village of a kingdom holds the same value). */
    _kingdomTrust(kA, kB) {
        if (kA === kB) return 100;
        return this._kingdomLead(kA)?.getTrust(kB) ?? 0;
    }

    /** Relation tier of kingdom kA toward kingdom kB (see trustTier). */
    _kingdomTier(kA, kB) {
        return kA === kB ? 'allied' : trustTier(this._kingdomTrust(kA, kB));
    }

    /**
     * Moves kingdom kA's trust toward kingdom kB by `delta` on every village of kA, so colonies and
     * provinces never keep a stale copy. Returns the new value.
     */
    _adjustKingdomTrust(kA, kB, delta) {
        if (kA === kB) return 100;
        const next = Math.max(-100, Math.min(100, this._kingdomTrust(kA, kB) + delta));
        for (const v of this.villages) if (v.kingdomId === kA) v.trust.set(kB, next);
        return next;
    }

    /** War appetite of a village's ruler: a pacifist's warChanceMult (else 1). */
    _warChanceMult(v) {
        const leader = v.leaderId != null ? this.entityMap.get(v.leaderId) : null;
        return (leader?.personality ? PERSONALITY_DEFS[leader.personality]?.warChanceMult : null) ?? 1;
    }

    /** Kingdoms with a village within CRISIS_PACT_RADIUS tiles of a living boss monster. */
    _kingdomsNearBoss() {
        const out = new Set();
        const bosses = this.entities.filter((e) => e.isAlive() && BOSS_RACES.has(e.race));
        if (bosses.length === 0) return out;
        for (const v of this.villages) {
            if (bosses.some((m) => dist(v.centerX + 0.5, v.centerY + 0.5, m.x, m.y) <= CRISIS_PACT_RADIUS)) out.add(v.kingdomId);
        }
        return out;
    }

    _updateDiplomacy() {
        if (!this.world.laws.diplomacy || this.villages.length < 2) return;
        const aggMult = this.world.currentAge?.aggMult ?? 1.0;
        const threatened = this._kingdomsNearBoss();

        // Build one representative per distinct kingdom so diplomacy operates at kingdom scale
        const kingdoms = new Map();
        for (const v of this.villages) {
            if (v.kingdomId === v.id || !kingdoms.has(v.kingdomId)) {
                kingdoms.set(v.kingdomId, v);
            }
        }
        const kList = Array.from(kingdoms.values());

        for (let i = 0; i < kList.length; i++) {
            for (let j = i + 1; j < kList.length; j++) {
                const a = kList[i];
                const b = kList[j];

                // Crisis Pact: two warring kingdoms both menaced by a mythic boss make peace (with a truce).
                if (a.isAtWarWith(b.id) && threatened.has(a.kingdomId) && threatened.has(b.kingdomId)) {
                    this._adjustKingdomTrust(a.kingdomId, b.kingdomId, 18);
                    this._adjustKingdomTrust(b.kingdomId, a.kingdomId, 18);
                    this._signTruce(a.kingdomId, b.kingdomId);
                    sfxAt(this, a.centerX + 0.5, a.centerY + 0.5, 0.35)?.playPeaceTreaty?.();
                    this.world.logEvent('☮', 'event.crisisPact', `${a.kingdomName} ↔ ${b.kingdomName}`);
                    continue;
                }

                // Lore-based diplomatic doctrines between races
                const pair = [a.race, b.race].sort().join(':');
                let loreBonus = 0;
                if (a.race === b.race) loreBonus = -4; // Rebelled kingdoms remain wary
                else if (pair === 'dwarf:human') loreBonus = 18;
                else if (pair === 'elf:orc') loreBonus = -24;
                else if (pair === 'elf:human' && (a.countActive(BuildingType.ACADEMY) > 0 || b.countActive(BuildingType.MARKET) > 0)) loreBonus = 12;

                // Envoy negotiation roll shaped by ruler diplomacy & lore doctrines
                const dipScore = ((a.leaderRating ?? 5) + (b.leaderRating ?? 5)) * 1.5;
                // Temper of the two races (aggression) and diplomats at the table shift the envoy roll.
                const raceTemper = ((RACES[a.race]?.aggression ?? 0.35) + (RACES[b.race]?.aggression ?? 0.35) - 0.6) * 0.2;
                const envoys = (a.doctrine === 'diplomatic' ? 0.05 : 0) + (b.doctrine === 'diplomatic' ? 0.05 : 0);
                const successChance = Math.max(0.18, Math.min(0.85, 0.48 + (dipScore + loreBonus) * 0.008 - (aggMult - 1) * 0.15 - raceTemper + envoys));
                const prevTier = this._kingdomTier(a.kingdomId, b.kingdomId);
                // A war-tier grudge between realms at peace (e.g. a hegemon fuming at a tributary) is
                // not a war: envoys then only mend trust, they neither make nor refuse a peace.
                const atWar = a.isAtWarWith(b.id);

                if (simRandom() < successChance) {
                    const isBloodFeud = a.bloodFeuds?.has(b.kingdomId) || b.bloodFeuds?.has(a.kingdomId);
                    const activeSiege = atWar && (
                        (a.captureProgress || 0) > 2 || (b.captureProgress || 0) > 2 ||
                        Array.from(this.campaigns.values()).some((c) =>
                            (c.phase === 'staging' || c.phase === 'assaulting' || c.phase === 'marching' || c.phase === 'naval') &&
                            ((c.kingdomId === a.kingdomId && this.villageMap.get(c.targetVillageId)?.kingdomId === b.kingdomId) ||
                             (c.kingdomId === b.kingdomId && this.villageMap.get(c.targetVillageId)?.kingdomId === a.kingdomId))
                        )
                    );
                    if (activeSiege) continue;
                    const refusesPeace = atWar && prevTier === 'war' && (isBloodFeud || a.doctrine === 'blood_hegemon' || b.doctrine === 'blood_hegemon') && a.population >= 8 && b.population >= 8;
                    if (refusesPeace && simRandom() < 0.82) {
                        this.world.logEvent('war', 'event.peaceRejected', `${a.kingdomName} ✕ ${b.kingdomName}`, a.centerX, a.centerY);
                        continue;
                    }
                    const delta = 12 + Math.floor(simRandom() * 14);
                    this._adjustKingdomTrust(a.kingdomId, b.kingdomId, delta);
                    this._adjustKingdomTrust(b.kingdomId, a.kingdomId, delta);
                    const tier = this._kingdomTier(a.kingdomId, b.kingdomId);
                    if (atWar && prevTier === 'war' && tier !== 'war') {
                        // Ensure newly signed peace treaty grants baseline cooperation trust (>= 12) for mutual aid!
                        for (const [x, y] of [[a.kingdomId, b.kingdomId], [b.kingdomId, a.kingdomId]]) {
                            const tr = this._kingdomTrust(x, y);
                            if (tr < 12) this._adjustKingdomTrust(x, y, 12 - tr);
                        }
                        this._signTruce(a.kingdomId, b.kingdomId);
                        sfxAt(this, a.centerX + 0.5, a.centerY + 0.5, 0.35)?.playPeaceTreaty?.();
                        this.world.logEvent('☮', 'event.peace', `${a.kingdomName} ↔ ${b.kingdomName}`);
                    } else if (tier === 'trade_pact' && prevTier === 'trade_pact' && simRandom() < 0.28) {
                        // Envoys exchange gifts: a trade pact deepens toward friendship. (Royal marriages
                        // are real treaties from the fourth era: treaties.js.)
                        this._adjustKingdomTrust(a.kingdomId, b.kingdomId, 25);
                        this._adjustKingdomTrust(b.kingdomId, a.kingdomId, 25);
                    } else if (tier === 'trade_pact' || tier === 'allied') {
                        this._executeSpecialtyBarter(a, b);
                    }
                } else {
                    // Pacifist rulers let grievances slide (warChanceMult); allies and in-laws by half.
                    const bonded = this._treaty(a.kingdomId, b.kingdomId, 'alliance') || this._treaty(a.kingdomId, b.kingdomId, 'marriage');
                    const drop = -Math.round((12 + Math.floor(simRandom() * 16)) * (this._warChanceMult(a) + this._warChanceMult(b)) * 0.5 * (bonded ? 0.5 : 1));
                    this._adjustKingdomTrust(a.kingdomId, b.kingdomId, drop);
                    this._adjustKingdomTrust(b.kingdomId, a.kingdomId, drop);
                    const tier = this._kingdomTier(a.kingdomId, b.kingdomId);
                    // A truce or any treaty that bars war holds; a vassal declares no war.
                    const barred = Boolean(this._bindingTreaty(a.kingdomId, b.kingdomId)) ||
                        this._overlordOf(a.kingdomId) != null || this._overlordOf(b.kingdomId) != null;
                    // A coalition behind the weaker side keeps a feud cold (ALLIANCE_DETERRENCE odds of war).
                    // From the fifth era a realm already at war does not open a second front.
                    const secondFront = (a.techLevel >= 5 && a.isAtWar()) || (b.techLevel >= 5 && b.isAtWar());
                    if (tier === 'war' && prevTier !== 'war' && !barred && !secondFront &&
                        simRandom() < Math.min(this._allianceDeterrence(a, b), this._allianceDeterrence(b, a))) {
                        this._setKingdomRelation(a.kingdomId, b.kingdomId, 'war');
                        sfxAt(this, a.centerX + 0.5, a.centerY + 0.5, 0.4)?.playWarHorn?.();
                        this.world.logEvent('⚔', 'event.war', `${a.kingdomName} vs ${b.kingdomName}`);
                        // A falling-out: the weaker realm is the one defending, and calls its allies.
                        const aWeaker = this._kingdomPower(a.kingdomId) < this._kingdomPower(b.kingdomId);
                        this._callToArms(aWeaker ? a.kingdomId : b.kingdomId, aWeaker ? b.kingdomId : a.kingdomId);
                    }
                }
            }
        }
    }

    findNearestSameRace(entity, maxRange) {
        let best = null;
        let bestDist = maxRange;
        this._forEntitiesInRadius(entity.x, entity.y, maxRange, (other) => {
            if (other.id === entity.id || !other.isAlive() || other.race !== entity.race) return;
            const d = dist(entity.x, entity.y, other.x, other.y);
            if (d < bestDist) {
                bestDist = d;
                best = other;
            }
        });
        return best;
    }

    // =========================================================================
    // Threat & Target Queries
    // =========================================================================
    /** @param {(other: Entity, d: number) => boolean} [accept] optional extra filter (e.g. reachability) */
    findNearestEnemyFor(entity, maxRange, preferCombatants = false, accept = null) {
        let best = null;
        let bestScore = Infinity;

        this._forEntitiesInRadius(entity.x, entity.y, maxRange, (other) => {
            if (other.id === entity.id || !other.isAlive()) return;
            if (!this._isHostilePair(entity, other)) return;
            const d = dist(entity.x, entity.y, other.x, other.y);
            if (d > maxRange) return;
            if (accept && !accept(other, d)) return;
            // During active sieges, ignore fleeing non-combatant workers > 2.2 tiles away so armies focus on defenders & towers!
            if (preferCombatants && other.raceDef?.isCivilized && other.role === 'worker' && !other.isMilitia && d > 2.2) {
                return;
            }
            const score = d + (preferCombatants && other.role === 'worker' && !other.isMilitia ? 5 : 0);
            if (score < bestScore) {
                bestScore = score;
                best = other;
            }
        });
        return best;
    }

    findNearestPredator(entity, maxRange) {
        let best = null;
        let bestDist = maxRange;
        this._forEntitiesInRadius(entity.x, entity.y, maxRange, (other) => {
            if (!other.isAlive() || other.id === entity.id) return;
            if (!this._isHostilePair(other, entity)) return;
            const d = dist(entity.x, entity.y, other.x, other.y);
            if (d < bestDist) {
                bestDist = d;
                best = other;
            }
        });
        return best;
    }

    /**
     * Threat power of a monster and its pack (same-race hostile creatures within `packR` tiles):
     * HP x damage each, bosses (lair / fearless behaviour) BOSS_THREAT_MULT times that.
     */
    monsterThreatPower(m, packR = 5) {
        const mult = (e) => {
            const beh = raceBehavior(e.race);
            return beh.lairRadius > 0 || beh.fearless ? BOSS_THREAT_MULT : 1;
        };
        let pow = m._combatPower() * mult(m);
        this._forEntitiesInRadius(m.x, m.y, packR, (o) => {
            if (o.id === m.id || o.race !== m.race || !o.isAlive() || o.corralId !== null || o.villageId !== null) return;
            if (dist(o.x, o.y, m.x, m.y) <= packR) pow += o._combatPower() * mult(o);
        });
        return pow;
    }

    /**
     * Monsters threatening a village: live hostile non-citizens (not livestock) within `range` of the
     * centre that prey on its race or on everyone. Wildlife that does not hunt people, and sea
     * creatures (they cannot come ashore), are left alone.
     */
    _monstersThreatening(v, range = 14) {
        const out = [];
        this._forEntitiesInRadius(v.centerX + 0.5, v.centerY + 0.5, range, (e) => {
            if (!e.isAlive() || e.villageId !== null || e.corralId !== null || e.onVesselId != null) return;
            const def = RACES[e.race];
            if (!def || def.isCivilized || !def.isHostile || e.habitat === 'aquatic') return; // sea creatures stay at sea
            if (Array.isArray(def.prey) && !def.prey.includes(v.race) && e.prowlVillageId !== v.id) return;
            const d = dist(e.x, e.y, v.centerX + 0.5, v.centerY + 0.5);
            if (d > range) return;
            // A prowling pack stalking the outskirts goes unnoticed until it reaches the village core.
            if (e.prowlVillageId === v.id && d > PROWL_ALARM_DIST) return;
            out.push(e);
        });
        return out;
    }

    findWarTargetForVillage(village) {
        let best = null;
        let bestDist = Infinity;
        const cx = village.centerX + 0.5;
        const cy = village.centerY + 0.5;
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (!e.isAlive() || e.villageId === null) continue;
            if (!village.isAtWarWith(e.villageId)) continue;
            const d = dist(cx, cy, e.x, e.y);
            if (d < bestDist) {
                bestDist = d;
                best = e;
            }
        }
        return best;
    }

    /** @param {(e: Entity) => boolean} [accept] optional extra filter (e.g. only the monsters a village rallied against) */
    _findEnemyNearPoint(px, py, village, maxRange, accept = null) {
        let best = null;
        let bestDist = maxRange;
        this._forEntitiesInRadius(px, py, maxRange, (e) => {
            if (!e.isAlive()) return;
            const def = RACES[e.race];
            const hostile =
                Boolean(def && def.isHostile && !def.isCivilized && e.corralId === null) ||
                (e.villageId !== null && village.isAtWarWith(e.villageId));
            if (!hostile || (accept && !accept(e))) return;
            const d = dist(px, py, e.x, e.y);
            if (d < bestDist) {
                bestDist = d;
                best = e;
            }
        });
        return best;
    }

    /** Tower target acquisition: respects Elf Shadow Ambush forest stealth & prioritizes Siege units during fortress_stand! */
    _findTowerTarget(px, py, village, maxRange) {
        let best = null;
        let bestScore = -Infinity;
        this._forEntitiesInRadius(px, py, maxRange, (e) => {
            if (!e.isAlive()) return;
            const def = RACES[e.race];
            const hostile =
                Boolean(def && def.isHostile && !def.isCivilized) ||
                (e.villageId !== null && village.isAtWarWith(e.villageId));
            if (!hostile) return;
            const d = dist(px, py, e.x, e.y);
            if (d > maxRange) return;

            // Elf Shadow Ambush: units inside FOREST tiles reduce tower detection range by 45%!
            const camp = this.getCampaign(e.campaignId);
            if (camp?.tactic?.forestStealth) {
                const t = this.world.getTile(Math.floor(e.x), Math.floor(e.y));
                if (t && t.type === TileType.FOREST && d > maxRange * 0.55) return;
            }

            let score = (maxRange - d) * 4;
            if (village.activeDefense === 'fortress_stand' && e.unitClass === CombatClass.SIEGE) score += 28;
            if (e.unitClass === CombatClass.BATTLEMAGE) score += 12;
            if (score > bestScore) {
                bestScore = score;
                best = e;
            }
        });
        return best;
    }

    /** Finds a coastal water/land pair near an enemy city for Warship amphibious beachhead landing. */
    _findCoastalLandingNear(targetCity) {
        const w = this.world;
        let best = null;
        let bestDist = Infinity;
        const r = 14;
        for (let dy = -r; dy <= r; dy += 2) {
            for (let dx = -r; dx <= r; dx += 2) {
                const lx = targetCity.centerX + dx;
                const ly = targetCity.centerY + dy;
                const lt = w.getTile(lx, ly);
                if (!lt || !lt.isLand() || lt.type === TileType.LAVA) continue;
                const water = this._findWaterTileNear(lx, ly);
                if (!water) continue;
                const d = Math.hypot(dx, dy);
                if (d >= 3 && d < bestDist) {
                    bestDist = d;
                    best = { waterX: water.x, waterY: water.y, landX: lx, landY: ly };
                }
            }
        }
        return best;
    }

    /**
     * A couple split between two towns (a colony, a garrison, an emigrant) lives together again: one of
     * them moves to the smaller town, when both are of one kingdom, near enough to walk and it has
     * room. Where that cannot be, the marriage ends and both may marry again.
     */
    _reuniteCouple(a, b) {
        if (a.villageId === b.villageId || a.villageId === null || b.villageId === null) return;
        if (a.campaignId != null || b.campaignId != null || a.onVesselId != null || b.onVesselId != null) return; // wait for them to come home
        const va = this.villageMap.get(a.villageId);
        const vb = this.villageMap.get(b.villageId);
        if (!va || !vb) return;
        const movers = va.population >= vb.population ? [a, b] : [b, a];
        const mover = movers.find((e) => {
            const to = e === a ? vb : va;
            return e.role !== 'leader' && to.population < to.maxPop;
        });
        if (mover && va.kingdomId === vb.kingdomId && this._bordersTouchOrNear(va, vb, 40)) {
            mover.villageId = (mover === a ? vb : va).id;
            mover.homeBuildingId = null;
            mover.workBuildingId = null;
            mover.corralId = null;
            mover.state = 'idle';
            mover.target = null;
            mover.path = [];
            return;
        }
        for (const e of [a, b]) {
            e.spouseId = null;
            e.spouseName = null;
        }
    }

    /** Returns true if villages A and B share adjacent borders or sit within `maxDist` tiles on the same landmass. */
    _bordersTouchOrNear(a, b, maxDist = 28) {
        if (!a || !b || a.id === b.id) return false;
        const d = dist(a.centerX, a.centerY, b.centerX, b.centerY);
        if (d <= maxDist && !routeCrossesDeepWater(this.world, a.centerX, a.centerY, b.centerX, b.centerY)) {
            return true;
        }
        for (const key of b.tiles) {
            const [bx, by] = key.split(',').map(Number);
            if (
                a.tiles.has(`${bx + 1},${by}`) ||
                a.tiles.has(`${bx - 1},${by}`) ||
                a.tiles.has(`${bx},${by + 1}`) ||
                a.tiles.has(`${bx},${by - 1}`)
            ) {
                return true;
            }
        }
        return false;
    }

    /** Places up to `count` signature Tribe A blueprints near (anchorX, anchorY) inside owner's territory. */
    _placeConquerorStructures(owner, anchorX, anchorY, types) {
        const placed = [];
        for (const bt of types) {
            const f = getFootprint({ type: bt });
            let done = false;
            for (let r = 0; r <= 7 && !done; r++) {
                for (let dy = -r; dy <= r && !done; dy++) {
                    for (let dx = -r; dx <= r && !done; dx++) {
                        if (r > 0 && Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                        const ax = anchorX + dx - Math.floor(f.w / 2);
                        const ay = anchorY + dy - Math.floor(f.h / 2);
                        if (!owner.canPlaceFootprint(this.world, bt, ax, ay)) continue;
                        const nb = new Building(bt, ax, ay, owner.id, false);
                        nb.styleRace = owner.race;
                        owner.buildings.push(nb);
                        occupyFootprint(this.world, nb);
                        placed.push(nb);
                        done = true;
                    }
                }
            }
        }
        return placed;
    }

    /**
     * Completes a city conquest after Tribe B's Town Hall has been demolished:
     * - Direct Land Annexation (nearby/bordering): absorbs 100% of tiles, citizens & buildings into Tribe A,
     *   destroys Tribe B's Town Hall, and stamps Tribe A blueprints on the annexed land.
     * - Distant/Overseas Province: converts v.race to Tribe A and erects a new Tribe A Town Hall blueprint.
     */
    /**
     * `captor` takes village `v`: annexed into captor when their borders touch, else a province of
     * captor's kingdom. `opts.cession` (a town ceded by treaty, see diplomacy.js) has no combat side
     * effects: no spoils, no demolition or explosions, no conqueror outposts, no conquest event, and
     * it is not a town lost in the war ledger; a province keeps its town hall.
     */
    _conquerVillage(v, captor, members = [], opts = {}) {
        const cession = Boolean(opts.cession);
        const prevKingdomName = v.kingdomName;
        const prevKingdomId = v.kingdomId;
        const prevRace = v.race;
        if (!cession) this._recordWarConquest(v.kingdomId, captor.kingdomId);
        // The losing kingdom is shaken (civ-intel T4 stability).
        if (prevKingdomId !== captor.kingdomId) this._townLost(prevKingdomId, cession ? STAB_TOWN_CEDED : STAB_TOWN_LOST, v);

        const isDirectAnnex = this._bordersTouchOrNear(captor, v, 28) &&
            this.villageMap.has(v.id) && this.villageMap.has(captor.id) && captor.id !== v.id;

        // 1. Demolish Tribe B's Town Hall (release footprint & scrub any entity references to it).
        // A ceded province keeps its hall; a ceded town merged into its new master gives it up quietly.
        const oldHall = v.buildings.find((b) => b.type === BuildingType.TOWN_HALL) || null;
        let oldHallAnchor = oldHall ? { x: oldHall.x, y: oldHall.y } : { x: Math.max(0, v.centerX - 1), y: Math.max(0, v.centerY - 1) };
        if (oldHall && (!cession || isDirectAnnex)) {
            const hc = buildingCenter(oldHall);
            releaseFootprint(this.world, oldHall);
            if (!cession) this.vfx?.spawnExplosion?.(hc.x * this.world.tileSize, hc.y * this.world.tileSize, 0.95);
            v.buildings = v.buildings.filter((b) => b.id !== oldHall.id);
            for (const e of this.entities) {
                if (e.homeBuildingId === oldHall.id) e.homeBuildingId = null;
                if (e.workBuildingId === oldHall.id) e.workBuildingId = null;
            }
        }

        // 2. Spoils of conquest for victorious empire
        if (!cession) {
            const pillageBonus = captor.activeTactic === 'orc_pillage' ? 1.8 : 1.0;
            captor.resources.gold += Math.round(35 * pillageBonus);
            captor.resources.stone += 30;
            captor.resources.wood += 25;
            captor.addTech(15, this.world);
            captor.stability = Math.min(100, (captor.stability ?? 75) + 12);
        }
        if (captor.warTargetVillageId === v.id) captor.warTargetVillageId = null;

        // Disband campaigns aimed at or launched by this conquered city (a conquest is a win for the
        // conquering kingdom's waves: they remember the tactic that took the city).
        for (const [cid, camp] of Array.from(this.campaigns.entries())) {
            if (camp.targetVillageId === v.id || camp.villageId === v.id) {
                const won = !cession && camp.targetVillageId === v.id && this.villageMap.get(camp.villageId)?.kingdomId === captor.kingdomId;
                this._disbandCampaign(cid, won ? 'win' : null);
            }
        }

        if (isDirectAnnex) {
            // ===== MODE 1: DIRECT LAND ANNEXATION INTO TRIBE A =====
            v.kingdomId = captor.kingdomId;
            v.kingdomName = captor.kingdomName;
            v.color = captor.color;
            v.captureProgress = 0;
            v.capturingKingdomId = null;
            v.annexedInto = captor.id;

            // Transfer 100% of Tribe B's territory tiles into Tribe A
            for (const key of v.tiles) {
                const [tx, ty] = key.split(',').map(Number);
                const t = this.world.getTile(tx, ty);
                if (t) t.zoneOwner = captor.id;
                captor.tiles.add(key);
            }
            v.tiles.clear();

            // Transfer surviving buildings (removing dividing border walls; shifting ruins to Tribe A style)
            for (const b of v.buildings) {
                if (b.type === BuildingType.TOWN_HALL) continue;
                b.villageId = captor.id;
                b.styleRace = b.ruined ? captor.race : (b.styleRace || prevRace);
                captor.buildings.push(b);
            }
            v.buildings = [];

            // Transfer all citizens & vessels of conquered city into Tribe A (its old ruler is no ruler
            // any more); the newcomers unsettle the captor a little (annexation unrest).
            let newcomers = 0;
            for (const e of this.entities) {
                if (e.villageId === v.id) {
                    newcomers++;
                    if (e.role === 'leader') {
                        e.role = 'worker';
                        e.caste = 'noble';
                    }
                    e.villageId = captor.id;
                    e.isMilitia = false;
                    e.campaignId = null;
                    e.target = null;
                    e.routedTimer = 0;
                    if (e.memory) e.memory.morale = 65;
                }
            }
            for (const s of this.vessels) {
                if (s.villageId === v.id) s.villageId = captor.id;
            }
            this._annexUnrest(captor, newcomers, cession);

            const centerX = v.centerX;
            const centerY = v.centerY;
            const oldName = v.name;
            this._removeVillage(v);
            if (!cession) this._placeConquerorStructures(captor, centerX, centerY, [BuildingType.BARRACKS, BuildingType.WATCHTOWER, BuildingType.HOUSE]);
            captor.recalcMaxPop();
            syncBuildingTiles(this.world, this.villages);
            if (cession) {
                this.world.logEvent('crown', 'event.annexed', `${captor.name} ← ${oldName}`, centerX, centerY);
                return;
            }

            this.vfx?.spawnExplosion((centerX + 0.5) * this.world.tileSize, (centerY + 0.5) * this.world.tileSize, 1.0);
            this.vfx?.spawnPillar?.((centerX + 0.5) * this.world.tileSize, (centerY + 0.5) * this.world.tileSize, captor.color || '#ffd166', 24, 1.2);
            sfxAt(this, centerX + 0.5, centerY + 0.5, 0.35)?.playWarHorn?.();
            this.world.logEvent('war', 'event.annexed', `${captor.name} ← ${oldName}`, centerX, centerY);
            this.world.logEvent('war', 'event.conquest', `${captor.kingdomName} → ${oldName} (${prevKingdomName})`, centerX, centerY);
            return;
        }

        // ===== MODE 2: DISTANT / OVERSEAS TRIBE A PROVINCE =====
        // The province learns its new masters' ways (its own lessons kept where they know nothing).
        inheritVillageCulture(v.rlCulture, captor.rlCulture, captor.techLevel);
        v.race = captor.race;
        v.kingdomId = captor.kingdomId;
        v.kingdomName = captor.kingdomName;
        v.color = captor.color;
        v.isCapital = false;
        v.captureProgress = 0;
        v.capturingKingdomId = null;
        v.activeDefense = null;
        v.activeTactic = null;
        v.warTargetVillageId = null;

        for (const b of v.buildings) {
            b.styleRace = b.ruined ? captor.race : (b.styleRace || prevRace);
        }

        // Place a NEW Tribe A Town Hall blueprint + military outpost blueprint on the conquered plaza!
        if (cession) {
            // A ceded province keeps its hall and raises no outposts.
        } else if (v.canPlaceFootprint(this.world, BuildingType.TOWN_HALL, oldHallAnchor.x, oldHallAnchor.y)) {
            const newHall = new Building(BuildingType.TOWN_HALL, oldHallAnchor.x, oldHallAnchor.y, v.id, false);
            newHall.styleRace = captor.race;
            v.buildings.unshift(newHall);
            occupyFootprint(this.world, newHall);
        } else {
            this._placeConquerorStructures(v, v.centerX, v.centerY, [BuildingType.TOWN_HALL]);
        }
        if (!cession) this._placeConquerorStructures(v, v.centerX, v.centerY, [BuildingType.WATCHTOWER, BuildingType.BARRACKS]);

        // Demobilize militia & clear broken morale among assimilated citizens
        for (const m of members) {
            m.isMilitia = false;
            m.campaignId = null;
            m.target = null;
            m.routedTimer = 0;
            if (m.memory) m.memory.morale = 65;
        }
        // Occupation: unrest, the former kingdom remembered, the old ruler removed, a governor appointed.
        this._occupy(v, captor, prevKingdomId, cession);

        this._adoptKingdomStance(v, captor);
        this._pruneDeadKingdoms();
        v.recalcMaxPop();
        syncBuildingTiles(this.world, this.villages);
        if (cession) return;

        this.vfx?.spawnExplosion((v.centerX + 0.5) * this.world.tileSize, (v.centerY + 0.5) * this.world.tileSize, 1.0);
        this.vfx?.spawnPillar?.((v.centerX + 0.5) * this.world.tileSize, (v.centerY + 0.5) * this.world.tileSize, captor.color || '#ffd166', 24, 1.2);
        sfxAt(this, v.centerX + 0.5, v.centerY + 0.5, 0.35)?.playWarHorn?.();
        this.world.logEvent('war', 'event.conquest', `${captor.kingdomName} → ${v.name} (${prevKingdomName})`, v.centerX, v.centerY);
    }

    /**
     * v28.0 Peace Treaty & Allied Mutual Aid:
     * - Famine Relief & Reconstruction shipments (Food/Meat/Wood/Stone) to struggling partners
     * - Tech & Medical sharing among close allies
     * - Allied Reconstruction Corps: dispatches idle builders from A to finish B's blueprints & ruins!
     * - Peace Connector Road paving between nearby peaceful neighbors
     */
    _updatePeaceMutualAid() {
        if (!this.world.laws.diplomacy || this.villages.length < 2) return;
        for (let i = 0; i < this.villages.length; i++) {
            const a = this.villages[i];
            for (let j = i + 1; j < this.villages.length; j++) {
                const b = this.villages[j];
                if (a.isAtWarWith(b.id)) continue;

                const sameKingdom = a.kingdomId === b.kingdomId;
                const tier = this._kingdomTier(a.kingdomId, b.kingdomId);
                const trust = this._kingdomTrust(a.kingdomId, b.kingdomId);
                if (!sameKingdom && tier !== 'allied' && tier !== 'trade_pact' && trust < 10) continue;

                // Evaluate aid in both directions (donor -> recipient)
                for (const [donor, rec] of [[a, b], [b, a]]) {
                    let aided = false;
                    // 1. Famine Relief
                    if (rec.resources.food < Math.max(18, rec.population * 3) && donor.resources.food >= 32) {
                        const sendFood = 14;
                        donor.resources.food -= sendFood;
                        rec.resources.food += sendFood;
                        if ((donor.resources.meat ?? 0) >= 12 && (rec.resources.meat ?? 0) < 6) {
                            donor.resources.meat -= 5;
                            rec.resources.meat = (rec.resources.meat ?? 0) + 5;
                        }
                        aided = true;
                        this.vfx?.spawnText?.((rec.centerX + 0.5) * this.world.tileSize, rec.centerY * this.world.tileSize - 8, `+${sendFood}🌾 🤝`, '#74d680', 1.1);
                    }
                    // 2. Reconstruction Wood & Stone Aid
                    const recNeedsBuild = rec.buildings.some((x) => !x.constructed || x.ruined);
                    if (recNeedsBuild && (rec.resources.wood < 18 || rec.resources.stone < 12)) {
                        let sent = false;
                        if (rec.resources.wood < 18 && donor.resources.wood >= 32) {
                            donor.resources.wood -= 12;
                            rec.resources.wood += 12;
                            sent = true;
                        }
                        if (rec.resources.stone < 12 && donor.resources.stone >= 22) {
                            donor.resources.stone -= 8;
                            rec.resources.stone += 8;
                            sent = true;
                        }
                        if (sent) {
                            aided = true;
                            this.vfx?.spawnText?.((rec.centerX + 0.5) * this.world.tileSize, rec.centerY * this.world.tileSize - 10, '+🪨🪵 🤝', '#ffd166', 1.0);
                        }
                    }
                    if (aided) {
                        if (!sameKingdom) {
                            this._adjustKingdomTrust(donor.kingdomId, rec.kingdomId, 6);
                            this._adjustKingdomTrust(rec.kingdomId, donor.kingdomId, 6);
                        }
                        sfxAt(this, rec.centerX + 0.5, rec.centerY + 0.5)?.playTradeBell?.();
                        this.world.logEvent('village', 'event.aidShipment', `${donor.name} → ${rec.name}`, rec.centerX, rec.centerY);
                    }

                    // 3. Tech & Medical Aid between allies
                    if (tier === 'allied' && donor.techLevel > rec.techLevel) {
                        rec.addTech(4, this.world);
                    }
                    if ((donor.countActive(BuildingType.HOSPITAL) + donor.countActive(BuildingType.APOTHECARY)) > 0) {
                        let cured = 0;
                        for (const e of this.entities) {
                            if (cured >= 2) break;
                            if (e.isAlive() && e.villageId === rec.id && e.infected) {
                                e.infected = false;
                                cured++;
                            }
                        }
                    }

                    // 4. Allied Reconstruction Corps: dispatch idle/worker builders to help finish partner's buildings!
                    const dCities = dist(donor.centerX, donor.centerY, rec.centerX, rec.centerY);
                    const crossesSea = routeCrossesDeepWater(this.world, donor.centerX, donor.centerY, rec.centerX, rec.centerY);
                    if (dCities <= 44 && (!crossesSea || donor.hasBoats)) {
                        let targetBld = rec.buildings.find((x) => !x.constructed && !x.ruined);
                        if (!targetBld) {
                            const ruin = rec.buildings.find((x) => x.ruined);
                            if (ruin) {
                                ruin.resetForRebuild();
                                targetBld = ruin;
                            }
                        }
                        if (targetBld) {
                            const door = buildingDoorPoint(targetBld);
                            const helpers = this.entities.filter((e) =>
                                e.isAlive() && e.villageId === donor.id && e.role === 'worker' &&
                                !e.isChild?.() && e.onVesselId == null &&
                                e.state !== EntityState.DEFEND && e.state !== EntityState.REST &&
                                e.target?.kind !== 'ally_build'
                            );
                            // Prefer builders; spare up to 2 workers when donor has >= 3 workers
                            if (helpers.length >= 3) {
                                helpers.sort((x, y) => (x.profession === 'builder' ? 0 : 1) - (y.profession === 'builder' ? 0 : 1));
                                for (const helper of helpers.slice(0, 2)) {
                                    helper.state = EntityState.BUILD;
                                    helper.target = { kind: 'ally_build', villageId: rec.id, buildingId: targetBld.id, x: door.x, y: door.y };
                                    helper.memory.intent = 'ally_build';
                                    helper.memory.intentReason = `Building for ${rec.name}`;
                                    helper.stateTimer = 14;
                                }
                            }
                        }
                    }
                }

                // 5. Peace Road Connector: pave connecting road tiles between nearby peaceful cities
                const pairDist = dist(a.centerX, a.centerY, b.centerX, b.centerY);
                if (pairDist <= 26 && !routeCrossesDeepWater(this.world, a.centerX, a.centerY, b.centerX, b.centerY)) {
                    const steps = Math.max(4, Math.ceil(pairDist));
                    let pavedNow = 0;
                    for (let s = 1; s < steps && pavedNow < 4; s++) {
                        const tx = Math.floor(a.centerX + ((b.centerX - a.centerX) * s) / steps);
                        const ty = Math.floor(a.centerY + ((b.centerY - a.centerY) * s) / steps);
                        const t = this.world.getTile(tx, ty);
                        if (t && t.isLand() && t.type !== TileType.LAVA && t.buildingId == null && !t.paved) {
                            t.paved = 1;
                            this.world.markDirty(t);
                            pavedNow++;
                        }
                    }
                }
            }
        }
    }

    /**
     * v26.0 Tactical Campaign Orchestrator & Active Defense Director:
     * - Creates/advances coordinated ArmyGroup waves using 20 race-unique offensive tactics
     * - Launches amphibious Warships for overseas invasions
     * - Evaluates 6 active defensive doctrines (fortress_stand, counter_sally, guerrilla_harass,
     *   militia_levy, dispersed_evacuation, allied_reinforcement)
     */
    _updateWarfareCampaigns(dt) {
        // Group alive citizens by village
        const byVillage = new Map();
        for (const e of this.entities) {
            if (!e.isAlive() || e.villageId === null || !e.raceDef.isCivilized) continue;
            if (!byVillage.has(e.villageId)) byVillage.set(e.villageId, []);
            byVillage.get(e.villageId).push(e);
        }

        // Clear stale relief requests before re-evaluating
        for (const v of this.villages) v.reliefTargetVillageId = null;

        // 1. Evaluate Active Defense Doctrines for every village
        for (const v of this.villages) {
            const members = byVillage.get(v.id) || [];
            const invaders = [];
            this._forEntitiesInRadius(v.centerX + 0.5, v.centerY + 0.5, 14, (e) => {
                if (!e.isAlive() || e.villageId === null) return;
                if (v.isAtWarWith(e.villageId)) invaders.push(e);
            });
            const defenders = members.filter((m) => m.role === 'soldier' || m.role === 'leader' || m.isMilitia);
            // Monsters in town (no war needed): weigh the beasts against the garrison.
            const monsters = invaders.length > 0 ? [] : this._monstersThreatening(v, 14);
            v.monsterThreatIds = monsters.length > 0 ? new Set(monsters.map((m) => m.id)) : null;
            v.monsterEngageIds = null;

            if (invaders.length === 0 && monsters.length > 0) {
                const counted = new Set();
                let monsterPow = 0;
                for (const m of monsters) {
                    if (counted.has(m.id)) continue;
                    counted.add(m.id);
                    monsterPow += m._combatPower() * (raceBehavior(m.race).lairRadius > 0 || raceBehavior(m.race).fearless ? BOSS_THREAT_MULT : 1);
                }
                let defenderPow = 0;
                for (const d of defenders) if (!d.isMilitia) defenderPow += d._combatPower();
                const levy = members
                    .filter((m) => m.role === 'worker' && !m.isChild() && !m.isElder() && !m.infected && m.onVesselId == null)
                    .sort((a, b) => b._combatPower() - a._combatPower() || a.id - b.id);
                const maxDraft = Math.floor(levy.length * MONSTER_MAX_DRAFT);
                let levyPow = 0;
                for (let i = 0; i < maxDraft; i++) levyPow += levy[i]._combatPower();
                const plan = chooseMonsterDoctrine(v, monsterPow, defenderPow, levyPow);
                const prevDoc = v.activeDefense;
                v.activeDefense = plan.doctrine.id;
                v.activeDecree = 'crisis_defense';
                if (plan.engage) v.monsterEngageIds = v.monsterThreatIds;
                if (prevDoc !== plan.doctrine.id) {
                    this.world.logEvent('war', 'event.monsterDefense', `${v.name}: ${plan.doctrine.id}`, v.centerX, v.centerY);
                }
                // Militia sized to the threat: strongest adult workers first until the garrison plus
                // militia reaches MONSTER_ENGAGE_ODDS x the beasts (capped at MONSTER_MAX_DRAFT of them).
                let militiaPow = 0;
                for (const m of levy) if (m.isMilitia) militiaPow += m._combatPower();
                for (let i = 0; i < maxDraft && militiaPow < plan.militiaPow; i++) {
                    const w = levy[i];
                    if (w.isMilitia) continue;
                    w.isMilitia = true;
                    w.syncMilitaryStats(v);
                    militiaPow += w._combatPower();
                }
                continue;
            }

            if (invaders.length > 0) {
                this._tryExodus(v, invaders.length);
                const doc = chooseDefensiveDoctrine(v, invaders, defenders, this);
                const prevDoc = v.activeDefense;
                v.activeDefense = doc.id;
                v.activeDecree = 'crisis_defense';
                if (prevDoc !== doc.id) {
                    this.world.logEvent('war', 'event.defenseDoctrine', `${v.name}: ${doc.id}`, v.centerX, v.centerY);
                }

                // Militia Levy: draft 42% of adult workers into temporary militia when city is in peril!
                if (doc.id === 'militia_levy') {
                    const adultWorkers = members.filter((m) => m.role === 'worker' && !m.isChild?.() && !m.isElder?.());
                    const targetMilitia = Math.ceil(adultWorkers.length * (doc.draftRatio || 0.42));
                    let curMilitia = adultWorkers.filter((m) => m.isMilitia).length;
                    for (const w of adultWorkers) {
                        if (curMilitia >= targetMilitia) break;
                        if (!w.isMilitia) {
                            w.isMilitia = true;
                            w.syncMilitaryStats(v);
                            curMilitia++;
                        }
                    }
                }

                // Allied Reinforcement: alert nearest sister/allied city to send a Relief Force!
                if (doc.id === 'allied_reinforcement') {
                    const helper = this.villages
                        .filter((o) => o.id !== v.id && o.population >= 8 && (o.kingdomId === v.kingdomId || this._isCoalitionPartner(v, o)))
                        .sort((a, b) => dist(a.centerX, a.centerY, v.centerX, v.centerY) - dist(b.centerX, b.centerY, v.centerX, v.centerY))[0];
                    if (helper) {
                        helper.reliefTargetVillageId = v.id;
                    }
                }
            } else {
                v.activeDefense = null;
                // Demobilize militia cleanly once invaders are repelled
                for (const m of members) {
                    if (m.isMilitia) {
                        m.isMilitia = false;
                        m.syncMilitaryStats(v);
                    }
                }
            }
        }

        // 2. Maintain & advance Offensive Campaigns (ArmyGroups)
        for (const [cid, camp] of Array.from(this.campaigns.entries())) {
            const attacker = this.villageMap.get(camp.villageId);
            const target = this.villageMap.get(camp.targetVillageId);
            if (!attacker || !target || !attacker.isAtWarWith(target.id) || attacker.kingdomId === target.kingdomId) {
                this._disbandCampaign(cid, attacker && target && attacker.kingdomId === target.kingdomId ? 'win' : null);
                continue;
            }

            // Prune dead/reassigned members
            camp.memberIds = camp.memberIds.filter((mid) => {
                const e = this.entityMap.get(mid);
                return e && e.isAlive() && e.villageId === attacker.id && e.campaignId === cid;
            });
            for (let idx = 0; idx < camp.memberIds.length; idx++) {
                const e = this.entityMap.get(camp.memberIds[idx]);
                if (e) e.formationSlot = idx;
            }

            camp.timer += dt;

            // Per-phase watchdog: no phase may run forever (a long assault is allowed while the city is being captured).
            if (camp.phaseName !== camp.phase) {
                camp.phaseName = camp.phase;
                camp.phaseTime = 0;
            }
            camp.phaseTime = (camp.phaseTime || 0) + dt;
            const capturing = camp.phase === 'assaulting' && (target.captureProgress || 0) >= 5;
            if ((camp.phaseTime > 60 && !capturing) || camp.phaseTime > 120) {
                // A raid party that is already heading home still brings what it carries.
                this._disbandCampaign(cid, camp.isRaid && camp.phase === 'returning' ? 'raid_home' : 'loss');
                continue;
            }

            // Naval wave whose warship is gone (sunk, discarded or never launched) continues overland.
            if (camp.phase === 'naval' && !this.vessels.some((vs) => vs.id === camp.vesselId)) {
                camp.phase = 'marching';
                camp.vesselId = null;
                camp.timer = 0;
            }

            // If campaign wiped out (< 2 soldiers left after launch), disband & adapt tactic for next wave!
            if (camp.phase !== 'staging' && camp.memberIds.length < 2) {
                this._disbandCampaign(cid, 'loss');
                continue;
            }
            if (camp.isRaid) {
                this._advanceRaid(cid, camp, attacker, target, dt);
                continue;
            }

            // Staging -> Reinforce with newly mobilized soldiers, then Launch!
            if (camp.phase === 'staging') {
                const homeMembers = byVillage.get(attacker.id) || [];
                for (const hm of homeMembers) {
                    if (camp.memberIds.length >= 22) break;
                    if (hm.role === 'soldier' && hm.campaignId == null && hm.onVesselId == null && hm.routedTimer <= 0) {
                        hm.campaignId = camp.id;
                        hm.formationSlot = camp.memberIds.length;
                        camp.memberIds.push(hm.id);
                    }
                }
                let staged = 0;
                for (const mid of camp.memberIds) {
                    const e = this.entityMap.get(mid);
                    if (e && dist(e.x, e.y, camp.stageX, camp.stageY) <= 8.5) staged++;
                }
                if (camp.timer >= 6.5 || (camp.memberIds.length >= 6 && staged >= Math.ceil(camp.memberIds.length * 0.55))) {
                    camp.timer = 0;
                    if (camp.isNaval) {
                        const dock = attacker.buildings.find((b) =>
                            b.constructed && !b.ruined && (b.type === BuildingType.MYTHIC_SHIPYARD || b.type === BuildingType.SHIPYARD || b.type === BuildingType.HARBOR || b.type === BuildingType.FISHING_HUT)
                        );
                        const startWater = dock ? this._findWaterTileNear(dock.x, dock.y, getFootprint(dock).w, getFootprint(dock).h) : null;
                        const landing = this._findCoastalLandingNear(target);
                        if (startWater && landing && this.vessels.length < 24) {
                            const warship = new Vessel(attacker.race, 'warship', attacker.id, startWater.x, startWater.y);
                            warship.tx = landing.waterX;
                            warship.ty = landing.waterY;
                            warship.beachhead = { x: landing.landX, y: landing.landY };
                            warship.campaignId = camp.id;
                            warship.targetVillageId = target.id;
                            warship.state = 'boarding';
                            this.vessels.push(warship);
                            camp.vesselId = warship.id;
                            camp.phase = 'naval';
                        } else {
                            camp.phase = 'marching';
                        }
                    } else {
                        camp.phase = 'marching';
                    }
                }
            } else if (camp.phase === 'marching') {
                // Transition to 'assaulting' once vanguard nears enemy city
                let nearCount = 0;
                let sumX = 0;
                let sumY = 0;
                for (const mid of camp.memberIds) {
                    const e = this.entityMap.get(mid);
                    if (!e) continue;
                    sumX += e.x;
                    sumY += e.y;
                    if (dist(e.x, e.y, target.centerX + 0.5, target.centerY + 0.5) <= 13) nearCount++;
                }
                if (camp.memberIds.length > 0) {
                    camp.anchorX = sumX / camp.memberIds.length;
                    camp.anchorY = sumY / camp.memberIds.length;
                }
                if (nearCount >= Math.max(1, Math.floor(camp.memberIds.length * 0.35))) {
                    camp.phase = 'assaulting';
                    camp.timer = 0;
                }
            } else if (camp.phase === 'assaulting') {
                // Orc War Chant visual pulse around active Orc attackers!
                if (camp.tacticId === 'orc_war_chant' && camp.memberIds.length > 0) {
                    const lead = this.entityMap.get(camp.memberIds[0]);
                    if (lead) {
                        this.vfx?.spawnRing?.(lead.x * this.world.tileSize, lead.y * this.world.tileSize, 42, '#e63946', 0.55);
                    }
                }
                // Timeout stalemated wave after 45s ONLY if city is not actively being captured!
                if (camp.timer >= 45 && (target.captureProgress || 0) < 5) {
                    this._disbandCampaign(cid, 'loss');
                }
            }
        }

        // 3. Launch new Campaigns for warring villages that have enough soldiers ready!
        for (const v of this.villages) {
            if (!v.isAtWar()) {
                v.activeTactic = null;
                continue;
            }
            let hasCampaign = false;
            let hasRaid = false;
            for (const c of this.campaigns.values()) {
                if (c.villageId !== v.id) continue;
                if (c.isRaid) hasRaid = true;
                else hasCampaign = true;
            }
            if (hasCampaign) {
                if (!hasRaid) this._tryLaunchRaid(v, byVillage.get(v.id) || [], 0);
                continue;
            }

            // Pick target enemy city (prefer designated warTargetVillageId, else by era: the nearest
            // enemy town early, the best spoils for the expected defence from T3, see diplomacy.js)
            let target = v.warTargetVillageId !== null ? this.villageMap.get(v.warTargetVillageId) : null;
            if (!target || !v.isAtWarWith(target.id) || target.kingdomId === v.kingdomId) target = this._pickCampaignTarget(v);
            if (!target) continue;
            v.warTargetVillageId = target.id;

            const members = byVillage.get(v.id) || [];
            const available = members.filter((m) =>
                (m.role === 'soldier' || (m.role === 'leader' && v.race === RaceId.HUMAN)) &&
                m.campaignId == null && m.onVesselId == null && m.routedTimer <= 0
            );
            // Wait until a real decisive army wave is mobilized (never trickle-feed 2-3 soldiers into towers!)
            // Raiding cultures (orcs) send a small raid party for loot in the meantime.
            const minWave = Math.min(12, Math.max(5, Math.floor(target.population * 0.28)));
            if (available.length < minWave) {
                if (!hasRaid) this._tryLaunchRaid(v, members, 0);
                continue;
            }

            const tactic = chooseOffensiveTactic(v, target, this, v.lastTacticId);
            const crossesSea = routeCrossesDeepWater(this.world, v.centerX, v.centerY, target.centerX, target.centerY);
            const hasDock = v.buildings.some((b) =>
                b.constructed && !b.ruined && (b.type === BuildingType.HARBOR || b.type === BuildingType.SHIPYARD || b.type === BuildingType.MYTHIC_SHIPYARD || b.type === BuildingType.FISHING_HUT)
            );
            const isNaval = (crossesSea || Boolean(tactic.preferNaval)) && hasDock;

            const camp = new ArmyGroup(v, target, tactic, isNaval);
            const waveSize = Math.max(minWave, Math.ceil(available.length * 0.80));
            const chosen = available.slice(0, waveSize);
            for (let idx = 0; idx < chosen.length; idx++) {
                chosen[idx].campaignId = camp.id;
                chosen[idx].formationSlot = idx;
                camp.memberIds.push(chosen[idx].id);
            }
            if (chosen.length > 0) camp.commanderId = chosen[0].id;
            this._payWave(v, chosen);
            this.campaigns.set(camp.id, camp);
            v.activeTactic = tactic.id;
            this.world.logEvent('war', 'event.tacticLaunch', `${v.kingdomName} → ${target.name} (${tactic.id})`, v.centerX, v.centerY);
        }
    }

    /**
     * Sends a raid party (RAID_MIN_PARTY..RAID_MAX_PARTY free soldiers, keeping `keep` at home) from a
     * raiding culture at war against the weakest enemy outpost in reach; one raid at a time per
     * village, RAID_COOLDOWN_TICKS between them.
     */
    _tryLaunchRaid(v, members, keep = 0) {
        if (!raceCulture(v.race)?.raids || (v.raidCooldownUntil ?? 0) > this.aiTick) return null;
        const free = members.filter((m) => m.role === 'soldier' && m.campaignId == null && m.onVesselId == null &&
            m.routedTimer <= 0 && !m.isChild() && m.hp >= m.maxHp * 0.6);
        if (free.length - keep < RAID_MIN_PARTY) return null;
        const target = this._pickRaidTarget(v);
        if (!target) return null;
        const camp = new ArmyGroup(v, target, RAID_TACTIC, false);
        camp.isRaid = true;
        camp.loot = { food: 0, gold: 0, wood: 0, stone: 0 };
        const party = free.slice(0, Math.min(RAID_MAX_PARTY, free.length - keep));
        for (let idx = 0; idx < party.length; idx++) {
            party[idx].campaignId = camp.id;
            party[idx].formationSlot = idx;
            camp.memberIds.push(party[idx].id);
        }
        camp.commanderId = party[0].id;
        camp.lootCap = party.length * RAID_LOOT_PER_RAIDER;
        this.campaigns.set(camp.id, camp);
        v.raidCooldownUntil = this.aiTick + RAID_COOLDOWN_TICKS;
        this.world.logEvent('war', 'event.raidLaunch', `${v.name} → ${target.name}`, v.centerX, v.centerY);
        return camp;
    }

    /** Plague contact spread within `radius`; healers tending the sick (herbal masks) resist 75% of exposures. */
    trySpreadInfection(source, radius = 1.8) {
        this._forEntitiesInRadius(source.x, source.y, radius, (other) => {
            if (other.id === source.id || !other.isAlive()) return;
            if (other.infected || other.race === RaceId.ZOMBIE || other.race === RaceId.DEMON) return;
            if (dist(source.x, source.y, other.x, other.y) <= radius) {
                if (other.memory?.session?.kind === 'heal' && simRandom() < 0.75) return;
                other.infected = true;
            }
        });
    }

    /** Damages entities in a circular tile radius and optionally applies radial knockback. */
    damageEntitiesInRadius(cx, cy, radius, amount, knockback = 0, ignoreFireImmune = false) {
        for (let i = 0; i < this.entities.length; i++) {
            const e = this.entities[i];
            if (!e.isAlive()) continue;
            if (ignoreFireImmune && e.raceDef.fireImmune) continue;
            const dx = e.x - cx;
            const dy = e.y - cy;
            const d = Math.hypot(dx, dy);
            if (d <= radius) {
                const falloff = 1 - (d / (radius + 0.5)) * 0.55;
                e.takeDamage(amount * falloff);
                if (knockback > 0 && d > 0.01) {
                    const nx = e.x + (dx / d) * knockback * falloff;
                    const ny = e.y + (dy / d) * knockback * falloff;
                    const destTile = this.world.getTile(Math.floor(nx), Math.floor(ny));
                    if (destTile && isTileWalkable(this.world, Math.floor(nx), Math.floor(ny), e.isFireImmune(), e.canSail(this)) && (destTile.isLand() || e.canSail(this))) {
                        e.x = Math.max(0.2, Math.min(this.world.width - 0.2, nx));
                        e.y = Math.max(0.2, Math.min(this.world.height - 0.2, ny));
                    }
                }
            }
        }
    }

    /** Damages or destroys buildings within a circular tile radius. */
    damageBuildingsInRadius(cx, cy, radius, amount) {
        for (let i = 0; i < this.villages.length; i++) {
            const v = this.villages[i];
            let changed = false;
            for (let j = v.buildings.length - 1; j >= 0; j--) {
                const b = v.buildings[j];
                // Footprint-aware: any part of the building inside the blast counts
                const f = getFootprint(b);
                const nx = Math.max(b.x + 0.5, Math.min(b.x + f.w - 0.5, cx));
                const ny = Math.max(b.y + 0.5, Math.min(b.y + f.h - 0.5, cy));
                if (dist(nx, ny, cx, cy) <= radius) {
                    const wasRuined = b.ruined;
                    if (b.takeDamage(amount)) {
                        if (b.type !== BuildingType.BRIDGE && !wasRuined) {
                            b.ruined = true;
                            b.constructed = false;
                            b.hp = 1;
                            this.world.logEvent('🏚', 'event.ruin', `${v.name}`, b.x, b.y);
                        } else {
                            releaseFootprint(this.world, b);
                            v.buildings.splice(j, 1);
                        }
                        changed = true;
                    }
                }
            }
            if (changed) v.recalcMaxPop();
        }
    }

    /** Removes all entities within radius (used by Eraser). */
    clearEntitiesInRadius(cx, cy, radius) {
        for (let i = this.entities.length - 1; i >= 0; i--) {
            const e = this.entities[i];
            if (dist(e.x, e.y, cx, cy) <= radius) {
                this._removeEntity(e, i);
            }
        }
    }

    /** Removes all buildings within radius (used by Eraser). */
    clearBuildingsInRadius(cx, cy, radius) {
        this.damageBuildingsInRadius(cx, cy, radius, 9999);
    }

    _isHostilePair(a, b) {
        if (!a || !b || a.id === b.id || a.race === b.race) {
            // Same race can still fight if belonging to rival villages in a civil war!
            if (a && b && a.villageId !== null && b.villageId !== null && a.villageId !== b.villageId) {
                const va = this.getVillage(a.villageId);
                return va ? va.isAtWarWith(b.villageId) : false;
            }
            return false;
        }

        // Era beast pressure: a prowling pack hunts its village's citizens (any race), who fight back.
        if (a.prowlVillageId != null && a.prowlVillageId === b.villageId && b.raceDef?.isCivilized) return true;
        if (b.prowlVillageId != null && b.prowlVillageId === a.villageId && a.raceDef?.isCivilized) return true;

        const isUndead = (r) => r === RaceId.ZOMBIE || r === RaceId.SKELETON;
        const aDef = RACES[a.race];
        const bDef = RACES[b.race];

        // Stone Golems guard civilizations against hostile monsters & undead (never Orcs!).
        // Bears defend against hostile predators. Both rules are one-directional: whether a hostile
        // creature attacks a golem / bear is decided by its own prey list below (prey-null monsters
        // do; wolves, foxes and scorpions, whose prey lists exclude them, do not).
        if (a.race === RaceId.GOLEM || a.race === RaceId.BEAR) return Boolean(bDef?.isHostile && !bDef.isCivilized);

        // Undead ally with other undead
        if (isUndead(a.race) && isUndead(b.race)) return false;

        // Data-driven hostility from race.js (covers Hydra, Frost Wyrm, Phoenix, Kraken, Griffin, Yeti, Direwolf, Scorpion, Fox, Dragon, Demon, Crabzilla, etc.)
        const hostiles = (hunterDef, preyRace) => {
            if (!hunterDef || !hunterDef.isHostile) return false;
            if (Array.isArray(hunterDef.prey)) return hunterDef.prey.includes(preyRace);
            return true; // prey === null attacks all other species
        };

        if (hostiles(aDef, b.race)) {
            if (MEAT_FAUNA_SET.has(b.race)) {
                if (b.corralId !== null) return false; // Livestock inside a village Corral are guarded from wild predators!
                if (this.entities.length > 0 && !aDef?.isCivilized && Array.isArray(aDef?.prey) && this._getSpeciesCount(b.race) <= 3) {
                    return false; // Predator restraint: spare the last 3 wild animals of any meat species!
                }
            }
            return true;
        }
        // Civilized units fight back against hostile creatures that prey on their kind (prey-null
        // monsters and predators listing their race); a fox hunting chickens is no threat to them.
        if (aDef?.isCivilized && !bDef?.isCivilized && hostiles(bDef, a.race)) return true;

        // Citizens fight enemies from kingdoms at war
        if (a.villageId !== null && b.villageId !== null && a.villageId !== b.villageId) {
            const va = this.getVillage(a.villageId);
            return va ? va.isAtWarWith(b.villageId) : false;
        }
        return false;
    }
}

Object.assign(AISystem.prototype, DiplomacyMethods);
Object.assign(AISystem.prototype, StatecraftMethods);
Object.assign(AISystem.prototype, TreatyMethods);
Object.assign(AISystem.prototype, MindAIMethods);
Object.assign(AISystem.prototype, SocialAIMethods);
Object.assign(AISystem.prototype, CouncilMethods);
