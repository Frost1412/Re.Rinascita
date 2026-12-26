/**
 * Entity agent class and Finite State Machine (FSM) for citizens, animals, and monsters.
 *
 * Citizen FSM states:
 * - IDLE: Wander near village center
 * - GATHER: Locate wood/stone/food, harvest, return to village storage
 * - BUILD: Move to village blueprint and construct buildings
 * - REST: Eat food / recover HP when hungry or injured
 * - DEFEND: Fight enemies or invade rival village at war
 */

import { TileType } from './config.js';
import { RACES, RaceId, TRAIT_DEFS, RANDOM_TRAIT_POOL, PERSONALITY_DEFS, pickPersonalityForRace, HABITAT, raceBodyRadius, DEFAULT_BODY_RADIUS, raceBehavior, raceCulture } from './race.js';
import { BuildingType, restoreLegacyFootprint, buildingAtTile, buildingApproachPoint, buildingCenter, buildingDoorPoint, buildingRingPoint, distToBuilding } from './building.js';
import { dist, findPath, straightenPath, isTileWalkable, isTerrainWalkable, SWIM_ONLY } from './pathfinding.js';
import { COMBAT_CLASS_DEFS, CombatClass, computeMilitaryPowerBonuses, DEFENSIVE_DOCTRINES } from './warfare.js';
import { simRandom, nextSimId } from './simContext.js';
import {
    MacroAction, profileFor, encodeState, bucketHp, bucketHunger, selectAction, bestAllowedScore, tdUpdate, rewardTotal,
    createEntityBrain, INTENT_JOB_KINDS, defianceChance, RL_FREE_WILL_ERA, buildFeatureVec12, LOYALTY_DEFAULT, MEAL_HUNGER,
} from './rlBrain.js';
import { MindMethods, createMind, GOAL_DONE_REWARD, GOAL_STEP_REWARD, PROFESSION_JOB_KINDS } from './mind.js';
import { SocialMethods } from './social.js';
import { mlpWeightsFor, predictMlpPrior } from './rlMlp.js';
import { scoutIntel, INTEL_REFRESH_TICKS } from './diplomacy.js';
import { PROWL_CHASE_BONUS, PROWL_COURAGE_MULT, PROWL_ARMED_CONTACT, isArmedCitizen } from './beastPressure.js';

/** Combat sound of a ranged class by its projectile; melee classes clash steel. */
const COMBAT_SFX = Object.freeze({ arrow: 'playBow', cannon: 'playCannonFire', plasma: 'playPlasmaZap' });

/** The AI's audio placed at tile (x, y) for the next play call (headless or mock audio: as is). */
function sfxAt(ai, x, y) {
    const a = ai?.audio;
    return a?.at ? a.at(x * ai.world.tileSize, y * ai.world.tileSize) : a;
}

/** Hunger at which a citizen wakes up / skips sleep to eat (starvation damage starts at 95). */
export const CRITICAL_HUNGER = 85;
/** revo_v29: chance a T1 civilian underrates a monster (once per monster). */
export const MISJUDGE_CHANCE_T1 = 0.35;
/** revo_v29 decision window: 3 s + up to 2 s of jitter. */
const RL_WINDOW_MIN = 3;
const RL_WINDOW_JITTER = 2;
/** A drop of this much hp ratio since the last update reopens a work window at once. */
const RL_INTERRUPT_HP_DROP = 0.18;
/** Civic reward counted per window (a busy repair crew would otherwise farm it). */
const RL_CIVIC_WINDOW_CAP = 3;
/** Scratch for the MLP prior: filled and consumed within one citizen's decision. */
const _rlFeat = new Float32Array(12);
const _rlLogits = new Float32Array(9);
const RL_WORK_ACTIONS = new Set([MacroAction.FORAGE_SAFE, MacroAction.HUNT_HIGH_REWARD, MacroAction.BUILD_INFRA, MacroAction.SELF_PURSUIT]);
/** Fatigue per second of work, and shed per second of leisure: a full day's work wears a citizen out by night. */
const FATIGUE_WORK = 1;
const FATIGUE_IDLE = 0.35;
/** Fatigue from which a citizen goes to bed when night falls. */
const BED_FATIGUE = 14;
/** Fatigue at which a citizen drops off whatever the hour. */
const EXHAUSTED = 86;
/** Once rested, sleepers get up with the light, or after this many seconds in bed. */
const SLEEP_MAX_SECONDS = 26;
/** A walk still under way when its timer runs out is finished if the end is this close (seconds). */
const TRIP_GRACE = 7;
/** Ticks a scout stays and works in town between two rounds (45 s). */
const SCOUT_REST_TICKS = 900;
/** Hunger at which citizens go and eat, the lowest it gets for one far from home, and what a tile of the walk back costs. */
const HOMEWARD_HUNGER = 70;
const HOMEWARD_HUNGER_AFAR = 35;
const HUNGER_PER_TILE = 0.85;
/** Strolls look for a spot this near first (tiles). */
const STROLL_REACH = 9;
/** Buildings without an inside: people rest beside them. */
const OPEN_AIR = new Set([
    BuildingType.CAMPFIRE, BuildingType.WALL, BuildingType.PRISM_WALL, BuildingType.BRIDGE, BuildingType.MONUMENT, BuildingType.GOLDEN_MONUMENT,
    BuildingType.TOTEM, BuildingType.CORRAL, BuildingType.FARM, BuildingType.WELL, BuildingType.HERB_GARDEN, BuildingType.STORAGE_PIT,
    BuildingType.BEACON, BuildingType.PORTAL, BuildingType.AMPHITHEATER, BuildingType.ARTISAN_PLAZA, BuildingType.BOTANICAL_GARDEN,
]);
/** Seconds of trying to move without progress before a citizen's route is re-planned. */
const NO_PROGRESS_REPLAN = 3;
/** Seconds without progress after which a resting citizen eats / sleeps where it stands. */
const REST_STALL_SECONDS = 6;
/**
 * Wild creatures age in calendar years: one year per TICKS_PER_YEAR (120) ticks of 0.05 s, i.e.
 * 1/6 year per simulated second. (Citizens keep their historical 0.25 years per second.)
 */
const CREATURE_AGE_PER_SECOND = 1 / 6;
/** Separation gap added on top of both body radii (0.52 + 2 x 0.2 = the historical 0.92 tiles). */
const SEPARATION_GAP = 0.52;
/** Amphibious creatures wander within this many tiles of the shore line. */
export const SHORE_LEASH = 3;
/** Seconds a creature may chase a target without closing in or landing a hit before giving up. */
export const CREATURE_GIVE_UP_SECONDS = 3;
/** Seconds a creature may chase one target without landing a hit before giving up anyway. */
export const CREATURE_CHASE_MAX_SECONDS = 20;
/** Seconds a given-up target stays blacklisted. */
export const CREATURE_BLACKLIST_SECONDS = 10;
/** A creature only takes on a faster non-prey creature that is not fighting anyone this close (tiles beyond its reach). */
export const CHASE_FASTER_CONTACT = 2;
/** Seconds a creature remembers who hit it (retaliation, threat assessment). */
export const CREATURE_GRUDGE_SECONDS = 8;
/** Seconds a creature avoids wandering back toward the spot it last fled from (within CREATURE_FEAR_RADIUS). */
export const CREATURE_FEAR_SECONDS = 10;
const CREATURE_FEAR_RADIUS = 6;
/** Speed multiplier of a creature that ran out of flight stamina. */
export const WINDED_SPEED_MULT = 0.65;
/** Undead damage multiplier at night / in daylight without forest shade (speed: 1.15 / 0.8). */
export const UNDEAD_NIGHT_DMG_MULT = 1.3;
export const UNDEAD_DAY_DMG_MULT = 0.65;
/** Seconds a citizen keeps hunting one animal before giving it up (and blacklisting it). */
export const HUNT_GIVE_UP_SECONDS = 40;
/** Fraction of a skittish animal's alert range at which it notices a stalking hunter. */
export const HUNTER_NOTICE_FRACTION = 0.6;
/** Research per second a student adds at a knowledge site (x skill / personality / site multipliers). */
export const STUDY_RATE = 0.45;
/** Seconds of a smithing session and of work per iron bar turned into a worked good (gold). */
export const SMITH_SESSION_SECONDS = 8;
export const SMITH_SECONDS_PER_BAR = 2.5;
/** HP per second a healer restores to a patient (x healMult). */
export const HEAL_RATE = 10;
/** Seconds of tending (/ healMult) per attempt to cure an infection. */
export const CURE_SECONDS = 2;
/** Chance per tending round that an infection is cured without herbs (with a herb it always is). */
export const CURE_CHANCE_NO_HERB = 0.4;
/** Hunger at which a soldier not in immediate combat breaks off to go and eat. */
export const SOLDIER_EAT_HUNGER = 88;
/**
 * Boss monsters (lair / fearless) count this many times their HP x damage when citizens weigh them up.
 * 1.0: crisis probes showed a mustered village reliably kills a dragon, while 2.5 made towns evacuate
 * and let it burn them down (more fire deaths); kept as a tuning knob.
 */
export const BOSS_THREAT_MULT = 1.0;
/** A soldier off the assault falls back to heal below this hp ratio. */
export const SOLDIER_RETREAT_HP = 0.28;
/** A retreating / fleeing unit turns back only once this much hp ratio above the threshold that sent it. */
export const RETREAT_RECOVER_MARGIN = 0.3;
/** A unit already fighting a monster keeps at it while the odds stay above this share of the engage odds. */
export const FIGHT_ODDS_HYSTERESIS = 0.7;
/**
 * Seconds a combatant whose beast broke off (killed, out of sight, given up, or not to be fought)
 * stays on guard falling back toward the village core before standing down: the next beast of a
 * hit-and-run pack is taken up from there (defend <-> idle flip-flop at T1).
 */
export const BEAST_REGROUP_SECONDS = 3;
/**
 * A child safe inside a shelter stays while the beast lingers (adults leave after 30 s), but no longer
 * than this: a beast that cannot get at it (across water, say) would otherwise keep it in for good.
 */
export const CHILD_SHELTER_MAX_SECONDS = 90;
/** A unit on its way to a study / smithing session that makes no headway this long gives that site up. */
export const SESSION_STALL_SECONDS = 6;
/** Non-combatants only take on a monster when the help at hand is this many times its power. */
export const CIVILIAN_FIGHT_ODDS = 1.25;
/** Soldiers / militia engage a monster without the village's backing when local power reaches this share of it. */
export const SOLDIER_FIGHT_ODDS = 0.6;
/** Seconds a citizen counts as inside a shelter after last standing at one (creatures cannot reach them). */
const SHELTER_SECONDS = 1.6;
/** Farther than this from any shelter, a citizen fleeing a monster runs away in the open instead. */
const SHELTER_MAX_TILES = 24;
/** Before leaving a shelter, a unit checks this far around it for another monster to keep hiding from. */
const SHELTER_RECHECK_TILES = 7;
/** A hungry citizen eats at home rather than at the nearest tavern when home is this many tiles closer. */
const MEAL_HOME_MARGIN = 6;
/** A shelter counts as won when this unit gets there at least this many seconds before the monster. */
const SHELTER_LEAD_SECONDS = 0.5;
/** Healthy citizens keep at least this gap (tiles) from infected ones (plague spreads within 1.8). */
export const PLAGUE_DISTANCE = 2.4;
/** Knowledge-site research multipliers. */
const STUDY_SITE_MULT = Object.freeze({ campfire: 1.0, library: 1.3, academy: 1.6, university: 1.8, observatory: 1.5 });

export const EntityState = Object.freeze({
    IDLE: 'idle',
    GATHER: 'gather',
    BUILD: 'build',
    REST: 'rest',
    DEFEND: 'defend',
});


const NAME_A = ['Al', 'Bel', 'Cor', 'Dor', 'El', 'Fin', 'Gar', 'Hal', 'Kor', 'Lun', 'Mor', 'Nor', 'Tor', 'Val', 'Zan'];
const NAME_B = ['an', 'en', 'or', 'is', 'ar', 'ek', 'in', 'us', 'ia', 'on', 'ra', 'th', 'ok', 'ul'];

function generateEntityName(raceId) {
    if (raceId === RaceId.SHEEP) return 'Wooly';
    if (raceId === RaceId.WOLF) return 'Fang';
    if (raceId === RaceId.DEMON) return 'Azazel';
    if (raceId === RaceId.ZOMBIE) return 'Walker';
    return NAME_A[Math.floor(simRandom() * NAME_A.length)] + NAME_B[Math.floor(simRandom() * NAME_B.length)];
}

export class Entity {
    /**
     * @param {string} raceId - One of RaceId
     * @param {number} x - Grid/subgrid X position (float)
     * @param {number} y - Grid/subgrid Y position (float)
     * @param {number|null} [villageId=null]
     */
    constructor(raceId, x, y, villageId = null) {
        const def = RACES[raceId] || RACES[RaceId.HUMAN];
        this.id = nextSimId('entity');
        this.race = raceId;
        this.name = generateEntityName(raceId);
        this.kills = 0;
        this.level = 1;
        this.xp = 0;
        this.role = def.isCivilized ? 'worker' : 'wild'; // 'leader' | 'soldier' | 'worker' | 'wild'
        this.caste = def.isCivilized ? 'worker' : 'wild'; // 'leader' | 'noble' | 'soldier' | 'worker' | 'wild'
        this.profession = def.isCivilized ? 'builder' : 'wild';
        this.skillLevel = 1;
        this.skillXp = 0;
        this.gender = simRandom() < 0.5 ? 'm' : 'f';
        this.spouseId = null;
        /** Kingdom that sent this citizen to hold an occupied province (garrison / governor), else null. */
        this.occupierKingdomId = null;
        this.spouseName = null;
        this.parentIds = [];
        this.childrenCount = 0;
        this.isFavorite = false;
        this.relic = null; // { name, kind, maker, villageName, year, atkBonus, kills }
        this.onVesselId = null; // entity ID is physically aboard a Vessel when non-null
        this.homeBuildingId = null; // Fixed residence shared with spouse & children
        this.workBuildingId = null; // Fixed workplace matching citizen profession
        this.clanName = def.isCivilized ? ['Thorne', 'Valen', 'Ironcrest', 'Sunweaver', 'Ashborn', 'Goldleaf', 'Stormward', 'Duskmore'][Math.floor(simRandom() * 8)] : null;
        this.guild = null; // 'artisan' | 'scholar' | 'navigator' | 'council' | null
        this.personality = def.isCivilized ? pickPersonalityForRace(raceId) : null;
        this.variant = Math.floor(simRandom() * 4); // 0..3 unique visual appearance per citizen
        this.facing = simRandom() < 0.5 ? 1 : -1; // 1 = right, -1 = left
        this.hitFlashTimer = 0;
        // 4-stat royal leadership profile (1..10) driving kingdom prosperity & succession
        const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
        const wiseBonus = (def.innateTraits?.includes('wise') ? 1 : 0) + (pDef?.wisdomBonus ?? 0);
        const warBonus = def.innateTraits?.includes('strong') ? 1 : 0;
        const dipBonus = pDef?.diplomacyBonus ?? 0;
        const rollStat = (bonus = 0) => Math.max(1, Math.min(10, Math.floor(2 + simRandom() * 8) + bonus));
        this.leaderStats = {
            stewardship: rollStat(0),
            wisdom: rollStat(wiseBonus),
            warfare: rollStat(warBonus),
            diplomacy: rollStat(dipBonus),
        };
        this.traits = [];
        // Grant innate species traits first
        if (Array.isArray(def.innateTraits)) {
            for (const tr of def.innateTraits) {
                if (!this.traits.includes(tr)) this.traits.push(tr);
            }
        }
        // Plus 1 random individual trait chance
        if (simRandom() < 0.48) {
            const pick = RANDOM_TRAIT_POOL[Math.floor(simRandom() * RANDOM_TRAIT_POOL.length)];
            if (!this.traits.includes(pick)) this.traits.push(pick);
        }
        if (def.fireImmune && !this.traits.includes('fireproof')) {
            this.traits.push('fireproof');
        }
        this.x = x;
        this.y = y;
        this.visualX = x;
        this.visualY = y;

        this.maxHp = Math.round(def.maxHp * this._traitMult('hpMult'));
        this.hp = this.maxHp;
        this.age = 0;
        this.maxAge = def.maxAge * (0.85 + simRandom() * 0.3);
        this.hunger = 0; // [0..100] (100 = starving)

        this.state = EntityState.IDLE;
        this.target = null; // { kind, x, y, entityId?, resourceType?, buildingId? }
        /** Creature's current prey / foe (exempt from separation while fighting it). */
        this.combatTargetId = null;
        /** Slime split generation: 0 = original / bred, each split adds 1 (no split at 2). */
        this.slimeGen = 0;
        /** Seconds before this wild animal can breed again. */
        this.breedCooldown = 0;
        this.villageId = villageId;

        this.inventory = {
            wood: 0,
            stone: 0,
            food: 0,
            meat: 0,
            iron: 0,
            gold: 0,
            crystal: 0,
            herb: 0,
        };

        this.path = [];
        /** Goal the current `path` was computed for (null = path not owned by _moveToward). */
        this.pathGoal = null;
        this.pathCooldown = 0;
        /** Set by _stepDirect whenever a step toward a target was attempted (read by _trackProgress). */
        this._triedMove = false;
        this.stateTimer = 0.5 + simRandom() * 1.5;
        this.attackCooldown = 0;
        this.bobPhase = Math.random() * Math.PI * 2;
        this.infected = false;
        this.hasReborn = false;
        this.poisonTimer = 0;
        this.frozenTimer = 0;
        this.isBannerBearer = false;
        this.unitClass = null; // 'vanguard' | 'archer' | 'cavalry' | 'siege' | 'battlemage'
        this.isMilitia = false;
        this.armor = 0;
        this.campaignId = null;
        this.formationSlot = 0;
        this.slowTimer = 0;
        this.routedTimer = 0;
        this.healPulseCooldown = 0;
        this.restWaitTimer = 0;
        this.crowdTimer = 0;
        this.chargeReady = true;
        /** Seconds left counting as sheltered inside a building (see SHELTER_SECONDS; transient). */
        this.shelterTimer = 0;
        /** Anchors herded animals inside a village Corral */
        this.corralId = null;
        /** Creature home range / lair anchor (spawn or birth point; null until first set). */
        this.homeX = null;
        this.homeY = null;
        /** Era beast pressure (beastPressure.js): village this wolf prowls tonight, until which tick, leaving at dawn. */
        this.prowlVillageId = null;
        this.prowlFromVillageId = null;
        this.prowlUntil = 0;
        this.prowlLeaving = false;
        /** Scout role memory: intel carried back physically to Town Hall before reporting to King */
        this.scoutPhase = 'depart'; // 'depart' | 'explore' | 'return'
        this.scoutMemory = [];
        this.scoutGoal = null;
        this.scoutTimer = 0;
        this.dead = false;
        // 4-Tier AI Brain Memory & Readable Intent
        this.memory = {
            fatigue: 0,
            morale: 70,
            intent: 'idle',
            intentReason: '',
            stuckTimer: 0,
            lastX: x,
            lastY: y,
            /** No-progress safeguard (see _trackProgress): anchor, seconds trying to move without progress, re-plans */
            progressX: x,
            progressY: y,
            noProgress: 0,
            noProgressReplans: 0,
            /** Consecutive A* detours around a blocked straight-line step (see _detourBlocked) */
            blockedReplans: 0,
            commitTimer: 0,
            /** Current task-board work session (study / heal / firefight), see _runSession */
            session: null,
            /** Why the entity is in REST: 'sleep' | 'eat' | 'heal' | 'flee' | 'routed' | 'quarantine' | 'shelter' | null */
            restReason: null,
            /** DEFEND give-up bookkeeping: target being fought and seconds without landing a hit */
            defendTargetId: null,
            defendNoHitTimer: 0,
            /** Threat temporarily ignored after giving up on it (unreachable / never hit) */
            ignoreThreatId: null,
            ignoreThreatTimer: 0,
            /** Beast kind given up on with it: the rest of its pack is let go too while it runs (regroup) */
            ignoreThreatRace: null,
            /** Approach progress toward the current gather/build target */
            progressKey: null,
            progressBest: Infinity,
            progressTimer: 0,
            /** Short-lived per-entity skip list of unreachable targets: key -> seconds left */
            skipTargets: new Map(),
        };
        /** revo_v29 learning mind (citizens only), see rlBrain.js */
        this.rl = RACES[raceId]?.isCivilized ? createEntityBrain() : null;
        // civ-intel T6 mind (mind.js): loyalty to ruler and town (0–100), a personal goal
        // { kind, progress[, target] }, a ring of up to 4 bonds [entityId, affinity], and the
        // transient mind clock / grief / joy.
        this.loyalty = LOYALTY_DEFAULT;
        this.goal = null;
        this.affinity = [];
        this.mind = this.rl ? createMind(this.id) : null;
    }

    get raceDef() {
        return RACES[this.race];
    }

    _traitMult(key) {
        let m = 1;
        for (let i = 0; i < this.traits.length; i++) {
            const tr = TRAIT_DEFS[this.traits[i]];
            if (tr && tr[key]) m *= tr[key];
        }
        return m;
    }

    isFireImmune() {
        return this.raceDef.fireImmune || this.traits.includes('fireproof');
    }

    /** Updates soldier/militia HP, armor & class stats whenever tech or military buildings improve. */
    syncMilitaryStats(village) {
        if (!village || !this.raceDef.isCivilized) return;
        const base = this.raceDef.maxHp * this._traitMult('hpMult') + (this.level - 1) * 14;
        const techHp = village.techNode?.hpMult ?? 1;
        if (this.role === 'soldier' || this.role === 'leader') {
            const cls = COMBAT_CLASS_DEFS[this.unitClass || CombatClass.VANGUARD] || COMBAT_CLASS_DEFS.vanguard;
            const bonus = computeMilitaryPowerBonuses(village);
            const newMax = Math.round(base * bonus.hpMult * cls.hpMult * 0.78);
            if (newMax > this.maxHp) {
                const diff = newMax - this.maxHp;
                this.maxHp = newMax;
                this.hp = Math.min(this.maxHp, this.hp + diff);
            }
            this.armor = Math.min(0.55, bonus.armor + (cls.armorBonus || 0));
        } else if (this.isMilitia) {
            const newMax = Math.round(base * techHp * 1.2);
            if (newMax > this.maxHp) {
                this.maxHp = newMax;
                this.hp = Math.min(this.maxHp, this.hp + 18);
            }
            this.armor = Math.max(this.armor, 0.12);
        } else {
            const newMax = Math.round(base * techHp);
            if (newMax > this.maxHp) {
                this.maxHp = newMax;
                this.hp = Math.min(this.maxHp, this.hp + (newMax - this.hp) * 0.25);
            }
            this.armor = 0;
        }
    }

    getAttackRange(ai = null) {
        if (this.role === 'soldier' || this.role === 'leader') {
            const cls = COMBAT_CLASS_DEFS[this.unitClass || CombatClass.VANGUARD];
            if (cls) return cls.range;
        }
        return 1.15;
    }

    getDamage(ai = null) {
        const village = ai && this.villageId !== null ? ai.getVillage(this.villageId) : null;
        const techDmg = village?.techNode?.dmgMult ?? 1;
        const pDmg = this.personality ? (PERSONALITY_DEFS[this.personality]?.dmgMult ?? 1) : 1;
        const relicBonus = this.relic?.atkBonus ?? 0;
        let clsMult = 1;
        let milMult = 1;
        let tacMult = 1;
        if (this.role === 'soldier' || this.role === 'leader') {
            const cls = COMBAT_CLASS_DEFS[this.unitClass || CombatClass.VANGUARD];
            if (cls) clsMult = cls.dmgMult;
            milMult = computeMilitaryPowerBonuses(village).dmgMult;
            const camp = ai?.getCampaign?.(this.campaignId);
            if (camp?.tactic) {
                tacMult *= camp.tactic.dmgMult || 1;
                if (camp.tactic.lowHpRage) {
                    const missing = Math.max(0, 1 - this.hp / Math.max(1, this.maxHp));
                    tacMult *= (1 + missing * 0.65);
                }
            }
            if (this.unitClass === CombatClass.CAVALRY && this.chargeReady) {
                tacMult *= 1.45;
            }
            // Defensive doctrine in force at home (counter sally / militia levy hit harder).
            if (village?.activeDefense) tacMult *= DEFENSIVE_DOCTRINES[village.activeDefense]?.dmgBonus ?? 1;
        } else if (this.isMilitia) {
            milMult = 1.22;
        }
        return Math.round((this.raceDef.damage + relicBonus) * this._traitMult('dmgMult') * pDmg * techDmg * clsMult * milMult * tacMult * (1 + (this.level - 1) * 0.14) * this._creatureMult(ai, 'dmg'));
    }

    getSpeed(ai = null) {
        const village = ai && this.villageId !== null ? ai.getVillage(this.villageId) : null;
        const techSpd = village?.techNode?.speedMult ?? 1;
        const ageMult = this.isChild() ? 0.68 : (this.isElder() ? 0.8 : 1.0);
        let clsSpd = 1;
        let tacSpd = 1;
        const camp = ai?.getCampaign?.(this.campaignId);
        if (this.role === 'soldier' || this.role === 'leader') {
            const cls = COMBAT_CLASS_DEFS[this.unitClass || CombatClass.VANGUARD];
            if (cls) clsSpd = cls.speedMult;
            if (camp?.tactic) {
                tacSpd *= camp.tactic.speedMult || 1;
                if (camp.tactic.forestStealth && ai?.world) {
                    const t = ai.world.getTile(Math.floor(this.x), Math.floor(this.y));
                    if (t && t.type === TileType.FOREST) tacSpd *= 1.25;
                }
            }
            if (village?.activeDefense) tacSpd *= DEFENSIVE_DOCTRINES[village.activeDefense]?.speedBonus ?? 1;
        }
        const slowMod = (this.slowTimer > 0 && !camp?.tactic?.slowImmune) ? 0.58 : 1.0;
        const routMod = this.routedTimer > 0 ? 1.25 : 1.0;
        // Nobody walks at quite the same pace (troops on campaign keep step).
        const gait = this.raceDef.isCivilized && this.campaignId == null ? 0.93 + ((this.id * 0.6180339) % 1) * 0.14 : 1;
        return this.raceDef.speed * gait * this._traitMult('speedMult') * techSpd * ageMult * clsSpd * tacSpd * slowMod * routMod * this._creatureMult(ai, 'speed');
    }

    /**
     * Creature-only stat multiplier ('dmg' | 'speed'): undead are stronger at night and weaker in
     * daylight outside forest shade; a winded (out of flight stamina) creature is slower.
     */
    _creatureMult(ai, kind) {
        if (this.raceDef.isCivilized) return 1;
        let mult = 1;
        if (raceBehavior(this.race).undead && ai?.world?.getNightFactor) {
            const nf = ai.world.getNightFactor();
            if (nf >= 0.6) mult *= kind === 'dmg' ? UNDEAD_NIGHT_DMG_MULT : 1.15;
            else if (nf < 0.4 && !this._isShaded(ai)) mult *= kind === 'dmg' ? UNDEAD_DAY_DMG_MULT : 0.8;
        }
        if (kind === 'speed' && this.memory?.winded) mult *= WINDED_SPEED_MULT;
        return mult;
    }

    /** True when standing in forest shade. */
    _isShaded(ai) {
        return ai?.world?.getTile(Math.floor(this.x), Math.floor(this.y))?.type === TileType.FOREST;
    }

    gainXp(amount) {
        this.xp += amount;
        const needed = this.level * 25;
        if (this.xp >= needed && this.level < 10) {
            this.xp -= needed;
            this.level++;
            this.maxHp = Math.round(this.maxHp + 14);
            this.hp = Math.min(this.maxHp, this.hp + 20);
        }
    }

    gainSkillXp(amount = 5) {
        this.skillXp += amount;
        const needed = this.skillLevel * 30;
        let up = false;
        if (this.skillXp >= needed && this.skillLevel < 5) {
            this.skillXp -= needed;
            this.skillLevel++;
            up = true;
        }
        if (this.goal) this._goalAct('skill');
        return up;
    }

    forgeRelic(village, year = 1) {
        if (this.relic) return this.relic;
        const templates = {
            human: { kind: 'sword', label: 'Blade of Honor' },
            elf:   { kind: 'bow',   label: 'Sunwood Bow' },
            dwarf: { kind: 'hammer', label: 'Runeforge Hammer' },
            orc:   { kind: 'axe',   label: 'Bloodfang Axe' },
        };
        const t = templates[this.race] || { kind: 'blade', label: 'Ancient Relic' };
        const atkBonus = 3 + Math.min(8, Math.floor(this.level * 1.2 + (this.kills || 0) * 0.4));
        this.relic = {
            name: `${t.label} of ${this.name}`,
            kind: t.kind,
            maker: this.name,
            villageName: village?.name || 'Wilds',
            year,
            atkBonus,
            kills: this.kills || 0,
        };
        return this.relic;
    }

    awardKill(victim = null, ai = null) {
        this.kills++;
        if (this.rl) {
            this.rl.civic += 1.0;
            this.rl.kills++;
        }
        // The victim's kingdom (null for a beast) tells a sworn avenger whether this was its foe.
        if (this.goal) this._goalAct('kill', 1, victim?.villageId != null ? ai?.villageMap?.get(victim.villageId)?.kingdomId ?? null : null);
        if (this.relic) this.relic.kills = (this.relic.kills || 0) + 1;
        this.gainXp(18);
        if (this.kills >= 2 && !this.traits.includes('veteran')) {
            this.traits.push('veteran');
            this.maxHp = Math.round(this.maxHp * 1.25);
            this.hp = this.maxHp;
        }
        if (this.kills >= 3 && !this.relic && this.raceDef.isCivilized) {
            this.forgeRelic(null, 1);
        }
    }

    /** True while inside a shelter (house, keep, temple, hall) away from a monster: creatures cannot reach it. */
    get sheltered() {
        return this.shelterTimer > 0;
    }

    isAlive() {
        return !this.dead && this.hp > 0;
    }

    isElder() {
        return this.age >= this.maxAge * 0.75;
    }

    isChild() {
        return this.raceDef.isCivilized && this.age < this.maxAge * 0.14;
    }

    canMarry() {
        return (
            this.isAlive() &&
            this.raceDef.isCivilized &&
            this.villageId !== null &&
            this.spouseId === null &&
            !this.isChild() &&
            !this.isElder() &&
            this.hunger < 70
        );
    }

    getLeaderScore() {
        const s = this.leaderStats;
        return Math.round(((s.stewardship + s.wisdom + s.warfare + s.diplomacy) / 4) * 10) / 10;
    }

    takeDamage(amount, opts = null) {
        let finalAmt = amount;
        if (this.armor > 0 && !opts?.trueDamage) {
            const pierce = opts?.armorPierce ?? 0;
            const effArmor = Math.max(0, this.armor * (1 - pierce));
            finalAmt *= (1 - effArmor);
        }
        if (opts?.fromTower && (this.role === 'soldier' || this.role === 'leader')) {
            const cls = COMBAT_CLASS_DEFS[this.unitClass || CombatClass.VANGUARD];
            const resist = Math.min(0.65, (cls?.towerResist || 0) + (opts?.tacticTowerResist || 0));
            finalAmt *= (1 - resist);
        }
        finalAmt = Math.max(0.5, finalAmt);
        this.hp = Math.max(0, this.hp - finalAmt);
        // Creatures remember who hit them (retaliation, threat assessment, herd alarm).
        const src = opts?.source;
        // Citizens remember which village's arms last hurt them (the war ledger counts the death against
        // that village's kingdom); any damage without such a source (hunger, fire, beasts) clears it.
        if (this.raceDef.isCivilized) {
            this.lastHitVillageId = opts?.sourceVillageId ?? (src?.raceDef?.isCivilized ? src.villageId ?? null : null);
        }
        if (src && src !== this && this.memory && !this.raceDef.isCivilized) {
            this.memory.lastAttackerId = src.id;
            this.memory.attackedTimer = CREATURE_GRUDGE_SECONDS;
        }
        if (finalAmt >= 1) {
            this.hitFlashTimer = 0.14;
            if (this.memory) {
                this.memory.morale = Math.max(0, (this.memory.morale ?? 75) - (opts?.moraleShock ?? Math.min(10, finalAmt * 0.22)));
            }
        }
        if (this.hp <= 0) {
            this.dead = true;
            return true;
        }
        return false;
    }

    _emitBloodHit(ai, victim) {
        if (!ai?.world?.laws?.bloodEffects) return;
        const t = ai.world.getTile(Math.floor(victim.x), Math.floor(victim.y));
        if (t && t.isLand() && t.type !== TileType.LAVA && simRandom() < 0.45) {
            t.blood = Math.min(3, (t.blood || 0) + 1);
        }
        if (ai.vfx) {
            const bc =
                victim.race === RaceId.ORC ? '#7a1c24' :
                victim.race === RaceId.ZOMBIE ? '#5a189a' :
                victim.race === RaceId.SKELETON ? '#dee2e6' :
                victim.race === RaceId.DEMON ? '#ff6d00' :
                victim.race === RaceId.GOLEM ? '#72efdd' : '#e63946';
            ai.vfx.spawnBurst(victim.x * ai.world.tileSize, victim.y * ai.world.tileSize - 3, 3, {
                color: bc,
                minSpeed: 10,
                maxSpeed: 32,
                size: 1.5,
                life: 0.35,
                gravity: 65,
            });
        }
    }

    getGearTier(ai = null) {
        const tech = ai && this.villageId !== null ? (ai.getVillage(this.villageId)?.techLevel ?? 1) : 1;
        if (tech >= 6) return 'plasma';
        if (tech >= 4) return 'gold';
        if (tech >= 3) return 'iron';
        if (tech >= 2) return 'bronze';
        return 'wood';
    }

    toggleTrait(traitId) {
        const idx = this.traits.indexOf(traitId);
        const def = RACES[this.race] || RACES[RaceId.HUMAN];
        if (idx >= 0) {
            this.traits.splice(idx, 1);
        } else {
            this.traits.push(traitId);
        }
        const prevRatio = this.maxHp > 0 ? this.hp / this.maxHp : 1;
        this.maxHp = Math.round(def.maxHp * this._traitMult('hpMult') + (this.level - 1) * 14);
        this.hp = Math.max(1, Math.min(this.maxHp, Math.round(this.maxHp * prevRatio)));
    }

    /**
     * Advances this entity's FSM, movement, hunger, aging, and combat.
     * @param {number} dt - Simulation delta time in seconds
     * @param {import('./simulationAI.js').AISystem} ai
     */
    update(dt, ai) {
        if (!this.isAlive()) return;
        if (this.onVesselId != null) return; // physically aboard a ship until disembarking

        const world = ai.world;
        const def = this.raceDef;

        if (world.laws.aging && !this.traits.includes('immortal')) {
            this.age += dt * (def.isCivilized ? 0.25 : CREATURE_AGE_PER_SECOND);
            if (this.age >= this.maxAge) {
                this.dead = true;
                return;
            }
        }

        // Passive regeneration: the strongest regenRate among the traits (regen, blessed aura)
        let regen = 0;
        for (let i = 0; i < this.traits.length; i++) regen = Math.max(regen, TRAIT_DEFS[this.traits[i]]?.regenRate ?? 0);
        if (regen > 0 && this.hp < this.maxHp) {
            this.hp = Math.min(this.maxHp, this.hp + regen * dt);
        }

        // Poison & Freeze status timers
        if (this.poisonTimer > 0) {
            this.poisonTimer = Math.max(0, this.poisonTimer - dt);
            this.takeDamage(3.2 * dt);
        }
        if (this.frozenTimer > 0) {
            this.frozenTimer = Math.max(0, this.frozenTimer - dt);
            return;
        }

        // Caught inside a building footprint (a site laid out / a hall founded under this unit) with
        // nowhere to go: walk out through the door instead of idling inside the walls.
        const here = world.tiles?.[Math.floor(this.y)]?.[Math.floor(this.x)];
        if (here?.blocked && this.path.length === 0) {
            const shell = buildingAtTile(world, here.x, here.y);
            if (shell) {
                const door = buildingDoorPoint(shell);
                this._stepDirect(dt, ai, door.x, door.y);
            }
        }

        this.bobPhase += dt * (this.path.length > 0 ? 10 : 3);
        this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
        this.attackCooldown = Math.max(0, this.attackCooldown - dt);
        this.slowTimer = Math.max(0, this.slowTimer - dt);
        this.routedTimer = Math.max(0, this.routedTimer - dt);
        this.healPulseCooldown = Math.max(0, this.healPulseCooldown - dt);
        if (this.shelterTimer > 0) this.shelterTimer = Math.max(0, this.shelterTimer - dt);
        if (this.memory) {
            this.memory.commitTimer = Math.max(0, this.memory.commitTimer - dt);
            if (this.memory.ignoreThreatTimer > 0) {
                this.memory.ignoreThreatTimer = Math.max(0, this.memory.ignoreThreatTimer - dt);
                if (this.memory.ignoreThreatTimer === 0) {
                    this.memory.ignoreThreatId = null;
                    this.memory.ignoreThreatRace = null;
                }
            }
            if (this.memory.skipTargets?.size > 0) {
                for (const [key, left] of this.memory.skipTargets) {
                    if (left - dt <= 0) this.memory.skipTargets.delete(key);
                    else this.memory.skipTargets.set(key, left - dt);
                }
            }
            if (this.state !== EntityState.DEFEND) {
                this.memory.morale = Math.min(90, (this.memory.morale ?? 75) + dt * 2.5);
            }
            if (this.state === EntityState.REST) {
                this.memory.fatigue = Math.max(0, this.memory.fatigue - dt * 12);
            } else if (this.state === EntityState.GATHER || this.state === EntityState.BUILD) {
                this.memory.fatigue = Math.min(100, this.memory.fatigue + dt * FATIGUE_WORK);
            } else {
                this.memory.fatigue = Math.max(0, this.memory.fatigue - dt * FATIGUE_IDLE);
            }
            // Anti-stuck detector: if trying to follow a path but barely moved, clear path & re-route
            if (this.path.length > 0) {
                const moved = Math.hypot(this.x - this.memory.lastX, this.y - this.memory.lastY);
                if (moved < 0.08) {
                    this.memory.stuckTimer += dt;
                    if (this.memory.stuckTimer >= 1.8) {
                        this.path = [];
                        this.memory.stuckTimer = 0;
                        this.stateTimer = 0;
                    }
                } else {
                    this.memory.stuckTimer = 0;
                }
            }
            this.memory.lastX = this.x;
            this.memory.lastY = this.y;
            if (def.isCivilized) this._trackProgress(dt);
        }
        this.pathCooldown = Math.max(0, this.pathCooldown - dt);
        this.stateTimer -= dt;

        // Hazard check: standing in fire/lava damages non-immune entities
        const tile = world.getTile(Math.floor(this.x), Math.floor(this.y));
        if (tile && !this.isFireImmune()) {
            if (tile.type === TileType.LAVA) {
                this.takeDamage(35 * dt);
            } else if (tile.isBurning) {
                this.takeDamage(14 * dt);
            }
        }

        // Hunger progression (respects World Law)
        if (def.isCivilized && world.laws.hunger) {
            this.hunger = Math.min(100, this.hunger + dt * 1.45);
            if (this.hunger >= 95) {
                this.takeDamage(2.5 * dt);
            }
        }

        // Plague / Zombie infection progression (respects World Law)
        if (this.infected && this.race !== RaceId.ZOMBIE && this.race !== RaceId.DEMON) {
            this.takeDamage(4.2 * dt);
            if (world.laws.plagueSpread && simRandom() < 0.05) {
                ai.trySpreadInfection(this, 1.8);
            }
        }

        if (!this.isAlive()) return;

        // Rescue stranded non-sailing units off deep ocean back to nearest dry shore
        if (this._rescueFromWater(dt, ai)) return;

        // Dispatch AI behavior
        if (!def.isCivilized) {
            // Signature mythical passive auras
            const beh = raceBehavior(this.race);
            if (beh.forestWarden && simRandom() < 0.04) {
                const et = world.getTile(Math.floor(this.x), Math.floor(this.y));
                if (et && (et.type === TileType.ASH || et.type === TileType.GRASS)) {
                    et.type = et.type === TileType.ASH ? TileType.GRASS : TileType.FOREST;
                    et.resourceAmount = 4;
                    world.markDirty(et);
                }
            } else if (beh.healer && simRandom() < 0.1) {
                // Heals the most wounded ally nearby: any citizen or peaceful creature it is not at odds with.
                const ally = this._findWoundedAlly(ai, 3.5);
                if (ally) ally.hp = Math.min(ally.maxHp, ally.hp + 10);
                ai.vfx?.spawnBurst(this.x * world.tileSize, this.y * world.tileSize - 6, 1, { color: '#ffd166', minSpeed: 2, maxSpeed: 8, size: 1.5, life: 0.45, gravity: -12 });
            }
            this._updateCreature(dt, ai);
        } else {
            this._updateCitizenFSM(dt, ai);
        }

        // Anti-stacking soft separation (Boids-lite): prevents NPCs from collapsing into one pixel!
        this._applySeparation(dt, ai);
    }

    /** Body radius in tiles (race data; giants are wider). */
    getBodyRadius() {
        return raceBodyRadius(this.race);
    }

    /** Id of the entity this unit is currently fighting / hunting (exempt from separation), or null. */
    _combatTargetId() {
        if (this.state !== EntityState.DEFEND) return null;
        if (!this.raceDef.isCivilized) return this.combatTargetId ?? null;
        return this.target?.entityId ?? null;
    }

    /**
     * Melee reach to `other`: attack range plus both body radii. Citizens keep their class range for
     * ordinary-sized foes (their range already includes a normal body) and gain only giants' extra width.
     */
    getReachTo(other, ai = null) {
        const bodies = this.getBodyRadius() + (other ? raceBodyRadius(other.race) : DEFAULT_BODY_RADIUS);
        if (this.raceDef.isCivilized) return this.getAttackRange(ai) + bodies - 2 * DEFAULT_BODY_RADIUS;
        return this.getAttackRange(ai) + bodies;
    }

    _applySeparation(dt, ai) {
        if (!ai || !ai._forEntitiesInRadius) return;
        const myR = this.getBodyRadius();
        const targetId = this._combatTargetId();
        // Plague distancing: healthy citizens keep PLAGUE_DISTANCE from infected ones (healers tending
        // a patient excepted).
        const distancing = !this.infected && this.raceDef.isCivilized && ai._infectedCivCount > 0 && this.memory?.session?.kind !== 'heal';
        // Query radius covers the widest possible partner (Crabzilla).
        const queryR = Math.max(SEPARATION_GAP + myR + 1.3 + 0.16, distancing ? PLAGUE_DISTANCE + 0.05 : 0);
        let pushX = 0;
        let pushY = 0;
        let count = 0;
        let overlap = 0;
        if (this.memory?.indoors) return;

        ai._forEntitiesInRadius(this.x, this.y, queryR, (other) => {
            if (count >= 6 || other.id === this.id || !other.isAlive() || other.memory?.indoors) return;
            // Never push away from the foe being fought: that kept melee units hovering out of reach.
            if (other.id === targetId) return;
            let minDist = SEPARATION_GAP + myR + raceBodyRadius(other.race);
            if (distancing && other.infected && other.raceDef.isCivilized) minDist = Math.max(minDist, PLAGUE_DISTANCE);
            const dx = this.x - other.x;
            const dy = this.y - other.y;
            const d = Math.hypot(dx, dy);
            if (d < minDist) {
                const strength = (minDist - d) / minDist;
                if (minDist - d > overlap) overlap = minDist - d;
                if (d < 0.01) {
                    const ang = ((this.id * 2.39996) % (Math.PI * 2));
                    pushX += Math.cos(ang);
                    pushY += Math.sin(ang);
                } else {
                    pushX += (dx / d) * strength;
                    pushY += (dy / d) * strength;
                }
                count++;
            }
        });

        if (count > 0) {
            const len = Math.hypot(pushX, pushY) || 1;
            // Only as far as needed: a fixed step threw people back and forth in a crowd.
            const move = Math.min(0.42, 1.85 * dt, overlap * 0.6 + 0.02);
            const nx = this.x + (pushX / len) * move;
            const ny = this.y + (pushY / len) * move;
            if (isTileWalkable(ai.world, Math.floor(nx), Math.floor(ny), this.isFireImmune(), this.canSail(ai))) {
                this.x = Math.max(0.25, Math.min(ai.world.width - 0.25, nx));
                this.y = Math.max(0.25, Math.min(ai.world.height - 0.25, ny));
            }
        }
    }

    /** Returns true if >= limit other citizens are already standing near (gx, gy). */
    _isSpotCrowded(ai, gx, gy, limit = 3) {
        if (!ai || !ai._forEntitiesInRadius) return false;
        let near = 0;
        ai._forEntitiesInRadius(gx, gy, 1.8, (other) => {
            if (other.id === this.id || !other.isAlive() || other.onVesselId != null || other.memory?.indoors) return;
            if (Math.hypot(other.x - gx, other.y - gy) <= 1.8) near++;
        });
        return near >= limit;
    }

    /** v23.0 Personal Free-Will Autonomy: lets citizens stroll, date spouses, hunt, visit culture sites or walk frontiers! */
    /** T4 SELF_PURSUIT: a stroll to the market, tavern or harbor to trade gossip and goods. */
    _rlTradeStroll(ai, village) {
        const w = ai.world;
        const spots = village.buildings.filter((b) =>
            b.constructed && !b.ruined && (b.type === BuildingType.MARKET || b.type === BuildingType.TAVERN || b.type === BuildingType.HARBOR));
        if (spots.length === 0) return false;
        const pick = spots[Math.floor(simRandom() * spots.length)];
        const ring = buildingRingPoint(pick, (this.id * 1.61803) % (Math.PI * 2), 0.9);
        if (!isTileWalkable(w, Math.floor(ring.x), Math.floor(ring.y), this.isFireImmune(), false) || !this._walkTo(ai, ring.x, ring.y)) return false;
        this.memory.intent = 'trade_stroll';
        this.memory.intentReason = `Trading at ${pick.type}`;
        this.memory.visit = { type: pick.type, ...buildingCenter(pick) };
        this.stateTimer = 3.2 + simRandom() * 2.0;
        return true;
    }

    _chooseFreeWillActivity(ai, village) {
        const w = ai.world;
        const urbanR = village.getUrbanRadius ? village.getUrbanRadius() : 14;
        const p = this.personality;

        // 1. Married couple family stroll together
        if (this.spouseId !== null && simRandom() < 0.28) {
            const spouse = ai.entityMap?.get(this.spouseId);
            if (spouse && spouse.isAlive() && spouse.villageId === village.id && spouse.onVesselId == null) {
                const ang = (this.id * 2.3999) % (Math.PI * 2);
                const gx = Math.max(2, Math.min(w.width - 3, spouse.x + Math.cos(ang) * 1.3));
                const gy = Math.max(2, Math.min(w.height - 3, spouse.y + Math.sin(ang) * 1.3));
                if (isTileWalkable(w, Math.floor(gx), Math.floor(gy), this.isFireImmune(), false) && this._walkTo(ai, gx, gy)) {
                    this.memory.intent = 'family_walk';
                    this.memory.intentReason = 'Strolling with spouse';
                    this.stateTimer = 3.2 + simRandom() * 2.0;
                    return true;
                }
            }
        }

        // 2. Brave / Berserker / Orc spontaneous outer-forest wild hunt (respects Wildlife Conservation Lock >= 4!)
        if ((p === 'brave' || p === 'berserker' || this.race === RaceId.ORC) && this.role !== 'leader' && simRandom() < 0.35 && (village.getWildGame?.(ai, 24)?.length ?? 0) >= 4) {
            const prey = ai.entities.find((o) =>
                (o.race === RaceId.BOAR || o.race === RaceId.DEER || o.race === RaceId.SHEEP) && ai.isHuntableGame(o) &&
                dist(o.x, o.y, village.centerX, village.centerY) < urbanR + 10
            );
            if (prey) {
                this.state = EntityState.DEFEND;
                this.target = { kind: 'hunt', entityId: prey.id, x: prey.x, y: prey.y };
                this.memory.huntTime = 0;
                this.memory.intent = 'wild_hunt';
                this.memory.intentReason = 'Hunting in outer woods';
                this.stateTimer = 7.5;
                return true;
            }
        }

        // 3. Cultural / Scenic Building Visit (strictly skips crowded spots!)
        const sights = village.buildings.filter((b) =>
            b.constructed && !b.ruined && b.type !== BuildingType.TOWN_HALL &&
            (b.type === BuildingType.OBSERVATORY || b.type === BuildingType.LIBRARY || b.type === BuildingType.CATHEDRAL ||
             b.type === BuildingType.HARBOR || b.type === BuildingType.LIGHTHOUSE || b.type === BuildingType.MONUMENT ||
             b.type === BuildingType.TAVERN || b.type === BuildingType.MARKET || b.type === BuildingType.BOTANICAL_GARDEN ||
             b.type === BuildingType.AMPHITHEATER || b.type === BuildingType.BRIDGE)
        );
        if (sights.length > 0 && simRandom() < 0.42) {
            const pick = sights[Math.floor(simRandom() * sights.length)];
            const ang = (this.id * 1.61803) % (Math.PI * 2);
            const ring = buildingRingPoint(pick, ang, 0.9);
            const gx = ring.x;
            const gy = ring.y;
            if (!this._isSpotCrowded(ai, gx, gy, 3) && isTileWalkable(w, Math.floor(gx), Math.floor(gy), this.isFireImmune(), false) && this._walkTo(ai, gx, gy)) {
                this.memory.intent = 'cultural_visit';
                this.memory.intentReason = `Visiting ${pick.type}`;
                this.memory.visit = { type: pick.type, ...buildingCenter(pick) };
                this.memory.morale = Math.min(100, (this.memory.morale ?? 70) + 4);
                this.stateTimer = 3.2 + simRandom() * 2.2;
                return true;
            }
        }

        // 4. Scenic Nature / Frontier Stroll across the wider territory (6..urbanR tiles from center!)
        const tileKeys = Array.from(village.tiles);
        // Explorers (wanderRadius) head out to the far edges of the territory.
        const strollMinR = (p && PERSONALITY_DEFS[p]?.wanderRadius) || 5;
        const isStrollSpot = (tx, ty, far = false) => {
            if (!far && dist(tx, ty, this.x, this.y) > STROLL_REACH) return false; // a walk, not an expedition
            const t = w.getTile(tx, ty);
            if (!t || !t.isLand() || t.type === TileType.LAVA || t.isBurning) return false;
            if (dist(tx, ty, village.centerX, village.centerY) < strollMinR) return false; // Spread OUT of Town Hall core!
            return !this._isSpotCrowded(ai, tx + 0.5, ty + 0.5, 2);
        };
        let spot = null;
        for (let attempt = 0; attempt < 10 && tileKeys.length > 0 && !spot; attempt++) {
            const [tx, ty] = tileKeys[Math.floor(simRandom() * tileKeys.length)].split(',').map(Number);
            if (isStrollSpot(tx, ty)) spot = [tx, ty];
        }
        // Random picks can all land in the core; fall back to a full scan from a random offset.
        if (!spot && tileKeys.length > 0) {
            const start = Math.floor(simRandom() * tileKeys.length);
            for (let k = 0; k < tileKeys.length && !spot; k++) {
                const [tx, ty] = tileKeys[(start + k) % tileKeys.length].split(',').map(Number);
                if (isStrollSpot(tx, ty, true)) spot = [tx, ty];
            }
        }
        if (spot && this._walkTo(ai, spot[0] + 0.5, spot[1] + 0.5)) {
            this.memory.intent = (this.role === 'soldier' || this.role === 'scout') ? 'frontier_walk' : 'stroll_nature';
            this.memory.intentReason = this.memory.intent === 'frontier_walk' ? 'Patrolling frontier' : 'Enjoying nature stroll';
            this.stateTimer = 3.5 + simRandom() * 2.5;
            return true;
        }
        return false;
    }

    // =========================================================================
    // Civilized Citizen FSM
    // =========================================================================
    _updateCitizenFSM(dt, ai) {
        const startState = this.state;
        const startPath = this.path;
        this._lifeClock(dt);
        this._decideCitizen(dt, ai);
        // A new activity never inherits the previous activity's route.
        if (this.state !== startState) {
            if (this.path === startPath) this.path = [];
            this.pathGoal = null;
        }
        // A work session (study / heal / firefight) lives in IDLE: any interrupt ends it.
        if (this.state !== EntityState.IDLE && this.memory.session) this.memory.session = null;
        // So does whatever they were doing with the others (a chat, an evening by the fire).
        if (this.state !== EntityState.IDLE && this.memory.act) this._endAct();
        if (this.state !== EntityState.REST && this.memory) {
            this.memory.restReason = null;
            this.memory.indoors = false;
        }
    }

    /** True when this citizen carries something to eat (harvested food or a hunter's meat). */
    _carriesFood() {
        return this.inventory.food > 0 || (this.inventory.meat || 0) > 0;
    }

    /**
     * Enters REST for `reason`; an ongoing sleep is not downgraded (its exit condition is the strictest),
     * except that critical hunger wakes a sleeper to go and eat.
     */
    _enterRest(reason) {
        const cur = this.state === EntityState.REST ? this.memory.restReason : null;
        if (reason === 'shelter' && cur !== 'shelter') this._emote('alert', 1.5); // startled
        // Sheltering / quarantine already cover eating (the pantry is shared) and outrank the rest.
        if ((cur === 'shelter' || cur === 'quarantine') && reason !== 'shelter') return;
        const asleep = cur === 'sleep';
        if (!asleep || (reason === 'eat' && this.hunger >= CRITICAL_HUNGER) || reason === 'shelter') {
            this.memory.restReason = reason;
        }
        this.state = EntityState.REST;
    }

    /**
     * revo_v29 perceived monster power: a T1 civilian underrates a beast (half its power) 35% of the
     * time, one roll per monster kept in memory so the judgement does not flicker.
     */
    _perceivedThreatPower(ai, village, m) {
        const full = ai.monsterThreatPower(m);
        if ((village?.techLevel ?? 1) > 1) return full;
        const seen = this.memory.misjudged ?? (this.memory.misjudged = new Map());
        if (!seen.has(m.id)) {
            if (seen.size >= 8) seen.clear();
            seen.set(m.id, simRandom() < MISJUDGE_CHANCE_T1);
        }
        return seen.get(m.id) ? full * 0.5 : full;
    }

    /**
     * revo_v29 decision clock. Runs after the hard reflexes; when the window closes (or a heavy hit
     * reopens it) and the citizen is free to choose (idle / gathering / building, not on war duty),
     * it scores the closing window, learns one TD step and picks the next macro-action.
     */
    _rlTick(dt, ai, village, isCombatant, seenThreat) {
        const rl = this.rl;
        if (!rl || !village) return;
        rl.evalTimer -= dt;
        const hpR = this.maxHp > 0 ? this.hp / this.maxHp : 0;
        // Mid-conversation: the next decision waits for the goodbye (unless something hurts).
        if (this.memory.act && rl.prevHpRatio - hpR <= 0.01) return;
        if (rl.evalTimer > 0 && RL_WORK_ACTIONS.has(rl.action) && rl.prevHpRatio - hpR > RL_INTERRUPT_HP_DROP) rl.evalTimer = 0;
        rl.prevHpRatio = hpR;
        if (rl.evalTimer > 0) return;
        if (this.state !== EntityState.IDLE && this.state !== EntityState.GATHER && this.state !== EntityState.BUILD) return;
        if (this.campaignId != null || ((this.role === 'soldier' || this.isMilitia) && (village.isAtWar() || village.activeDefense || village.reliefTargetVillageId !== null))) {
            // War duty overrides the brain: drop the peacetime intent and the open window, so neither
            // a stale SELF_PURSUIT nor a later TD step / blood lesson lands on a pre-war decision.
            rl.action = -1;
            rl.defying = false;
            rl.lastState = -1;
            return;
        }

        const era = village.techLevel ?? 1;
        const prof = profileFor(era);
        // Inherited at birth, but an adult living in a later era draws at least that era's share.
        if (rl.cultureShare < prof.inherit) rl.cultureShare = prof.inherit;
        const obs = this._rlObserve(ai, village, era, prof, seenThreat);
        const ctx = obs.ctx;
        if (rl.lastState >= 0) {
            const r = rewardTotal({
                dHp: hpR - rl.hpAtEval,
                dHunger: (this.hunger - rl.hungerAtEval) / 100,
                critical: hpR < 0.25 || this.hunger > 85,
                civic: Math.min(rl.civic, RL_CIVIC_WINDOW_CAP),
                intrinsic: (rl.intrinsic = this._rlIntrinsic()),
            }, era);
            tdUpdate(rl.personalQ, village.rlCulture, rl.lastState, rl.lastAction, r, bestAllowedScore(ctx), rl.lastScore, prof, village.rlTransferRate?.(ai.world?.tickCount ?? 0) ?? 0.25);
            rl.lastReward = r; // read by the soak/trainer tools; not saved
        }
        rl.goalDone = false;
        rl.goalAdvanced = false;
        const pick = selectAction(ctx);
        rl.lastState = ctx.state;
        rl.lastAction = pick.action;
        rl.lastScore = pick.q;
        rl.lastSource = pick.source;
        rl.action = pick.action;
        rl.decisions++;
        // T5–T6 controlled defiance: chasing its own goal under a decree it cannot bear.
        rl.defying = pick.action === MacroAction.SELF_PURSUIT && era >= RL_FREE_WILL_ERA && ctx.decreeFit === 0;
        if (rl.defying) {
            village.rlCulture.defianceCount++;
            if (rl.insightFlash <= 0) rl.insightType = 'self';
        }
        // Provoked: hurt during the window that just closed (an engage then is self-defence).
        rl.provoked = rl.lastState >= 0 && hpR < rl.hpAtEval - 0.02;
        rl.hpAtEval = hpR;
        rl.hungerAtEval = this.hunger;
        rl.civic = 0;
        rl.kills = 0;
        rl.studied = false;
        rl.evalTimer = RL_WINDOW_MIN + RL_WINDOW_JITTER * simRandom();
        // When the decision was taken, on the AI clock: the blood-lesson guard reads this, because the
        // window timer above stops whenever a reflex (plague, fire, rout, sleep) skips _rlTick.
        rl.decidedAtTick = ai.aiTick ?? 0;
        rl.windowSec = rl.evalTimer;
        this._rlApply(ai, village, pick.action, obs);
    }

    /** Intrinsic reward of the closing window from the citizen's personality (spec §5.2). */
    _rlIntrinsic() {
        const rl = this.rl;
        const p = this.personality;
        let r = 0;
        if ((p === 'scholar' || p === 'mystic') && rl.studied) r += 0.7;
        if (p === 'greedy' && rl.lastAction === MacroAction.HUNT_HIGH_REWARD && (rl.civic > 0 || rl.kills > 0)) r += 0.6;
        if ((p === 'pacifist' || p === 'kind') && rl.lastAction === MacroAction.ENGAGE_COMBAT && !rl.provoked) r -= 0.4;
        if ((p === 'brave' || p === 'berserker') && rl.kills > 0) r += 0.6;
        // civ-intel T6: a fulfilled goal, and a self_pursuit window that brought it closer.
        if (rl.goalDone) r += GOAL_DONE_REWARD;
        if (rl.goalAdvanced && rl.lastAction === MacroAction.SELF_PURSUIT) r += GOAL_STEP_REWARD;
        return r;
    }

    /** A civic contribution (deposit, finished building, repair): civic reward and a step for civic goals. */
    _addCivic(amount) {
        if (this.rl) this.rl.civic += amount;
        if (this.goal) this._goalAct('civic', amount);
    }

    /**
     * decreeFit for this decision window: 0 (the decree is unbearable today, the citizen may defy it)
     * with defianceChance at T5+ — a personality clash or low loyalty, any decree — else 1. No dice
     * are drawn when the chance is 0.
     */
    _rlDecreeFit(decree, era) {
        if (era < RL_FREE_WILL_ERA || !decree) return 1;
        const c = defianceChance(this, decree);
        if (c <= 0) return 1;
        return simRandom() < c ? 0 : 1;
    }

    /** What the brain sees: the discrete state plus the facts the macro-actions need (spec §3). */
    _rlObserve(ai, village, era, prof, seenThreat) {
        const hpR = this.maxHp > 0 ? this.hp / this.maxHp : 0;
        let foe = seenThreat && seenThreat.isAlive() && dist(this.x, this.y, seenThreat.x, seenThreat.y) <= prof.vision ? seenThreat : null;
        if (!foe) foe = ai.findNearestEnemyFor(this, prof.vision);
        let threat = 0;
        if (foe) {
            const pow = foe.raceDef.isCivilized ? foe._combatPower() : this._perceivedThreatPower(ai, village, foe);
            const ratio = pow / Math.max(1, this._localAllyPower(ai, foe, 8));
            threat = ratio < 0.7 ? 1 : ratio < 1.4 ? 2 : 3;
        }
        const bb = village.blackboard || {};
        const crisis = village.activeDecree === 'crisis_defense' || Boolean(bb.underAttack);
        const urgency = era >= 3 ? (crisis ? 2 : bb.shortage && bb.shortage !== 'none' ? 1 : 0) : 0;
        let openJobs = false;
        let workSite = false;
        for (let i = 0; i < village.taskBoard.length; i++) {
            const j = village.taskBoard[i];
            if (j.assigneeId !== null && j.assigneeId !== this.id) continue;
            openJobs = true;
            if (j.kind === 'build' || j.kind === 'rebuild_ruin' || j.kind === 'firefight') workSite = true;
        }
        let tower = false;
        for (let i = 0; i < village.buildings.length && !tower; i++) {
            const b = village.buildings[i];
            tower = b.constructed && !b.ruined && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET);
        }
        const ctx = {
            era,
            hpRatio: hpR,
            hunger: this.hunger,
            threat,
            urgency,
            decreeFit: this._rlDecreeFit(village.activeDecree, era),
            crisis,
            taskBoardEmpty: !openJobs,
            hasConstruction: workSite || Boolean(village.getPendingBlueprint?.()),
            atShelter: dist(this.x, this.y, village.centerX + 0.5, village.centerY + 0.5) < 3,
            canSkirmish: tower || this.unitClass === CombatClass.ARCHER,
            villagePop: village.population ?? 0,
            noFood: !this._carriesFood() && !(village.resources.food > 0),
            personality: this.personality,
            qCult: village.rlCulture?.qTable ?? null,
            cultureShare: this.rl.cultureShare,
            personalQ: this.rl.personalQ,
            mlp: null,
            state: 0,
        };
        ctx.state = encodeState({ hp: bucketHp(hpR), hunger: bucketHunger(this.hunger), threat, urgency, decreeFit: ctx.decreeFit });
        if (prof.wMlp > 0 && mlpWeightsFor(era)) {
            const pop = Math.max(1, village.population ?? 1);
            const res = village.resources;
            buildFeatureVec12({
                hpRatio: hpR,
                hunger: this.hunger,
                threat,
                nearestThreatDist: foe ? dist(this.x, this.y, foe.x, foe.y) : Infinity,
                vision: prof.vision,
                food: res.food,
                foodTarget: Math.max(20, pop * 6),
                materials: (res.wood ?? 0) + (res.stone ?? 0),
                materialTarget: Math.max(40, pop * 8),
                danger: ai.dangerAt ? ai.dangerAt(this.x, this.y, this.isFireImmune()) : 0,
                era,
                personality: this.personality,
                decreeFit: ctx.decreeFit,
                betaSelf: prof.betaSelf,
                mastery: village.rlCulture?.avgMastery ?? 0,
            }, _rlFeat);
            predictMlpPrior(_rlFeat, era, _rlLogits);
            ctx.mlp = _rlLogits;
        }
        return { ctx, threatId: foe ? foe.id : null };
    }

    /**
     * Turns a macro-action into FSM state (spec §4). Work intents (decree / forage / hunt / build /
     * self) steer the next task-board claim in _stateIdle; rest, flee, engage and skirmish act now.
     * Each falls back to the citizen's own habits when it has nothing to act on.
     */
    _rlApply(ai, village, a, obs) {
        const free = this.state === EntityState.IDLE || this.state === EntityState.GATHER || this.state === EntityState.BUILD;
        if (!free) return;
        const foe = obs?.threatId != null ? ai.getEntity(obs.threatId) : null;
        const hpR = this.maxHp > 0 ? this.hp / this.maxHp : 0;
        switch (a) {
            case MacroAction.REST_RECOVER: {
                const canEat = this._carriesFood() || village.resources.food > 0;
                if (this.hunger >= MEAL_HUNGER && canEat) {
                    this._enterRest('eat');
                    this.memory.intent = 'eat';
                    this.memory.intentReason = 'Taking a meal break';
                } else if (hpR < 0.9) {
                    this._enterRest('heal');
                    this.memory.intent = 'heal';
                    this.memory.intentReason = 'Recovering';
                } else {
                    this.rl.evalTimer = Math.min(this.rl.evalTimer, 1);
                }
                return;
            }
            case MacroAction.FLEE_TO_SHELTER:
                if (foe && foe.isAlive()) {
                    this.target = null;
                    this._enterRest('shelter');
                    this.memory.shelterFromId = foe.id;
                    this.memory.intent = 'shelter';
                    this.memory.intentReason = 'Running for shelter';
                }
                return;
            case MacroAction.TACTICAL_SKIRMISH:
                if (foe && foe.isAlive()) {
                    const tower = this._nearestTower(village, 12);
                    if (tower && distToBuilding(this.x, this.y, tower) > 2) {
                        const sp = this._buildingStandPoint(ai, tower);
                        this.state = EntityState.IDLE;
                        this.target = null;
                        this._navigateTo(ai, sp.x, sp.y, 72);
                        this.memory.intent = 'skirmish';
                        this.memory.intentReason = 'Falling back under the towers';
                        this.stateTimer = 2.5;
                        return;
                    }
                }
            // falls through: no tower to fight under → engage
            case MacroAction.ENGAGE_COMBAT:
                // Never straight back at a foe just given up on (unreachable / never hit).
                if (foe && foe.isAlive() && !(this.memory.ignoreThreatTimer > 0 && this.memory.ignoreThreatId === foe.id)) {
                    this.state = EntityState.DEFEND;
                    this.target = { kind: 'entity', entityId: foe.id, x: foe.x, y: foe.y };
                    this.stateTimer = 4;
                    this.memory.intent = 'defend';
                    this.memory.intentReason = 'Standing up to the threat';
                }
                return;
            default:
                // Work intents take effect at the next task-board claim; an idle citizen claims now.
                if (this.state === EntityState.IDLE) this.stateTimer = 0;
        }
    }

    _nearestTower(village, maxD) {
        let best = null;
        let bestD = maxD;
        for (const b of village.buildings) {
            if (!b.constructed || b.ruined || (b.type !== BuildingType.WATCHTOWER && b.type !== BuildingType.TURRET)) continue;
            const d = distToBuilding(this.x, this.y, b);
            if (d < bestD) {
                bestD = d;
                best = b;
            }
        }
        return best;
    }

    _isSkippedTarget(key) {
        return (this.memory?.skipTargets?.get(key) ?? 0) > 0;
    }

    /**
     * Tracks approach progress toward a gather/build target. Returns true (and puts the target on
     * the skip list) when the distance has not shrunk by >= 0.5 tile for ~6 s.
     */
    _approachStalled(dt, key, d) {
        const m = this.memory;
        if (m.progressKey !== key) {
            m.progressKey = key;
            m.progressBest = d;
            m.progressTimer = 0;
            return false;
        }
        if (d <= m.progressBest - 0.5) {
            m.progressBest = d;
            m.progressTimer = 0;
            return false;
        }
        m.progressTimer += dt;
        if (m.progressTimer < 6) return false;
        m.progressKey = null;
        m.progressTimer = 0;
        m.skipTargets.set(key, 20);
        return true;
    }

    _decideCitizen(dt, ai) {
        const village = this.villageId !== null ? ai.getVillage(this.villageId) : null;
        // Insight badges fade for everyone (children and reflex-driven adults never reach _rlTick).
        if (this.rl && this.rl.insightFlash > 0) this.rl.insightFlash = Math.max(0, this.rl.insightFlash - dt);

        // Fire / impact zones first: step off burning ground (firefighters only when standing in it).
        if (this._escapeFire(dt, ai)) return;

        // Plague: the infected keep away from everyone (rest at a hospital / temple or the outskirts).
        if (this.infected && village && this.state !== EntityState.DEFEND && !this.campaignId) {
            if (this.state !== EntityState.REST || this.memory.restReason !== 'quarantine') {
                this.state = EntityState.REST;
                this.memory.restReason = 'quarantine';
                this.memory.intent = 'quarantine';
                this.memory.intentReason = 'Self-quarantine (plague)';
            }
            this._stateRest(dt, ai, village);
            return;
        }

        // Children don't fight, build, or mine — they play safely near parents & study at knowledge sites!
        if (this.isChild()) {
            // ...and run from monsters to the nearest shelter.
            if (village) {
                // Not a monster the child just gave up sheltering from (blocked route): no shelter loop.
                // Nor a sea creature, which cannot follow a child standing on land.
                const ignored = this.memory.ignoreThreatTimer > 0 ? this.memory.ignoreThreatId : null;
                const onLand = !ai.world.getTile(Math.floor(this.x), Math.floor(this.y))?.isWater();
                const danger = ai.findNearestEnemyFor(this, 6, false, (o) =>
                    !o.raceDef.isCivilized && o.id !== ignored && !(onLand && o.isAquatic()));
                if (danger) {
                    if (!(this.state === EntityState.REST && this.memory.restReason === 'shelter')) this._callParents(ai);
                    this._enterRest('shelter');
                    this.memory.shelterFromId = danger.id;
                }
                if (this.state === EntityState.REST && this.memory.restReason === 'shelter') {
                    this._stateRest(dt, ai, village);
                    if (this.state === EntityState.REST) return;
                }
            }
            // ...but a hungry child still goes home to eat like everyone else.
            const childCanEat = this._carriesFood() || (village && village.resources.food > 0);
            if (this.hunger > 70 && childCanEat) {
                this._enterRest('eat');
                this.memory.intent = 'eat';
                this.memory.intentReason = 'Going home to eat';
            }
            if (this.state === EntityState.REST && this.memory.restReason === 'eat') {
                this._stateRest(dt, ai, village);
                if (this.state === EntityState.REST) return;
            }
            // Bedtime for the little ones, a little before their parents.
            if (village && (ai.world.getNightFactor?.() ?? 0) > 0.84 && (this.memory.slept ?? 0) < SLEEP_MAX_SECONDS) {
                this._enterRest('sleep');
                this.memory.intent = 'sleep';
                this.memory.intentReason = 'Sleeping at home';
            } else if ((ai.world.getNightFactor?.() ?? 0) < 0.5) this.memory.slept = 0;
            if (this.state === EntityState.REST && this.memory.restReason === 'sleep') {
                this._stateRest(dt, ai, village);
                if (this.state === EntityState.REST) return;
            }
            this.state = EntityState.IDLE;
            if (this._lifeTick(dt, ai, village)) return;
            const walking = this.path.length > 0;
            this._followPath(dt, ai);
            if (walking && this.path.length === 0) this._lifeArrive(ai, village);
            if (this.stateTimer <= 0 && !this._tripOn()) {
                if (village && (this.memory.socialRest ?? 0) <= 0 && simRandom() < 0.6 && this._isSociable() && this._startTag(ai)) return;
                const school = village?.buildings.find((b) =>
                    b.constructed && (b.type === BuildingType.CAMPFIRE || b.type === BuildingType.LIBRARY || b.type === BuildingType.ACADEMY)
                );
                if (school && simRandom() < 0.65) {
                    const door = buildingDoorPoint(school);
                    this._walkTo(ai, door.x, door.y);
                    this.memory.intent = 'study';
                    this.memory.intentReason = 'Learning';
                    this.gainSkillXp(2);
                } else {
                    this._pickRandomStep(ai, village ? village.centerX + 0.5 : this.x, village ? village.centerY + 0.5 : this.y, 4);
                    this.memory.intent = 'play';
                    this.memory.intentReason = 'Playing';
                }
                this.stateTimer = 2.4 + simRandom() * 1.8;
            }
            return;
        }

        // civ-intel T6: the mind window (loyalty, bonds, goal, emigration, protest), then a parent's
        // run to fetch a child from a monster.
        if (this.mind && village) {
            this._mindTick(dt, ai, village);
            if (this.villageId !== village.id) return; // emigrated this tick
        }
        if (this.memory.escortChildId != null && this._escortTick(dt, ai, village)) return;

        // Morale Rout: broken troops flee back toward home for a few seconds before regrouping!
        if (this.routedTimer > 0 && village) {
            this.state = EntityState.REST;
            this.memory.restReason = 'routed';
            this.memory.intent = 'routed';
            this.memory.intentReason = 'Routing from battle';
            this._moveToward(dt, ai, village.centerX + 0.5, village.centerY + 0.5);
            return;
        }

        // Self-preservation influenced by NPC personality (brave/berserker never flee, coward flees early!)
        const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
        const camp = ai?.getCampaign?.(this.campaignId);
        const moraleFloor = camp?.tactic?.moraleFloor ?? 0;
        if (moraleFloor > 0 && this.memory && (this.memory.morale ?? 75) < moraleFloor) {
            this.memory.morale = moraleFloor;
        }
        const isCombatant = this.role === 'soldier' || this.role === 'leader' || this.isMilitia;
        if (isCombatant && !pDef?.noFlee && moraleFloor === 0 && (this.memory?.morale ?? 75) < 18 && village) {
            this.routedTimer = 4.2;
            this.target = null;
            this.state = EntityState.REST;
            this.memory.restReason = 'routed';
            this.memory.intent = 'routed';
            this.memory.intentReason = 'Morale broken!';
            return;
        }

        // Active campaign soldiers carry Field Rations (never abort a 50-tile invasion to walk home for dinner!)
        const inActiveAssault = Boolean(camp && (camp.phase === 'assaulting' || camp.phase === 'marching' || camp.phase === 'staging'));
        if (inActiveAssault && this.hunger > 50) {
            this.hunger = 50;
            if (this.memory) this.memory.fatigue = Math.min(45, this.memory.fatigue ?? 0);
        }

        const canEatNow = this._carriesFood() || (village && village.resources.food > 0);
        // A starving soldier off the front line (not mid-assault) eats before picking a new fight.
        const starving = this.hunger >= SOLDIER_EAT_HUNGER && canEatNow && !inActiveAssault && village;
        const era = village?.techLevel ?? 1;
        const cog = profileFor(era);
        // revo_v29: how early a civilian breaks off depends on the era (T1 holds on too long).
        const fleeRatio = pDef?.noFlee ? 0 : (pDef?.fleeHpRatio ?? (!isCombatant ? cog.fleeHp : 0));
        let seenThreat = null;
        // Retreat hysteresis: a unit fleeing or falling back to heal keeps going until it has regained
        // RETREAT_RECOVER_MARGIN above the threshold that sent it, instead of turning back into the
        // fight at the first hit point regained (the old flee <-> defend flip-flop).
        const restReason = this.state === EntityState.REST ? this.memory.restReason : null;
        const retreating = (restReason === 'flee' || restReason === 'heal') && !inActiveAssault && Boolean(village);
        const recoverRatio = Math.min(0.95, Math.max(fleeRatio, isCombatant ? SOLDIER_RETREAT_HP : 0) + RETREAT_RECOVER_MARGIN);
        const recovering = retreating && this.hp < this.maxHp * recoverRatio;
        if (fleeRatio > 0 && (this.hp < this.maxHp * fleeRatio || (recovering && restReason === 'flee')) && village) {
            this._enterRest('flee');
        } else if (this.state === EntityState.REST && this.memory.restReason === 'shelter' && village) {
            // Sheltering from a monster: stay inside until it is gone (see _stateRest).
        } else {
            // revo_v29: a civilian sees as far as its era allows; once the village has raised the alarm
            // everyone knows of the danger at the old 5.5 tiles at least.
            const alarm = Boolean(village && (village.monsterThreatIds?.size > 0 || village.blackboard?.underAttack || village.activeDefense));
            const detectRange = (isCombatant ? 9.5 : Math.max(cog.vision, alarm ? 5.5 : 0)) + (pDef?.detectBonus ?? 0);
            const hasBuildingTarget = this.state === EntityState.DEFEND && this.target?.kind === 'building';
            const hasHuntTarget = this.state === EntityState.DEFEND && this.target?.kind === 'hunt';
            // Only react to threats we can actually reach (no fighting a kraken out in deep water)
            // and not to one we recently gave up on.
            const ignoredId = this.memory.ignoreThreatTimer > 0 ? this.memory.ignoreThreatId : null;
            const ignoredRace = this.memory.ignoreThreatTimer > 0 ? this.memory.ignoreThreatRace : null;
            const fireImmune = this.isFireImmune();
            const sail = this.canSail(ai);
            const reach = this.getAttackRange(ai);
            let threat = ai.findNearestEnemyFor(this, detectRange, inActiveAssault, (o, d) =>
                o.id !== ignoredId && !this._letBeastGo(o, d, reach, ignoredRace) &&
                (d <= reach || isTileWalkable(ai.world, Math.floor(o.x), Math.floor(o.y), fireImmune, sail))
            );
            const threatD = threat ? dist(this.x, this.y, threat.x, threat.y) : Infinity;
            seenThreat = threat;
            // Monsters are weighed up before anyone charges in: civilians run for shelter from what
            // they cannot beat, soldiers hold back until the odds (or the village's call) favour them.
            if (threat && !threat.raceDef.isCivilized && !inActiveAssault && !hasHuntTarget && village) {
                const verdict = this._assessMonster(ai, village, threat, isCombatant, pDef);
                if (verdict === 'flee') {
                    if (this.state === EntityState.DEFEND) this.target = null;
                    this._enterRest('shelter');
                    this.memory.shelterFromId = threat.id;
                    this.memory.intent = 'shelter';
                    this.memory.intentReason = 'Fleeing to shelter';
                    threat = null;
                } else if (verdict === 'hold') {
                    if (this.state === EntityState.DEFEND && this.target?.entityId === threat.id) this._regroupOrStandDown(village, true, 0);
                    this.memory.holdFromId = threat.id;
                    threat = null;
                }
            }
            if (threat && starving && threatD > 3) threat = null;
            // A wounded unit on its way to heal only strikes back at a foe already on it.
            if (threat && recovering && threatD > this.getReachTo(threat, ai) + 0.8) threat = null;
            if (threat && !hasHuntTarget && (!hasBuildingTarget || (threatD < 3.2 && this.unitClass !== CombatClass.SIEGE))) {
                this.state = EntityState.DEFEND;
                this.target = { kind: 'entity', entityId: threat.id, x: threat.x, y: threat.y, beast: !threat.raceDef.isCivilized };
            } else if (this.state === EntityState.DEFEND && !hasBuildingTarget && !hasHuntTarget && (!this.target || this.stateTimer <= 0)) {
                this._regroupOrStandDown(village, this.target?.kind === 'entity' && this.target.beast);
            }
        }

        // Wounded soldier tactical retreat to Hospital ONLY when not mid-assault (preserves army cohesion!)
        if (this.role === 'soldier' && !pDef?.noFlee && !inActiveAssault && this.hp < this.maxHp * SOLDIER_RETREAT_HP && village) {
            this._enterRest('heal');
            this.memory.intent = 'heal';
            this.memory.intentReason = 'Retreating to heal';
        }

        // Anti-Clumping Idle Crowd Breaker: if >= 4 peaceful citizens huddle within 1.6 tiles for > 2s, disperse!
        const asleep = this.state === EntityState.REST && this.memory.restReason === 'sleep';
        if (this.state !== EntityState.DEFEND && !asleep && !this.memory.act && !this.memory.indoors && village && !village.isAtWar()) {
            if (this._isSpotCrowded(ai, this.x, this.y, 4)) {
                this.crowdTimer += dt;
                if (this.crowdTimer >= 2.0) {
                    this.crowdTimer = 0;
                    if (this._chooseFreeWillActivity(ai, village)) {
                        this.state = EntityState.IDLE;
                    }
                }
            } else {
                this.crowdTimer = Math.max(0, this.crowdTimer - dt * 1.5);
            }
        }

        // Staggered Night Rest Rhythm: individuals head home at different hours only when actually tired (prevents mass stampede!)
        const nightFactor = ai.world?.getNightFactor?.() ?? 0;
        const personalDusk = 0.88 + (this.id % 5) * 0.02;
        const m = this.memory;
        if (nightFactor < 0.5) m.slept = 0; // a new day
        const bedtime = nightFactor > personalDusk && m.fatigue > BED_FATIGUE && (m.slept ?? 0) < SLEEP_MAX_SECONDS;
        const isOffShift = !isCombatant || (!village?.isAtWar() && this.id % 2 === 0);
        // Critically hungry citizens eat before turning in (the eat branch below takes over).
        const mustEatFirst = this.hunger >= CRITICAL_HUNGER && canEatNow;
        const sheltering = this.state === EntityState.REST && this.memory.restReason === 'shelter';
        if (this.state !== EntityState.DEFEND && village && isOffShift && !mustEatFirst && !sheltering && (bedtime || m.fatigue > EXHAUSTED)) {
            this.state = EntityState.REST;
            this.memory.restReason = 'sleep';
            this.memory.intent = 'sleep';
            this.memory.intentReason = 'Resting at home';
        }
        // If hungry or badly injured, prioritize REST / EAT (unless village food is empty -> go forage instead!)
        const canEatAtHome = canEatNow;
        // Starving non-combatants abandon a fight to go eat; so do soldiers that are not trading blows
        // right now (no foe within reach) and not storming a city on field rations.
        const mayLeaveDefend = this.state !== EntityState.DEFEND ||
            (!isCombatant && this.hunger >= 90) ||
            (starving && !this._inImmediateCombat(ai));
        // revo_v29: civilians go home to heal at their era's threshold (a T1 worker toils on to 22%).
        const healRatio = isCombatant ? 0.42 : Math.min(0.42, cog.fleeHp);
        // Far from home (an army whose campaign is over) they turn back in time to arrive before they starve.
        const mealAt = !village || camp ? HOMEWARD_HUNGER : Math.max(HOMEWARD_HUNGER_AFAR, Math.min(HOMEWARD_HUNGER,
            90 - HUNGER_PER_TILE * dist(this.x, this.y, village.centerX + 0.5, village.centerY + 0.5)));
        if (mayLeaveDefend && ((this.hunger > mealAt && canEatAtHome) || (this.hp < this.maxHp * healRatio && !inActiveAssault && village))) {
            if (this.state === EntityState.DEFEND) this.target = null;
            this._enterRest(this.hunger > mealAt && canEatAtHome ? 'eat' : 'heal');
        } else if (mayLeaveDefend && this.hunger > 72 && !canEatAtHome && village && !isCombatant) {
            // Village pantry is empty -> immediately go forage food instead of huddling in REST!
            this.state = EntityState.GATHER;
            this.target = null;
            this.memory.intent = 'emergency_forage';
            this.memory.intentReason = 'Foraging food (pantry empty)';
        }

        this._rlTick(dt, ai, village, isCombatant, seenThreat);

        switch (this.state) {
            case EntityState.DEFEND:
                this._stateDefend(dt, ai);
                break;
            case EntityState.REST:
                this._stateRest(dt, ai, village);
                break;
            case EntityState.BUILD:
                this._stateBuild(dt, ai, village);
                break;
            case EntityState.GATHER:
                this._stateGather(dt, ai, village);
                break;
            case EntityState.IDLE:
            default:
                this._stateIdle(dt, ai, village);
                break;
        }
    }

    /**
     * Fire / impact-zone escape: a citizen standing on a burning tile, or (unless firefighting) in a
     * spot whose danger score (AISystem.dangerAt: burning neighbours, god-power zones) reaches 3,
     * steps to the safest walkable tile within 3 tiles. Returns true when it moved this update.
     */
    _escapeFire(dt, ai) {
        if (this.isFireImmune() || this.onVesselId != null) return false;
        const w = ai.world;
        if (w.burningTiles.size === 0 && ai.dangerZones.length === 0) return false;
        const here = w.getTile(Math.floor(this.x), Math.floor(this.y));
        const onFire = Boolean(here?.isBurning);
        if (!onFire) {
            if (this.memory.session?.kind === 'firefight' || this.state === EntityState.DEFEND) return false;
            if (ai.dangerAt(this.x, this.y, false) < 3) return false;
        }
        const cx = Math.floor(this.x);
        const cy = Math.floor(this.y);
        const sail = this.canSail(ai);
        let best = null;
        let bestScore = Infinity;
        for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
                if (dx === 0 && dy === 0) continue;
                const tx = cx + dx;
                const ty = cy + dy;
                if (!isTileWalkable(w, tx, ty, false, sail) || w.getTile(tx, ty).isBurning) continue;
                const score = ai.dangerAt(tx + 0.5, ty + 0.5, false) * 3 + Math.hypot(dx, dy);
                if (score < bestScore) {
                    bestScore = score;
                    best = { x: tx + 0.5, y: ty + 0.5 };
                }
            }
        }
        if (!best) return false;
        if (this.state !== EntityState.IDLE) {
            this.state = EntityState.IDLE;
            this.target = null;
        }
        this.memory.intent = 'flee_fire';
        this.memory.intentReason = 'Escaping fire';
        this.path = [best];
        this.pathGoal = null;
        this._followPath(dt, ai);
        this.stateTimer = Math.max(this.stateTimer, 0.5);
        return true;
    }

    /** True while trading blows: the DEFEND foe is within reach (+1.5 tiles) or any foe is within 2.5 tiles. */
    _inImmediateCombat(ai) {
        if (this.state !== EntityState.DEFEND) return false;
        const foe = this.target?.entityId != null ? ai.getEntity(this.target.entityId) : null;
        if (foe && foe.isAlive() && this.target.kind === 'entity' && dist(this.x, this.y, foe.x, foe.y) <= this.getReachTo(foe, ai) + 1.5) return true;
        return Boolean(ai.findNearestEnemyFor(this, 2.5));
    }

    /**
     * Fighting power at hand against monster `m`: own power, village soldiers / militia / leader within
     * `r` tiles of the monster and, for civilians, adult neighbours within 3 tiles who would join in.
     */
    _localAllyPower(ai, m, r = 9) {
        let pow = this._combatPower();
        ai._forEntitiesInRadius(m.x, m.y, Math.max(r, dist(this.x, this.y, m.x, m.y) + 3), (o) => {
            if (o.id === this.id || !o.isAlive() || o.villageId !== this.villageId || o.isChild() || o.onVesselId != null) return;
            const combatant = o.role === 'soldier' || o.role === 'leader' || o.isMilitia;
            if (combatant ? dist(o.x, o.y, m.x, m.y) <= r : dist(o.x, o.y, this.x, this.y) <= 3) pow += o._combatPower();
        });
        return pow;
    }

    /**
     * A beast this unit lets go instead of taking it on (`d` its distance, `reach` this unit's): one
     * that is not after anyone and stands out of reach, when it is a prowler heading back to the wild
     * at dawn, or one of a pack this unit just gave up chasing (`ignoredRace`, for the ignore timer).
     * Chasing a fleeing pack wolf by wolf made defenders flip defend <-> idle every few seconds.
     */
    _letBeastGo(o, d, reach, ignoredRace) {
        if (o.raceDef.isCivilized || o.combatTargetId != null || d <= reach + 1) return false;
        return Boolean(o.prowlLeaving) || (ignoredRace != null && o.race === ignoredRace);
    }

    /**
     * Ends a DEFEND whose foe is gone, out of sight, given up or not to be fought. A combatant at home
     * (not marching) that was fighting a beast (`lostBeast`) regroups: it stays on guard
     * BEAST_REGROUP_SECONDS falling back toward the village core, and the next beast in sight takes up
     * the fight without standing down. Anyone else goes idle (`idleTimer`: its new state timer, null
     * to keep it).
     */
    _regroupOrStandDown(village, lostBeast, idleTimer = null) {
        const combatant = this.role === 'soldier' || this.role === 'leader' || this.isMilitia;
        if (lostBeast && combatant && village && this.campaignId == null) {
            this.state = EntityState.DEFEND;
            this.target = { kind: 'regroup', x: village.centerX + 0.5, y: village.centerY + 0.5 };
            this.stateTimer = BEAST_REGROUP_SECONDS;
            return;
        }
        this.state = EntityState.IDLE;
        this.target = null;
        if (idleTimer != null) this.stateTimer = idleTimer;
    }

    /**
     * Threat assessment against a monster (any hostile non-citizen): 'fight', 'flee' (to shelter) or
     * 'hold' (soldiers: do not charge alone, regroup). Weighs the monster pack's power (bosses count
     * BOSS_THREAT_MULT times) against the help at hand. Soldiers also fight when the village has
     * committed to this monster (militia raised, see AISystem defence) or it is already on them.
     */
    _assessMonster(ai, village, m, isCombatant, pDef) {
        // A sea creature cannot follow anyone onto dry land: civilians on land just keep clear of it.
        if (!isCombatant && m.habitat === HABITAT.AQUATIC) {
            const here = ai.world.getTile(Math.floor(this.x), Math.floor(this.y));
            if (here && !here.isWater()) return 'hold';
        }
        const threatPow = ai.monsterThreatPower(m);
        const onMe = m.combatTargetId === this.id && dist(this.x, this.y, m.x, m.y) <= m.getReachTo(this, ai) + 0.8;
        // Hysteresis: one already fighting this beast holds on while the odds stay above
        // FIGHT_ODDS_HYSTERESIS of what it takes to engage it (allies stepping in and out of range
        // made the verdict flip between fight and hold / flee every few updates).
        // Engaged: fighting this beast or one of its pack (same race, close to it).
        const cur = this.state === EntityState.DEFEND && this.target?.kind === 'entity' ? ai.getEntity(this.target.entityId) : null;
        const engaged = Boolean(cur && cur.isAlive() && (cur.id === m.id || (cur.race === m.race && dist(cur.x, cur.y, m.x, m.y) <= 6)));
        const keep = engaged ? FIGHT_ODDS_HYSTERESIS : 1;
        if (isCombatant) {
            if (pDef?.noFlee || onMe || village.monsterEngageIds?.has(m.id)) return 'fight';
            return this._localAllyPower(ai, m, 9) >= threatPow * SOLDIER_FIGHT_ODDS * keep ? 'fight' : 'hold';
        }
        // revo_v29: a T1 civilian may underrate the beast (see _perceivedThreatPower).
        const seenPow = this._perceivedThreatPower(ai, village, m);
        if (pDef?.noFlee && seenPow <= this._combatPower() * 2) return 'fight';
        return this._localAllyPower(ai, m, 8) >= seenPow * CIVILIAN_FIGHT_ODDS * keep ? 'fight' : 'flee';
    }

    /**
     * Shelter (house, keep, temple, barracks, hall) from the monster being fled. From a boss (a lair
     * monster: dragons and the like burn or smash what they stand by) the one farthest from it and
     * close to this unit, never within 4 tiles of it. From any other beast the one this unit reaches
     * first: the nearest it wins the race to, else the one it loses by the least; once inside (the
     * shelter timer runs) it stays put, however close the beast prowls, since nothing reaches it
     * there. (Shunning every shelter a wolf came within 4 tiles of sent children past the hall they
     * stood by toward farther houses, and the pack caught them on the way.)
     */
    _pickShelter(ai, village) {
        const foe = this.memory.shelterFromId != null ? ai.getEntity(this.memory.shelterFromId) : null;
        const ok = (b) => b.constructed && !b.ruined &&
            (b.type === BuildingType.HOUSE || b.type === BuildingType.KEEP || b.type === BuildingType.TEMPLE ||
             b.type === BuildingType.TOWN_HALL || b.type === BuildingType.BARRACKS);
        // No shelter next to flames (a fire-breather sets the town alight around it).
        const burning = (b) => {
            const c = buildingCenter(b);
            return ai.world.burningTiles.size > 0 && ai.dangerAt(c.x, c.y, false, false) > 0;
        };
        const cached = this.memory.shelterId != null ? village.buildings.find((b) => b.id === this.memory.shelterId) : null;
        let best = null;
        let bestScore = -Infinity;
        if (foe && raceBehavior(foe.race).lairRadius > 0) {
            if (cached && ok(cached) && !burning(cached) && distToBuilding(foe.x, foe.y, cached) > 4) return cached;
            for (const b of village.buildings) {
                if (!ok(b) || burning(b)) continue;
                const c = buildingCenter(b);
                const dFoe = dist(c.x, c.y, foe.x, foe.y);
                if (dFoe < 4) continue;
                const score = dFoe - 0.6 * dist(c.x, c.y, this.x, this.y);
                if (score > bestScore) {
                    bestScore = score;
                    best = b;
                }
            }
            this.memory.shelterId = best ? best.id : null;
            return best;
        }
        const mySpeed = Math.max(0.2, this.getSpeed(ai));
        const foeSpeed = foe ? Math.max(0.2, foe.getSpeed(ai)) : 1;
        /** Seconds this unit arrives ahead of the foe (Infinity with no foe). */
        const lead = (b) => (foe ? distToBuilding(foe.x, foe.y, b) / foeSpeed - distToBuilding(this.x, this.y, b) / mySpeed : Infinity);
        if (cached && ok(cached) && !burning(cached) && (this.shelterTimer > 0 || lead(cached) > SHELTER_LEAD_SECONDS)) return cached;
        for (const b of village.buildings) {
            if (!ok(b) || burning(b)) continue;
            const l = lead(b);
            // Any shelter won by a safe margin beats every lost race; among them the nearest wins.
            const score = l > SHELTER_LEAD_SECONDS ? 1e6 - distToBuilding(this.x, this.y, b) : l;
            if (score > bestScore) {
                bestScore = score;
                best = b;
            }
        }
        this.memory.shelterId = best ? best.id : null;
        return best;
    }

    /** Isolation spot on the town outskirts (per citizen, spread by id) for self-quarantine. */
    _quarantineSpot(ai, village) {
        const q = this.memory.quarantineSpot;
        if (q) return q;
        const w = ai.world;
        const urbanR = village.getUrbanRadius();
        const ang = (this.id * 2.39996) % (Math.PI * 2);
        for (const r of [urbanR * 0.6 + 2, urbanR * 0.8 + 3, urbanR * 0.45, 5]) {
            let p = this._clampToMap(ai, village.centerX + 0.5 + Math.cos(ang) * r, village.centerY + 0.5 + Math.sin(ang) * r, 1.5);
            if (!isTileWalkable(w, Math.floor(p.x), Math.floor(p.y), this.isFireImmune(), false)) p = this._nearestWalkable(ai, p.x, p.y, 2);
            if (p && !w.getTile(Math.floor(p.x), Math.floor(p.y))?.isBurning) {
                this.memory.quarantineSpot = p;
                return p;
            }
        }
        return { x: this.x, y: this.y };
    }

    /** Research multiplier of this student at `site`: profession, personality, trait, skill and the site. */
    _studyMult(site) {
        const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
        let m = this.profession === 'scholar' ? 1.5 : 1;
        m *= 1 + 0.2 * (pDef?.wisdomBonus ?? 0);
        m *= pDef?.gatherMult ?? 1;
        if (this.traits.includes('wise')) m *= TRAIT_DEFS.wise?.workMult ?? 1.3;
        m *= 1 + 0.1 * ((this.skillLevel ?? 1) - 1);
        return m * (STUDY_SITE_MULT[site?.type] ?? 1);
    }

    /** Healing multiplier: personality healMult (kind), the healer profession and skill. */
    _healMult() {
        const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
        return (pDef?.healMult ?? 1) * (this.profession === 'healer' ? 1.4 : 1) * (1 + 0.08 * ((this.skillLevel ?? 1) - 1));
    }

    /** Gather multiplier from personality (diligent / lazy) and the wise trait. */
    _gatherMult() {
        const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
        return (pDef?.gatherMult ?? 1) * (this.traits.includes('wise') ? (TRAIT_DEFS.wise?.workMult ?? 1.3) : 1);
    }

    /**
     * Construction multiplier: personality buildMult (diligent / lazy), the wise trait and the
     * ruler's era modifier (golden age builds faster, a crisis slower).
     */
    _buildMult(village) {
        const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
        const wise = this.traits.includes('wise') ? (TRAIT_DEFS.wise?.workMult ?? 1.3) : 1;
        const ruler = village?.getRulerModifiers ? village.getRulerModifiers().buildMult : 1;
        return (pDef?.buildMult ?? 1) * wise * ruler;
    }

    /** Most urgent patient of this village within `r` tiles: infected first, then the most wounded (< 60% HP). */
    _findPatient(ai, r = 9) {
        let best = null;
        let bestScore = Infinity;
        ai._forEntitiesInRadius(this.x, this.y, r, (o) => {
            if (o.id === this.id || !o.isAlive() || o.villageId !== this.villageId || o.onVesselId != null) return;
            if (!o.infected && (o.hp >= o.maxHp * 0.6 || o.state === EntityState.DEFEND)) return;
            const score = (o.infected ? 0 : 1) + o.hp / o.maxHp + dist(this.x, this.y, o.x, o.y) * 0.02;
            if (score < bestScore) {
                bestScore = score;
                best = o;
            }
        });
        return best;
    }

    /** Starts a task-board work session (study / heal / firefight) and runs its first step. */
    _startSession(dt, ai, village, job) {
        const w = ai.world;
        const sess = { kind: job.kind, x: job.x, y: job.y, buildingId: job.buildingId ?? null, targetEntityId: job.targetEntityId ?? null, time: 0, work: 0 };
        if (job.kind === 'study') {
            sess.length = 5;
            this.memory.intentReason = 'Studying';
        } else if (job.kind === 'smith') {
            sess.length = SMITH_SESSION_SECONDS;
            this.memory.intentReason = 'Smithing';
        } else if (job.kind === 'heal') {
            this.memory.intentReason = 'Healing the sick';
        } else {
            // Water within 8 tiles of the fire (or a well in town): buckets douse the flames around the
            // target too; otherwise the fire is beaten out one tile at a time.
            let water = village.buildings.some((b) => b.constructed && !b.ruined && (b.type === BuildingType.WELL || b.type === BuildingType.AQUEDUCT));
            const fx = Math.floor(job.x);
            const fy = Math.floor(job.y);
            for (let dy = -8; dy <= 8 && !water; dy++) {
                for (let dx = -8; dx <= 8 && !water; dx++) {
                    if (w.getTile(fx + dx, fy + dy)?.isWater()) water = true;
                }
            }
            sess.water = water;
            this.memory.intentReason = water ? 'Carrying water to the fire' : 'Beating out the fire';
        }
        this.memory.session = sess;
        this.memory.intent = job.kind;
        this.state = EntityState.IDLE;
        this.target = null;
        this.stateTimer = 0;
        this._runSession(dt, ai, village);
    }

    /** Runs the current work session; true while it continues (the IDLE planner waits), false once over. */
    _runSession(dt, ai, village) {
        const sess = this.memory.session;
        if (!sess) return false;
        sess.time += dt;
        this.memory.intent = sess.kind;
        if (this.memory.act && (this.memory.act.left -= dt) <= 0) this.memory.act = null; // a pose at work
        let going = false;
        if (sess.time <= 30) {
            if (sess.kind === 'study') going = this._sessionStudy(dt, ai, village, sess);
            else if (sess.kind === 'heal') going = this._sessionHeal(dt, ai, village, sess);
            else if (sess.kind === 'firefight') going = this._sessionFirefight(dt, ai, village, sess);
            else if (sess.kind === 'smith') going = this._sessionSmith(dt, ai, village, sess);
        }
        if (!going) {
            this.memory.session = null;
            this.memory.act = null;
            this.stateTimer = 0;
        }
        return going;
    }

    /**
     * A session's site this unit cannot get to (no progress for SESSION_STALL_SECONDS on the way):
     * the session ends and the job's tile is skipped for a while, so the task board offers another
     * (the same blocked school claimed again and again kept a unit walking on the spot).
     */
    _sessionSiteStalled(sess) {
        if ((this.memory.noProgress ?? 0) < SESSION_STALL_SECONDS) return false;
        this.memory.skipTargets.set(`t:${Math.floor(sess.x)},${Math.floor(sess.y)}`, 20);
        return true;
    }

    _sessionStudy(dt, ai, village, sess) {
        const site = village.buildings.find((b) => b.id === sess.buildingId && b.constructed && !b.ruined);
        if (!site) return false;
        if (distToBuilding(this.x, this.y, site) > 2.2) {
            if (sess.time > 18 || this._sessionSiteStalled(sess)) return false;
            const seat = buildingRingPoint(site, (this.id * 1.91) % (Math.PI * 2), 0.4);
            this._moveToward(dt, ai, seat.x, seat.y);
            return true;
        }
        if (this.rl) this.rl.studied = true;
        if (!this.memory.act && this.path.length === 0) {
            const c = buildingCenter(site);
            this._pose('study', 'sit', 3, simRandom() < 0.4 ? (simRandom() < 0.7 ? 'book' : 'ask') : null, c);
        }
        sess.work += dt;
        village.addTech(STUDY_RATE * this._studyMult(site) * dt, ai.world);
        this.gainXp(dt);
        if (sess.work >= sess.length) {
            const pDef = this.personality ? PERSONALITY_DEFS[this.personality] : null;
            if (!sess.extended && pDef?.studyChance && simRandom() < pDef.studyChance) {
                sess.extended = true;
                sess.length += 4;
                return true;
            }
            if (this.goal) this._goalAct('study');
            this.gainSkillXp(4);
            return false;
        }
        return true;
    }

    /**
     * Smithing at a smithy / foundry: every SMITH_SECONDS_PER_BAR of work turns one bar of spare
     * iron into a worked good (gold) and adds a little craft knowledge. Ends when the iron runs low.
     */
    _sessionSmith(dt, ai, village, sess) {
        const forge = village.buildings.find((b) => b.id === sess.buildingId && b.constructed && !b.ruined);
        if (!forge) return false;
        if (distToBuilding(this.x, this.y, forge) > 1.8) {
            if (sess.time > 18 || this._sessionSiteStalled(sess)) return false;
            const sp = this._buildingStandPoint(ai, forge);
            this._moveToward(dt, ai, sp.x, sp.y);
            return true;
        }
        // Never smith the iron the next era gate is still short of.
        if ((village.resources.iron || 0) < 1 || village.getGateNeeds?.(ai.aiTick).short.iron) return false;
        const m = this._gatherMult() * (this.raceDef.gatherSpeed || 1) * (1 + 0.1 * ((this.skillLevel ?? 1) - 1));
        sess.work += dt * m;
        sess.atForge = (sess.atForge ?? 0) + dt;
        village.addTech(STUDY_RATE * 0.5 * dt, ai.world);
        this.gainXp(dt);
        if (sess.work >= SMITH_SECONDS_PER_BAR) {
            sess.work -= SMITH_SECONDS_PER_BAR;
            sess.bars = (sess.bars ?? 0) + 1;
            village.resources.iron -= 1;
            village.resources.gold = (village.resources.gold || 0) + 1;
            if (this.goal) this._goalAct('smith');
        }
        if (sess.atForge >= sess.length) {
            this.gainSkillXp(4);
            return false;
        }
        return true;
    }

    _sessionHeal(dt, ai, village, sess) {
        let p = sess.targetEntityId != null ? ai.getEntity(sess.targetEntityId) : null;
        const needsCare = (o) => o && o.isAlive() && o.villageId === this.villageId && o.onVesselId == null && (o.infected || o.hp < o.maxHp * 0.92);
        if (!needsCare(p)) {
            p = this._findPatient(ai, 9);
            if (!p) {
                // Standing post at a temple / hospital: wait there a little for patients.
                const post = sess.buildingId != null ? village.buildings.find((b) => b.id === sess.buildingId && b.constructed && !b.ruined) : null;
                if (!post || sess.time > 8) return false;
                if (distToBuilding(this.x, this.y, post) > 1.8) {
                    const sp = this._buildingStandPoint(ai, post);
                    this._moveToward(dt, ai, sp.x, sp.y);
                }
                return true;
            }
            sess.targetEntityId = p.id;
        }
        if (dist(this.x, this.y, p.x, p.y) > 1.4) {
            if (sess.time > 25) return false;
            this._moveToward(dt, ai, p.x, p.y);
            return true;
        }
        const hm = this._healMult();
        p.hp = Math.min(p.maxHp, p.hp + HEAL_RATE * hm * dt);
        if (p.infected) {
            sess.cure = (sess.cure ?? 0) + dt * hm;
            if (sess.cure >= CURE_SECONDS) {
                sess.cure = 0;
                const herb = (village.resources.herb ?? 0) >= 1;
                if (herb) village.resources.herb -= 1;
                if (herb || simRandom() < CURE_CHANCE_NO_HERB * hm) {
                    p.infected = false;
                    this.gainSkillXp(6);
                    ai.vfx?.spawnBurst?.(p.x * ai.world.tileSize, p.y * ai.world.tileSize - 6, 4, { color: '#b8f2a0', minSpeed: 4, maxSpeed: 12, size: 1.5, life: 0.6, gravity: -14 });
                }
            }
        }
        this.gainXp(dt);
        return p.infected || p.hp < p.maxHp * 0.92;
    }

    _sessionFirefight(dt, ai, village, sess) {
        const w = ai.world;
        let t = w.getTile(Math.floor(sess.x), Math.floor(sess.y));
        if (!t?.isBurning) {
            // This patch is out: take the nearest burning tile within 3 tiles of it.
            t = null;
            let bd = Infinity;
            const fx = Math.floor(sess.x);
            const fy = Math.floor(sess.y);
            for (let dy = -3; dy <= 3; dy++) {
                for (let dx = -3; dx <= 3; dx++) {
                    const c = w.getTile(fx + dx, fy + dy);
                    if (!c?.isBurning) continue;
                    const dd = Math.hypot(c.x + 0.5 - this.x, c.y + 0.5 - this.y);
                    if (dd < bd) {
                        bd = dd;
                        t = c;
                    }
                }
            }
            if (!t) return false;
            sess.x = t.x + 0.5;
            sess.y = t.y + 0.5;
            sess.stand = null;
        }
        if (dist(this.x, this.y, t.x + 0.5, t.y + 0.5) <= 1.6) {
            sess.cool = (sess.cool ?? 0) - dt;
            if (sess.cool <= 0) {
                w.extinguishTile(t);
                sess.work++;
                if (sess.water) {
                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) {
                            const n = w.getTile(t.x + dx, t.y + dy);
                            if (n?.isBurning) w.extinguishTile(n);
                        }
                    }
                }
                sess.cool = sess.water ? 0.4 : 0.8;
                this.gainXp(2);
                ai.vfx?.spawnBurst?.((t.x + 0.5) * w.tileSize, (t.y + 0.5) * w.tileSize - 4, 3, { color: '#caf0f8', minSpeed: 6, maxSpeed: 16, size: 1.5, life: 0.5, gravity: -18 });
            }
            return true;
        }
        if (sess.time > 20) return false;
        // Approach from a tile next to the fire that is not burning itself.
        const st = sess.stand ? w.getTile(Math.floor(sess.stand.x), Math.floor(sess.stand.y)) : null;
        if (!st || st.isBurning) {
            sess.stand = null;
            let bd = Infinity;
            const sail = this.canSail(ai);
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const n = w.getTile(t.x + dx, t.y + dy);
                    if (!n || n.isBurning || !isTileWalkable(w, n.x, n.y, false, sail)) continue;
                    const dd = Math.hypot(n.x + 0.5 - this.x, n.y + 0.5 - this.y);
                    if (dd < bd) {
                        bd = dd;
                        sess.stand = { x: n.x + 0.5, y: n.y + 0.5 };
                    }
                }
            }
            if (!sess.stand) return false; // surrounded by flames: someone else takes it from another side
        }
        this._moveToward(dt, ai, sess.stand.x, sess.stand.y);
        return true;
    }

    _stateIdle(dt, ai, village) {
        if (this.memory.session && village && this._runSession(dt, ai, village)) return;
        if (this.memory.act && this._lifeTick(dt, ai, village)) return;
        const walking = this.path.length > 0;
        this._followPath(dt, ai);
        if (walking && this.path.length === 0) this._lifeArrive(ai, village);

        if (this.stateTimer > 0) return;
        // A stroll or a patrol nearly done is finished, not dropped halfway for the next idea.
        if (village && this.campaignId == null && !village.isAtWar() && village.activeDecree !== 'crisis_defense' && this._tripOn()) return;
        if (village && this._lifeChoose(ai, village)) return;

        if (!village) {
            this._pickRandomStep(ai, this.x, this.y, 4);
            this.stateTimer = 1.5 + simRandom() * 1.5;
            return;
        }

        // Contextual Role-Based Utility AI (v26.0 Dispersed Evacuation — NO Town Hall black hole!):
        // -1. Crisis Defense: non-militia workers evacuate AWAY from invaders into uncrowded shelters (max 3/building)
        if (village.activeDecree === 'crisis_defense' && this.role === 'worker' && !this.isMilitia) {
            // Field Engineer: builders repair damaged defensive towers/walls during siege!
            if (this.profession === 'builder') {
                const dmgDef = village.buildings.find((b) =>
                    b.constructed && !b.ruined && b.hp < b.maxHp * 0.85 &&
                    (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET || b.type === BuildingType.WALL || b.type === BuildingType.TOWN_HALL)
                );
                if (dmgDef) {
                    if (distToBuilding(this.x, this.y, dmgDef) <= 2.2) {
                        dmgDef.repair(22);
                        this._addCivic(0.8);
                        const dc = buildingCenter(dmgDef);
                        ai.vfx?.spawnBurst?.(dc.x * ai.world.tileSize, dc.y * ai.world.tileSize, 2, { color: '#72efdd', minSpeed: 4, maxSpeed: 12, size: 1.5, life: 0.45, gravity: -12 });
                    } else {
                        const sp = this._buildingStandPoint(ai, dmgDef);
                        this._navigateTo(ai, sp.x, sp.y, 72);
                    }
                    this.memory.intent = 'repair';
                    this.memory.intentReason = `Repairing ${dmgDef.type}`;
                    this.stateTimer = 2.0;
                    return;
                }
            }
            const threat = ai.findNearestEnemyFor(this, 16);
            // Dispersed evacuation spreads people thinner (maxPerShelter) and away from the threat (evadeDist).
            const evac = village.activeDefense === 'dispersed_evacuation' ? DEFENSIVE_DOCTRINES.dispersed_evacuation : null;
            const perShelter = evac?.maxPerShelter ?? 3;
            let shelters = village.buildings.filter((b) =>
                b.constructed && !b.ruined &&
                (b.type === BuildingType.HOUSE || b.type === BuildingType.TEMPLE || b.type === BuildingType.KEEP) &&
                !this._isSpotCrowded(ai, buildingCenter(b).x, buildingCenter(b).y, perShelter)
            );
            if (evac && threat) {
                const far = shelters.filter((b) => dist(buildingCenter(b).x, buildingCenter(b).y, threat.x, threat.y) >= evac.evadeDist);
                if (far.length > 0) shelters = far;
            }
            let pick = null;
            if (shelters.length > 0) {
                if (threat) {
                    // Pick shelter FURTHEST from the approaching enemy (evade away!)
                    pick = shelters.reduce((a, b) => (dist(a.x, a.y, threat.x, threat.y) >= dist(b.x, b.y, threat.x, threat.y) ? a : b));
                } else {
                    pick = shelters[this.id % shelters.length];
                }
            }
            if (pick) {
                const ang = (this.id * 2.39996) % (Math.PI * 2);
                const ring = buildingRingPoint(pick, ang, 0.8);
                const sx = ring.x;
                const sy = ring.y;
                if (distToBuilding(this.x, this.y, pick) <= 2.0) this.shelterTimer = SHELTER_SECONDS;
                if (dist(this.x, this.y, sx, sy) > 1.8) {
                    this._navigateTo(ai, sx, sy, 72);
                    this.memory.intent = 'evacuate';
                    this.memory.intentReason = 'Evacuating to safe district';
                    this.stateTimer = 2.2 + simRandom() * 1.4;
                    return;
                }
            }
        }

        // revo_v29 SELF_PURSUIT: the citizen's own goal first (scholars / mystics to their books).
        const onWarDuty = this.campaignId != null || ((this.role === 'soldier' || this.isMilitia) && (village.isAtWar() || Boolean(village.activeDefense) || village.reliefTargetVillageId !== null));
        const rlAction = this.rl && !onWarDuty ? this.rl.action : -1;
        // civ-intel T6: SELF_PURSUIT chases the citizen's goal through the task board when a job serves it
        // (a citizen defying the decree refuses the board this window: only a goal of its own, exploring).
        let goalKinds = null;
        if (rlAction === MacroAction.SELF_PURSUIT && village.activeDecree !== 'crisis_defense' && !village.blackboard?.underAttack) {
            goalKinds = this.rl.defying ? null : this._goalJobKinds(village);
            if (!goalKinds && this._pursueGoalAlone(ai, village)) return;
        }
        if (!goalKinds && rlAction === MacroAction.SELF_PURSUIT && village.activeDecree !== 'crisis_defense' && !village.blackboard?.underAttack) {
            const freeWill = (village.techLevel ?? 1) >= RL_FREE_WILL_ERA;
            // T4 opens only study and a stroll to trade; T5–T6 the full personal agenda.
            if (!freeWill || this.personality === 'scholar' || this.personality === 'mystic') {
                const study = village.claimJob?.(this, [], ['study']);
                if (study?.kind === 'study') {
                    this._startSession(dt, ai, village, study);
                    return;
                }
                if (study) study.assigneeId = null;
            }
            if (!freeWill) {
                if (this._rlTradeStroll(ai, village)) return;
            } else {
                if (this._chooseFreeWillActivity(ai, village)) return;
                if (this.rl.defying) {
                    // Refuses the task board for this window: loiters rather than serve the decree.
                    this.memory.intent = 'defy';
                    this.memory.intentReason = 'Refusing the decree';
                    this.stateTimer = 1.5 + simRandom() * 1.5;
                    return;
                }
            }
        }

        // v23.0 Personal Free-Will Autonomy (~35% leisure chance when not in crisis/war so citizens roam freely!)
        // A scout on its round reports first and strolls later.
        const onRound = this.role === 'scout' && this.scoutPhase !== 'depart';
        if (!goalKinds && !onRound && village.activeDecree !== 'crisis_defense' && !village.isAtWar() && simRandom() < 0.35) {
            if (this._chatChoose(ai, village) || this._chooseFreeWillActivity(ai, village)) return;
        }

        // -0.5. Village Task Board Dispatch: ONLY for non-campaign civilian/peacetime duty (NEVER hijack active war soldiers!)
        // A scout works like anyone else between two rounds (see _updateScout), never during one.
        const scouting = onRound || (this.role === 'scout' && (this.memory.scoutRest ?? 0) <= ai.world.tickCount);
        if (!onWarDuty && !scouting && typeof village.claimJob === 'function') {
            const prefMap = PROFESSION_JOB_KINDS;
            // revo_v29: the current macro-intent steers the claim (forage stays inside the urban ring).
            const intentKinds = goalKinds ?? INTENT_JOB_KINDS[rlAction] ?? null;
            const ring = rlAction === MacroAction.FORAGE_SAFE ? (village.getUrbanRadius?.() ?? 14) : Infinity;
            const job = village.claimJob(this, prefMap[this.profession] || [], intentKinds, ring);
            if (job) {
                if (this.goal) this._goalAct('job', 1, job.kind);
                this.gainSkillXp(4);
                if (job.kind === 'rebuild_ruin') {
                    // Rebuild the exact ruin named on the job; it re-enters the normal construction flow.
                    const ruin = village.buildings.find((b) => b.id === job.buildingId && b.ruined);
                    if (ruin) {
                        ruin.resetForRebuild();
                        ruin.styleRace = village.race;
                        restoreLegacyFootprint(ai.world, ruin);
                        this.state = EntityState.BUILD;
                        this.memory.intent = 'build';
                        this.memory.intentReason = 'Rebuilding ruin';
                        this.target = { kind: 'building', buildingId: ruin.id, ...buildingDoorPoint(ruin) };
                        this.stateTimer = 5;
                        return;
                    }
                }
                if (job.kind === 'build') {
                    const bp = village.getPendingBlueprint();
                    if (bp && !this._isSkippedTarget(`b:${bp.id}`)) {
                        this.state = EntityState.BUILD;
                        this.memory.intent = 'build';
                        this.memory.intentReason = 'Decree: build';
                        this.target = { kind: 'building', buildingId: bp.id, ...buildingDoorPoint(bp) };
                        this.stateTimer = 5;
                        return;
                    }
                }
                if (job.kind === 'patrol') {
                    if (village.isAtWar() && (this.role === 'soldier' || this.role === 'leader')) {
                        const enemy = ai.findWarTargetForVillage(village);
                        if (enemy) {
                            this.state = EntityState.DEFEND;
                            this.memory.intent = 'defend';
                            this.memory.intentReason = 'Decree: defend';
                            this.target = { kind: 'entity', entityId: enemy.id, x: enemy.x, y: enemy.y };
                            this.stateTimer = 6;
                            return;
                        }
                    }
                    this._walkTo(ai, job.x, job.y);
                    this.memory.intent = 'patrol';
                    this.memory.intentReason = 'Decree: patrol';
                    this.stateTimer = 2.8;
                    return;
                }
                if (job.kind === 'study' || job.kind === 'heal' || job.kind === 'firefight' || job.kind === 'smith') {
                    this._startSession(dt, ai, village, job);
                    return;
                }
                if (job.kind === 'replant_tree') {
                    const tx = Math.floor(job.x);
                    const ty = Math.floor(job.y);
                    const t = ai.world.getTile(tx, ty);
                    if (t && t.type === TileType.GRASS && !t.cleared && !t.paved) {
                        if (dist(this.x, this.y, job.x, job.y) <= 2.2) {
                            t.type = TileType.FOREST;
                            t.vegetation = 0.9;
                            t.resourceAmount = 5;
                            if (village.treeDebt > 0) village.treeDebt--;
                            ai.world.markDirty(t);
                            ai.vfx?.spawnBurst?.(job.x * ai.world.tileSize, job.y * ai.world.tileSize, 3, { color: '#74d680', minSpeed: 4, maxSpeed: 12, size: 1.5, life: 0.55, gravity: -12 });
                        } else {
                            this._walkTo(ai, job.x, job.y);
                        }
                        this.memory.intent = 'replant';
                        this.memory.intentReason = 'Replanting forest reserve';
                        this.stateTimer = 2.6;
                        return;
                    }
                }
                if (job.kind === 'tend_corral') {
                    this._navigateTo(ai, job.x, job.y, 72);
                    this.memory.intent = 'herd';
                    this.memory.intentReason = 'Tending corral';
                    this.stateTimer = 3.0;
                    return;
                }
                if (job.kind === 'hunt_game') {
                    const prey = job.targetEntityId ? ai.getEntity(job.targetEntityId) : null;
                    if (ai.isHuntableGame(prey) && !this._isSkippedTarget(`e:${prey.id}`)) {
                        this.state = EntityState.DEFEND;
                        this.target = { kind: 'hunt', entityId: prey.id, x: prey.x, y: prey.y };
                        this.memory.huntTime = 0;
                        this.memory.intent = 'hunt';
                        this.memory.intentReason = 'Hunting wild game';
                        this.stateTimer = 8.0;
                        return;
                    }
                }
                if (job.kind === 'chop_wood' || job.kind === 'forage_food' || job.kind === 'mine_ore' || job.kind === 'quarry' || job.kind === 'farm' || job.kind === 'fish') {
                    this.state = EntityState.GATHER;
                    this.memory.intent = job.kind;
                    this.memory.intentReason = `Decree: ${job.kind}`;
                    const resKind = job.resourceType ||
                        (job.kind === 'chop_wood' ? 'wood' :
                        job.kind === 'mine_ore' ? 'iron' :
                        job.kind === 'quarry' ? 'stone' : 'food');
                    this.target = { kind: 'resource', x: job.x, y: job.y, resourceType: resKind, mineId: job.buildingId ?? null };
                    this.stateTimer = 4.5;
                    return;
                }
            }
        }

        // 0. Scouts explore fog/unmapped sectors, record rare ores/land/threats, and return to report to the King!
        if (scouting) {
            this._updateScout(dt, ai, village);
            return;
        }

        // 1. v26.0 Coordinated Campaign Warfare & Active Defense Doctrines (replaces old Banner Bearer black hole!)
        const isCombatUnit = this.role === 'soldier' || this.role === 'leader' || this.isMilitia;
        const activeCampaign = ai.getCampaign?.(this.campaignId);
        if (activeCampaign && isCombatUnit) {
            const targetCity = ai.getVillage(activeCampaign.targetVillageId);
            if (targetCity && targetCity.kingdomId !== village.kingdomId) {
                const navOpts = activeCampaign.tactic?.forestStealth ? { preferForest: true } : null;
                if (activeCampaign.phase === 'staging') {
                    const pt = activeCampaign.computeFormationPoint(
                        this.formationSlot,
                        Math.max(1, activeCampaign.memberIds.length),
                        this.unitClass,
                        targetCity.centerX + 0.5,
                        targetCity.centerY + 0.5
                    );
                    // Blend formation around staging anchor so soldiers spread cleanly at border!
                    const sx = activeCampaign.stageX + (pt.x - (targetCity.centerX + 0.5)) * 0.45;
                    const sy = activeCampaign.stageY + (pt.y - (targetCity.centerY + 0.5)) * 0.45;
                    this._navigateTo(ai, sx, sy, 96, navOpts);
                    this.memory.intent = 'staging';
                    this.memory.intentReason = `Staging (${activeCampaign.tacticId})`;
                    this.stateTimer = 1.8;
                    return;
                }
                if (activeCampaign.phase === 'returning') {
                    // Raid party heading home with the loot.
                    this._navigateTo(ai, village.centerX + 0.5, village.centerY + 1.5, 160);
                    this.memory.intent = 'raid_return';
                    this.memory.intentReason = 'Carrying raid loot home';
                    this.stateTimer = 2.0;
                    return;
                }
                if (activeCampaign.phase === 'naval') {
                    // Board assigned Warship for amphibious invasion!
                    const ship = ai.vessels.find((s) => s.id === activeCampaign.vesselId);
                    if (ship && ship.state === 'boarding') {
                        this._navigateTo(ai, ship.homeX, ship.homeY, 96, navOpts);
                        this.memory.intent = 'embark';
                        this.memory.intentReason = 'Boarding Warship';
                        this.stateTimer = 1.6;
                        return;
                    }
                }
                // Marching or Assaulting: acquire enemy unit OR priority enemy building!
                const distToCity = dist(this.x, this.y, targetCity.centerX + 0.5, targetCity.centerY + 0.5);
                if (distToCity <= 14 || activeCampaign.phase === 'assaulting' || activeCampaign.phase === 'raiding') {
                    // Snipe Leader / Hunt Backline / Siege Priority Target!
                    let enemy = null;
                    if (activeCampaign.tactic?.snipeLeader) {
                        enemy = ai.entities.find((e) => e.isAlive() && e.villageId === targetCity.id && e.role === 'leader' && dist(this.x, this.y, e.x, e.y) < 13);
                    } else if (activeCampaign.tactic?.huntBackline) {
                        enemy = ai.entities.find((e) => e.isAlive() && e.villageId === targetCity.id && (e.unitClass === CombatClass.ARCHER || e.unitClass === CombatClass.SIEGE || e.unitClass === CombatClass.BATTLEMAGE) && dist(this.x, this.y, e.x, e.y) < 12);
                    }
                    const prioBld = activeCampaign.pickPriorityBuilding(targetCity, this.x, this.y, this.unitClass);
                    const prioritizeBuilding = prioBld && (
                        this.unitClass === CombatClass.SIEGE ||
                        activeCampaign.tactic?.pillageBurn ||
                        activeCampaign.tactic?.explosiveBreach ||
                        (activeCampaign.tactic?.siegeMult || 1) >= 1.6 ||
                        !enemy
                    );
                    if (!enemy) enemy = ai.findNearestEnemyFor(this, this.unitClass === CombatClass.SIEGE ? 4.5 : 8.5, true);

                    if (prioritizeBuilding && prioBld && (!enemy || dist(this.x, this.y, enemy.x, enemy.y) > 2.8)) {
                        this.state = EntityState.DEFEND;
                        this.target = { kind: 'building', buildingId: prioBld.id, villageId: targetCity.id, ...buildingCenter(prioBld) };
                        this.memory.intent = 'siege';
                        this.memory.intentReason = `Sieging ${prioBld.type}`;
                        this.stateTimer = 5.5;
                        return;
                    }
                    if (enemy) {
                        this.state = EntityState.DEFEND;
                        this.target = { kind: 'entity', entityId: enemy.id, x: enemy.x, y: enemy.y };
                        this.memory.intent = 'assault';
                        this.memory.intentReason = `Assaulting (${activeCampaign.tacticId})`;
                        this.stateTimer = 5.5;
                        return;
                    }
                    if (prioBld) {
                        this.state = EntityState.DEFEND;
                        this.target = { kind: 'building', buildingId: prioBld.id, villageId: targetCity.id, ...buildingCenter(prioBld) };
                        this.memory.intent = 'siege';
                        this.memory.intentReason = `Sieging ${prioBld.type}`;
                        this.stateTimer = 5.5;
                        return;
                    }
                }
                // Advance in spaced tactical formation toward enemy city (multi-hop waypoint for cross-continent marches!)
                const formPt = activeCampaign.computeFormationPoint(
                    this.formationSlot,
                    Math.max(1, activeCampaign.memberIds.length),
                    this.unitClass,
                    targetCity.centerX + 0.5,
                    targetCity.centerY + 0.5
                );
                const dGoal = dist(this.x, this.y, formPt.x, formPt.y);
                let navX = formPt.x;
                let navY = formPt.y;
                if (dGoal > 16) {
                    const stepAng = Math.atan2(formPt.y - this.y, formPt.x - this.x);
                    const candX = this.x + Math.cos(stepAng) * 14;
                    const candY = this.y + Math.sin(stepAng) * 14;
                    if (isTileWalkable(ai.world, Math.floor(candX), Math.floor(candY), this.isFireImmune(), this.canSail(ai))) {
                        navX = candX;
                        navY = candY;
                    }
                }
                this._navigateTo(ai, navX, navY, 220, navOpts);
                this.memory.intent = 'march';
                this.memory.intentReason = `Marching (${activeCampaign.tacticId})`;
                this.stateTimer = 2.0;
                return;
            }
        }

        // 1a. Soldiers holding back from a monster too strong to take on alone regroup at the hall
        // (towers cover it) until the village musters enough force or the beast moves off.
        if (isCombatUnit && this.memory.holdFromId != null) {
            const beast = ai.getEntity(this.memory.holdFromId);
            if (!beast || !beast.isAlive() || dist(this.x, this.y, beast.x, beast.y) > 10 || village.monsterEngageIds?.has(beast.id)) {
                this.memory.holdFromId = null;
            } else {
                const hall = village.getTownHall?.();
                const ang = (this.id * 2.39996) % (Math.PI * 2);
                const rally = hall ? buildingRingPoint(hall, ang, 1.2) : { x: village.centerX + 0.5, y: village.centerY + 1.5 };
                this._navigateTo(ai, rally.x, rally.y, 84);
                this.memory.intent = 'regroup';
                this.memory.intentReason = 'Regrouping against a monster';
                this.stateTimer = 1.5;
                return;
            }
        }

        // 1b. Active Home Defense & Allied Relief Force when city is under attack or at war!
        if (isCombatUnit && (village.activeDefense || village.reliefTargetVillageId !== null || village.isAtWar())) {
            const defDoc = village.activeDefense;
            const reliefCity = village.reliefTargetVillageId !== null ? ai.getVillage(village.reliefTargetVillageId) : null;
            // A reliefRatio share of the garrison marches to the ally's aid.
            if (reliefCity && reliefCity.id !== village.id && (this.id % 50) < DEFENSIVE_DOCTRINES.allied_reinforcement.reliefRatio * 50) {
                const invader = ai._findEnemyNearPoint(reliefCity.centerX + 0.5, reliefCity.centerY + 0.5, reliefCity, 14);
                if (invader) {
                    this.state = EntityState.DEFEND;
                    this.target = { kind: 'entity', entityId: invader.id, x: invader.x, y: invader.y };
                    this.memory.intent = 'relief';
                    this.memory.intentReason = `Relieving ${reliefCity.name}`;
                    this.stateTimer = 5.0;
                    return;
                }
                this._navigateTo(ai, reliefCity.centerX + 0.5, reliefCity.centerY + 0.5, 140);
                this.memory.intent = 'relief';
                this.memory.intentReason = `Marching to relieve ${reliefCity.name}`;
                this.stateTimer = 2.5;
                return;
            }
            if (defDoc === 'dispersed_evacuation') {
                // A beast beyond the village's strength: guard the shelters, do not charge it.
                const hall = village.getTownHall?.();
                const ang = (this.id * 2.39996) % (Math.PI * 2);
                const post = hall ? buildingRingPoint(hall, ang, 1.4) : { x: village.centerX + 0.5, y: village.centerY + 1.5 };
                this._navigateTo(ai, post.x, post.y, 84);
                this.memory.intent = 'guard_shelter';
                this.memory.intentReason = 'Guarding the shelters';
                this.stateTimer = 2.0;
                return;
            }
            if (defDoc) {
                const sallyR = DEFENSIVE_DOCTRINES[defDoc]?.sallyRange ?? 10;
                // Against monsters, only the ones the village rallied against (not wildlife passing by).
                const monsters = village.monsterThreatIds;
                const invader = ai._findEnemyNearPoint(village.centerX + 0.5, village.centerY + 0.5, village, sallyR,
                    (e) => e.villageId !== null || Boolean(monsters?.has(e.id)));
                if (invader) {
                    this.state = EntityState.DEFEND;
                    this.target = { kind: 'entity', entityId: invader.id, x: invader.x, y: invader.y };
                    this.memory.intent = defDoc;
                    this.memory.intentReason = `Defense: ${defDoc}`;
                    this.stateTimer = 5.0;
                    return;
                }
                if (defDoc === 'fortress_stand') {
                    const walls = village.buildings.filter((b) =>
                        b.constructed && !b.ruined && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET || b.type === BuildingType.WALL || b.type === BuildingType.KEEP)
                    );
                    if (walls.length > 0) {
                        const post = walls[this.id % walls.length];
                        const ang = (this.id * 2.39996) % (Math.PI * 2);
                        const ring = buildingRingPoint(post, ang, 0.8);
                        this._navigateTo(ai, ring.x, ring.y, 84);
                        this.memory.intent = 'fortress_stand';
                        this.memory.intentReason = 'Holding ramparts';
                        this.stateTimer = 2.2;
                        return;
                    }
                }
            }
        }

        // 1.5. Workplace Commute: citizens with an assigned workplace head there during daytime shift!
        if (this.workBuildingId !== null && this.role === 'worker' && simRandom() < 0.45) {
            const work = village.buildings.find((b) => b.id === this.workBuildingId && b.constructed && !b.ruined);
            if (work) {
                if (distToBuilding(this.x, this.y, work) > 1.8) {
                    const sp = this._buildingStandPoint(ai, work);
                    this._walkTo(ai, sp.x, sp.y);
                    this.memory.intent = 'commute';
                    this.memory.intentReason = `Working at ${work.type}`;
                    this.stateTimer = 2.8;
                    return;
                } else {
                    const diligentBonus = (this.personality === 'diligent' || this.personality === 'ambitious') ? 6 : 4;
                    this.gainSkillXp(diligentBonus);
                    // Miners at their mine go down the shaft (its veins, else stone) and haul it home.
                    if (this.profession === 'miner' && (work.type === BuildingType.MINE || work.type === BuildingType.QUARRY)) {
                        const vein = work.type === BuildingType.MINE ? village.mineVeinKind(ai.world, work, ai.aiTick * 0.05) : null;
                        this.state = EntityState.GATHER;
                        this.memory.intent = vein ? 'mine_ore' : 'quarry';
                        this.memory.intentReason = vein ? `Mining ${vein}` : 'Quarrying';
                        this.target = { kind: 'resource', ...buildingDoorPoint(work), resourceType: vein || 'stone', mineId: work.id };
                        this.stateTimer = 0.9;
                        return;
                    }
                    // Scholars and the wise (trait) put in research at their workplace.
                    if (this.personality === 'scholar' || this.traits.includes('wise')) {
                        village.addTech(1.5, ai.world);
                    }
                }
            }
        }

        // 2. Monarch inspection tour: Leaders visit civic & knowledge buildings around the realm
        if (this.role === 'leader') {
            const civic = village.buildings.filter((b) =>
                b.constructed && (b.type === BuildingType.TOWN_HALL || b.type === BuildingType.MARKET || b.type === BuildingType.TEMPLE || b.type === BuildingType.ACADEMY || b.type === BuildingType.MONUMENT || b.type === BuildingType.WONDER)
            );
            if (civic.length > 0 && simRandom() < 0.75) {
                const dest = civic[Math.floor(simRandom() * civic.length)];
                const ang = (this.id * 1.618) % (Math.PI * 2);
                const tour = buildingRingPoint(dest, ang, 0.35);
                this._walkTo(ai, tour.x, tour.y);
                this.memory.intent = 'royal_tour';
                this.memory.intentReason = `Visiting ${dest.type}`;
                this.stateTimer = 2.8 + simRandom() * 2.2;
                return;
            }
        }

        // 3. Soldier border patrol: Guards patrol watchtowers, walls & harbors instead of crowding the hall!
        if (this.role === 'soldier') {
            const posts = village.buildings.filter((b) =>
                b.constructed && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.WALL || b.type === BuildingType.BARRACKS || b.type === BuildingType.HARBOR)
            );
            const patrolChance = (this.personality && PERSONALITY_DEFS[this.personality]?.preferPatrol) ? 0.92 : 0.72;
            if (posts.length > 0 && simRandom() < patrolChance) {
                const post = posts[Math.floor(simRandom() * posts.length)];
                const ang = (this.id * 2.3999) % (Math.PI * 2);
                const beat = buildingRingPoint(post, ang, 0.5);
                this._walkTo(ai, beat.x, beat.y);
                this.memory.intent = 'patrol';
                this.memory.intentReason = `Patrolling ${post.type}`;
                this.stateTimer = 2.4 + simRandom() * 2.2;
                return;
            }
        }

        // Orc/Human Animal Herding: when a Corral exists and food is below comfortable buffer
        const corral = village.buildings.find((b) => b.type === BuildingType.CORRAL && b.constructed);
        if (corral && this.role === 'worker' && village.resources.food < 45 && simRandom() < (this.race === RaceId.ORC ? 0.45 : 0.22)) {
            const wild = ai.entities.find((o) =>
                o.isAlive() && !o.corralId && (o.race === RaceId.SHEEP || o.race === RaceId.BOAR || o.race === RaceId.CHICKEN) && dist(o.x, o.y, village.centerX, village.centerY) < 16
            );
            if (wild) {
                wild.corralId = corral.id;
                wild.path = [buildingDoorPoint(corral)];
                this.memory.intent = 'herd';
                this.memory.intentReason = 'Herding livestock';
                this.path = [{ x: wild.x, y: wild.y }, buildingDoorPoint(corral)];
                this.stateTimer = 2.6;
                ai.vfx?.spawnBurst(wild.x * ai.world.tileSize, wild.y * ai.world.tileSize - 6, 3, { color: '#ff8fab', minSpeed: 4, maxSpeed: 12, size: 1.5, life: 0.65, gravity: -14 });
                return;
            }
        }

        // Elf Grove Singing near Nursery or Temple!
        const nursery = village.buildings.find((b) => (b.type === BuildingType.NURSERY || b.type === BuildingType.TEMPLE) && b.constructed);
        if (this.race === RaceId.ELF && nursery && this.role === 'worker' && simRandom() < 0.32) {
            const ang = (this.id * 1.91) % (Math.PI * 2);
            const grove = buildingRingPoint(nursery, ang, 0.4);
            this._walkTo(ai, grove.x, grove.y);
            this.memory.intent = 'sing';
            this.memory.intentReason = 'Grove Singing';
            this.stateTimer = 2.8;
            ai.vfx?.spawnBurst(buildingCenter(nursery).x * ai.world.tileSize, buildingCenter(nursery).y * ai.world.tileSize, 3, { color: '#72efdd', minSpeed: 6, maxSpeed: 18, size: 1.5, life: 0.6, gravity: -10 });
            return;
        }

        // 4. Workers construct pending blueprints (with radial spacing)
        const blueprint = village.getPendingBlueprint();
        if (blueprint && !this._isSkippedTarget(`b:${blueprint.id}`) && this.role === 'worker' && simRandom() < 0.58) {
            this.state = EntityState.BUILD;
            this.memory.intent = 'build';
            this.memory.intentReason = 'Building';
            this.target = { kind: 'building', buildingId: blueprint.id, ...buildingDoorPoint(blueprint) };
            this.stateTimer = 5;
            return;
        }

        // 5. Smart gathering based on real village shortage
        const shortage = village.resources.wood < 28 || village.resources.stone < 20 || village.resources.food < village.population * 3.5;
        if (this.role === 'worker' && (shortage || simRandom() < 0.65)) {
            this.state = EntityState.GATHER;
            this.target = null;
            this.stateTimer = 4;
            return;
        }

        // 6. Visit knowledge sites (Campfire / Library / Academy) to actually study & generate tech!
        const studySites = village.buildings.filter((b) =>
            b.constructed && (b.type === BuildingType.CAMPFIRE || b.type === BuildingType.LIBRARY || b.type === BuildingType.ACADEMY)
        );
        if (studySites.length > 0 && simRandom() < 0.5) {
            const site = studySites[Math.floor(simRandom() * studySites.length)];
            const ang = (this.id * 1.91) % (Math.PI * 2);
            this.memory.intent = 'study';
            this.memory.intentReason = 'Studying';
            const seat = buildingRingPoint(site, ang, 0.4);
            this._walkTo(ai, seat.x, seat.y);
            this.memory.visit = { type: site.type, ...buildingCenter(site) };
            // Grant tech & XP only once the citizen actually arrives at the knowledge site
            if (distToBuilding(this.x, this.y, site) <= 2.2) {
                village.addTech(0.6, ai.world);
                this.gainXp(2);
            }
            this.stateTimer = 2.2 + simRandom() * 1.8;
            return;
        }

        // Dispersed stroll across the village radius (never clumping at center); explorers roam wider.
        const roam = (this.personality && PERSONALITY_DEFS[this.personality]?.wanderRadius) || 6.5;
        this._pickRandomStep(ai, village.centerX + 0.5, village.centerY + 0.5, roam);
        this.stateTimer = 1.6 + simRandom() * 2.0;
    }

    /** Honest 4-phase Scout cycle: DEPART -> EXPLORE -> RETURN -> REPORT (unreported intel is lost if Scout dies). */
    _updateScout(dt, ai, village) {
        const w = ai.world;
        const hx = village.centerX + 0.5;
        const hy = village.centerY + 0.5;
        const hasScoutPost = village.countActive(BuildingType.SCOUT_POST) > 0;
        const maxRange = (hasScoutPost || village.hasBoats) ? 42 : 24;

        if (this.scoutPhase === 'depart') {
            let best = null;
            for (let attempt = 0; attempt < 12; attempt++) {
                const ang = simRandom() * Math.PI * 2;
                const rad = 10 + simRandom() * (maxRange - 10);
                const tx = Math.max(2, Math.min(w.width - 3, Math.floor(hx + Math.cos(ang) * rad)));
                const ty = Math.max(2, Math.min(w.height - 3, Math.floor(hy + Math.sin(ang) * rad)));
                const secKey = `${Math.floor(tx / 8)},${Math.floor(ty / 8)}`;
                const tile = w.getTile(tx, ty);
                if (!tile || tile.type === TileType.LAVA) continue;
                if (!this.canSail(ai) && tile.isWater()) continue;
                best = { x: tx + 0.5, y: ty + 0.5, secKey };
                if (!village.exploredCells.has(secKey)) break;
            }
            if (!best) {
                this._pickRandomStep(ai, hx, hy, 7);
                this.stateTimer = 2.0;
                return;
            }
            this.scoutGoal = best;
            this.scoutPhase = 'explore';
            this.scoutTimer = 0;
            this.memory.intent = 'scout';
            this.memory.intentReason = `Scouting (${Math.floor(best.x)},${Math.floor(best.y)})`;
            this._moveToward(dt, ai, best.x, best.y);
            this.stateTimer = 1.4;
            return;
        }

        if (this.scoutPhase === 'explore') {
            this.scoutTimer += dt;
            const tx = Math.floor(this.x);
            const ty = Math.floor(this.y);
            village.exploredCells.add(`${Math.floor(tx / 8)},${Math.floor(ty / 8)}`);

            // Scan surrounding tiles for rare ores, fertile expansion land, or threats
            for (let dy = -6; dy <= 6; dy += 2) {
                for (let dx = -6; dx <= 6; dx += 2) {
                    const st = w.getTile(tx + dx, ty + dy);
                    if (!st) continue;
                    if (st.resource === 'gold' || st.resource === 'iron' || st.resource === 'crystal') {
                        const dup = this.scoutMemory.some((m) => m.kind === st.resource && Math.hypot(m.x - st.x, m.y - st.y) <= 3);
                        if (!dup) this.scoutMemory.push({ kind: st.resource, x: st.x, y: st.y });
                    }
                }
            }
            const threat = ai.findNearestPredator(this, 7);
            if (threat) {
                this.scoutMemory.push({ kind: 'threat', x: Math.floor(threat.x), y: Math.floor(threat.y) });
                this.scoutPhase = 'return';
                this.memory.intent = 'report';
                this.memory.intentReason = 'Reporting threat to King';
                this._moveToward(dt, ai, hx, hy);
                this.stateTimer = 1.1;
                return;
            }

            // v26.0 War Recon: when at war, scouts count enemy towers & walls to help the King pick counter-tactics!
            // From the third era on they also size up any foreign town they pass (intel older than
            // INTEL_REFRESH_TICKS is refreshed), which feeds the war council's power estimates.
            let enemyCity = null;
            if (village.isAtWar() && village.warTargetVillageId !== null) {
                const c = ai.getVillage(village.warTargetVillageId);
                if (c && dist(this.x, this.y, c.centerX + 0.5, c.centerY + 0.5) < 16) enemyCity = c;
            }
            if (!enemyCity && (village.techLevel ?? 1) >= 3) {
                for (const o of ai.villages) {
                    if (o.kingdomId === village.kingdomId || dist(this.x, this.y, o.centerX + 0.5, o.centerY + 0.5) >= 16) continue;
                    const known = village.warIntel?.get(o.id);
                    if (known && ai.aiTick - known.updatedAt < INTEL_REFRESH_TICKS) continue;
                    enemyCity = o;
                    break;
                }
            }
            if (enemyCity) {
                village.warIntel?.set(enemyCity.id, { ...scoutIntel(ai, enemyCity), updatedAt: ai.aiTick });
                this.scoutMemory.push({ kind: 'intel', x: enemyCity.centerX, y: enemyCity.centerY });
                this.scoutPhase = 'return';
                this.memory.intent = 'report';
                this.memory.intentReason = 'Reporting enemy defenses';
                this._moveToward(dt, ai, hx, hy);
                this.stateTimer = 1.2;
                return;
            }

            const reached = this.scoutGoal && dist(this.x, this.y, this.scoutGoal.x, this.scoutGoal.y) < 2.2;
            if (reached || this.scoutMemory.length >= 2 || this.scoutTimer >= 14 || this.hp < this.maxHp * 0.45) {
                this.scoutPhase = 'return';
                this.memory.intent = 'report';
                this.memory.intentReason = this.scoutMemory.length > 0 ? `Reporting ${this.scoutMemory.length} finds` : 'Returning to Town Hall';
                this._moveToward(dt, ai, hx, hy);
                this.stateTimer = 1.2;
                return;
            }

            this.memory.intent = 'scout';
            this.memory.intentReason = `Scouting (${Math.floor(this.scoutGoal.x)},${Math.floor(this.scoutGoal.y)})`;
            this._moveToward(dt, ai, this.scoutGoal.x, this.scoutGoal.y);
            this.stateTimer = 1.2;
            return;
        }

        // 'return' phase: physically travel all the way back to Town Hall to deliver report
        // (its centre is out of reach from some sides once the hall has grown: the wall is close enough)
        const hall = village.getTownHall?.();
        if (dist(this.x, this.y, hx, hy) <= 2.6 || (hall && distToBuilding(this.x, this.y, hall) <= 1.6)) {
            const added = village.recordScoutReport(this.scoutMemory, w);
            if (added > 0) {
                const first = this.scoutMemory[0];
                w.logEvent('scout', 'event.scoutReport', `${this.name}: ${first.kind} (${first.x},${first.y})`);
                village.addTech(2.0 + added * 0.8, w);
                this.gainXp(8 + added * 4);
                ai.vfx?.spawnBurst(hx * w.tileSize, hy * w.tileSize - 8, 5, { color: '#ffd166', minSpeed: 10, maxSpeed: 26, size: 1.5, life: 0.6, gravity: -18 });
                ai.vfx?.spawnText?.(hx * w.tileSize, hy * w.tileSize - 14, '📜', '#fff3b0', 1.2);
                sfxAt(ai, hx, hy)?.playScoutReport?.();
            }
            this.scoutMemory = [];
            this.scoutGoal = null;
            this.scoutPhase = 'depart';
            this.memory.scoutRest = w.tickCount + SCOUT_REST_TICKS;
            this.stateTimer = 2.0;
            return;
        }
        this.memory.intent = 'report';
        this.memory.intentReason = 'Returning to report';
        this._moveToward(dt, ai, hx, hy);
        this.stateTimer = 1.2;
    }

    _stateGather(dt, ai, village) {
        if (!village) {
            this.state = EntityState.IDLE;
            return;
        }

        const totalCarry =
            this.inventory.wood +
            this.inventory.stone +
            this.inventory.food +
            (this.inventory.meat || 0) +
            this.inventory.iron +
            this.inventory.gold +
            this.inventory.crystal +
            this.inventory.herb;

        // Return to Town Hall storage at a personal radial slot (never collapsing into one pixel!)
        if (totalCarry >= 4) {
            const slotAng = (this.id * 2.39996) % (Math.PI * 2);
            // Slots fan out in front of the Town Hall door (the hall itself sits behind/above it).
            const hx = village.centerX + 0.5 + Math.cos(slotAng) * 0.95;
            const hy = village.centerY + 0.5 + Math.abs(Math.sin(slotAng)) * 0.95;
            const hall = village.getTownHall?.();
            if (dist(this.x, this.y, village.centerX + 0.5, village.centerY + 0.5) < 1.85 || (hall && distToBuilding(this.x, this.y, hall) <= 1.35)) {
                const techGain =
                    this.inventory.gold * 5 +
                    this.inventory.crystal * 8 +
                    this.inventory.iron * 3 +
                    Math.max(1, Math.floor((this.inventory.wood + this.inventory.stone + this.inventory.food + (this.inventory.meat || 0) + this.inventory.herb) * 0.6));
                if (techGain > 0) this._addCivic(0.6);
                village.resources.wood += this.inventory.wood;
                village.resources.stone += this.inventory.stone;
                village.resources.food += this.inventory.food + (this.inventory.meat || 0);
                village.resources.meat = (village.resources.meat ?? 0) + (this.inventory.meat || 0);
                village.resources.iron += this.inventory.iron;
                village.resources.gold += this.inventory.gold;
                village.resources.crystal += this.inventory.crystal;
                village.resources.herb = (village.resources.herb ?? 0) + this.inventory.herb;
                village.addTech(techGain, ai.world);
                this.gainXp(techGain);

                this.inventory.wood = 0;
                this.inventory.stone = 0;
                this.inventory.food = 0;
                this.inventory.meat = 0;
                this.inventory.iron = 0;
                this.inventory.gold = 0;
                this.inventory.crystal = 0;
                this.inventory.herb = 0;
                this.target = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.7 + simRandom() * 0.7;
                return;
            }
            this._moveToward(dt, ai, hx, hy);
            return;
        }

        // Pick a resource node if none targeted (prioritizes discovering rare nodes nearby!)
        if (this.target?.kind === 'resource' && this._isSkippedTarget(`t:${Math.floor(this.target.x)},${Math.floor(this.target.y)}`)) {
            this.target = null;
        }
        if (!this.target || this.target.kind !== 'resource') {
            const node = this._findNearestResource(ai, village);
            if (!node) {
                this.state = EntityState.IDLE;
                this.stateTimer = 1.2;
                return;
            }
            this.target = node;
        }

        // Move toward resource and harvest
        if (dist(this.x, this.y, this.target.x, this.target.y) < 1.15) {
            if (this.stateTimer <= 0) {
                const hTile = ai.world.getTile(Math.floor(this.target.x), Math.floor(this.target.y));
                let rt = this.target.resourceType;
                const atMine = this.target.mineId != null;
                // An ore node someone else just dug out: break rock instead (mountain) or look elsewhere.
                if (!atMine && (rt === 'iron' || rt === 'gold' || rt === 'crystal') && hTile && hTile.resource !== rt &&
                    !(rt === 'gold' && hTile.resource === 'pearl')) {
                    if (hTile.type !== TileType.MOUNTAIN) {
                        this.target = null;
                        this.stateTimer = 0.3;
                        return;
                    }
                    rt = 'stone';
                    this.target.resourceType = 'stone';
                }
                // Forest keepers (elves) leave a tree with one harvest left to recover: look elsewhere.
                if (!atMine && rt === 'wood' && hTile?.type === TileType.FOREST && (hTile.resourceAmount ?? 4) <= 1 && raceCulture(this.race)?.forestKeeper) {
                    this.memory.skipTargets.set(`t:${hTile.x},${hTile.y}`, 20);
                    this.target = null;
                    this.stateTimer = 0.3;
                    return;
                }
                // Race gatherSpeed (dwarves: faster miners, ore included), era tools and work ethic.
                const techGather = village.techNode?.gatherMult ?? 1;
                const rate = this.raceDef.gatherSpeed * techGather * this._gatherMult();
                const amt = Math.max(1, Math.round(2 * rate));
                if (atMine) {
                    // Working a mine shaft: its ore veins (iron / gold / crystal deposits by the mine),
                    // otherwise rock with the odd seam of iron.
                    const mine = village.buildings.find((b) => b.id === this.target.mineId);
                    const now = ai.aiTick * 0.05;
                    const isOre = rt === 'iron' || rt === 'gold' || rt === 'crystal';
                    if (isOre && mine && village.drawFromVein?.(ai.world, mine, rt, now)) this.inventory[rt] += Math.max(1, Math.round(rate));
                    else if (rt === 'iron') this.inventory.iron += Math.max(1, Math.round(rate));
                    else {
                        this.inventory.stone += amt;
                        if (simRandom() < 0.3 * rate) {
                            const vein = mine ? village.mineVeinKind?.(ai.world, mine, now) : null;
                            if (vein && village.drawFromVein(ai.world, mine, vein, now)) this.inventory[vein] += 1;
                            else this.inventory.iron += 1;
                        }
                    }
                } else if (rt === 'wood') this.inventory.wood += amt;
                else if (rt === 'stone') this.inventory.stone += amt;
                else if (rt === 'iron') this.inventory.iron += amt;
                else if (rt === 'gold') this.inventory.gold += amt;
                else if (rt === 'crystal') this.inventory.crystal += Math.max(1, Math.round(rate));
                else if (rt === 'herb') this.inventory.herb += amt;
                else this.inventory.food += amt;
                if (this.goal) this._goalAct('gather', amt, rt);
                // Actually deplete harvested tile (Elves preserve living forest roots!)
                // Felling a tree is noticed by forest wardens (ents) nearby.
                if (rt === 'wood' && hTile?.type === TileType.FOREST) this.memory.lastChopTick = ai.world.tickCount;
                if (!atMine && hTile && (hTile.type === TileType.FOREST || hTile.resource)) {
                    ai.world.consumeResource(hTile, this.race === RaceId.ELF);
                }
                this.gainXp(rt === 'gold' || rt === 'crystal' ? 8 : 3);
                this.stateTimer = 0.9;
            }
        } else {
            const key = `t:${Math.floor(this.target.x)},${Math.floor(this.target.y)}`;
            if (this._approachStalled(dt, key, dist(this.x, this.y, this.target.x, this.target.y))) {
                // Unreachable node: give up and pick something else later
                this.target = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 1.0;
                return;
            }
            this._moveToward(dt, ai, this.target.x, this.target.y);
        }
    }

    _stateBuild(dt, ai, village) {
        if (!village) {
            this.state = EntityState.IDLE;
            return;
        }

        const isAlliedBuild = this.target?.kind === 'ally_build' && this.target.villageId != null;
        const targetVillage = isAlliedBuild ? ai.getVillage(this.target.villageId) : village;
        if (!targetVillage || (isAlliedBuild && village.isAtWarWith(targetVillage.id))) {
            this.target = null;
            this.state = EntityState.IDLE;
            this.stateTimer = 0.8;
            return;
        }

        // Honour the specific site this builder was dispatched to (own blueprint, ruin, or allied blueprint!).
        let blueprint = null;
        if (this.target?.buildingId != null) {
            blueprint = targetVillage.buildings.find((b) => b.id === this.target.buildingId && !b.constructed && !b.ruined) || null;
        }
        if (!blueprint && !isAlliedBuild) blueprint = village.getPendingBlueprint();
        if (blueprint && this._isSkippedTarget(`b:${blueprint.id}`)) blueprint = null;
        if (!blueprint) {
            this.target = null;
            this.state = EntityState.IDLE;
            this.stateTimer = 0.8;
            return;
        }

        const dSite = distToBuilding(this.x, this.y, blueprint);
        if (dSite < 1.35) {
            const finished = blueprint.addWork(dt * 12 * this._buildMult(village));
            if (finished) {
                this._addCivic(0.8);
                targetVillage.recalcMaxPop();
                targetVillage.addTech(12, ai.world);
                this.gainXp(14);
                sfxAt(ai, blueprint.x + 1, blueprint.y + 1)?.playBuildingDone?.();
                const done = buildingCenter(blueprint);
                ai.crowdReact?.(done.x, done.y, 6.5, 'cheer', { kingdomId: targetVillage.kingdomId, exceptId: this.id });
                if (isAlliedBuild && targetVillage.id !== village.id) {
                    if (village.kingdomId !== targetVillage.kingdomId) {
                        ai._adjustKingdomTrust(village.kingdomId, targetVillage.kingdomId, 6);
                        ai._adjustKingdomTrust(targetVillage.kingdomId, village.kingdomId, 6);
                    }
                    const bc = buildingCenter(blueprint);
                    ai.vfx?.spawnBurst?.(bc.x * ai.world.tileSize, bc.y * ai.world.tileSize - 4, 4, { color: '#72efdd', minSpeed: 6, maxSpeed: 18, size: 1.5, life: 0.65, gravity: -16 });
                    ai.vfx?.spawnText?.(bc.x * ai.world.tileSize, bc.y * ai.world.tileSize - 8, '🤝', '#72efdd', 1.1);
                    ai.world.logEvent('village', 'event.alliedBuild', `${village.name} 🤝 ${targetVillage.name}`, bc.x, bc.y);
                }
                this.state = EntityState.IDLE;
                this.target = null;
                this.stateTimer = 0.6;
                this._pose('react', 'cheer', 1.4, 'hammer', done);
            }
        } else {
            if (this._approachStalled(dt, `b:${blueprint.id}`, dSite)) {
                // Site unreachable: leave it to someone else for a while
                this.target = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 1.0;
                return;
            }
            const sp = this._buildingStandPoint(ai, blueprint);
            this._moveToward(dt, ai, sp.x, sp.y, isAlliedBuild ? 140 : 84);
        }
    }

    _stateRest(dt, ai, village) {
        const reason = this.memory?.restReason ?? null;
        // Snack from carried food (a hunter's meat included) only when actually hungry; resting continues afterwards.
        if (this._carriesFood() && this.hunger > 40) {
            if (this.inventory.food > 0) this.inventory.food--;
            else this.inventory.meat--;
            this.hunger = Math.max(0, this.hunger - 45);
            this.hp = Math.min(this.maxHp, this.hp + 16);
            if (reason === 'eat' && this.hunger < 25 && this.hp >= this.maxHp * 0.85) {
                this.state = EntityState.IDLE;
                this.stateTimer = 0.8;
                return;
            }
        }

        if (!village) {
            // Wild foraging fallback
            this.hunger = Math.max(0, this.hunger - dt * 15);
            if (this.hunger < 25) this.state = EntityState.IDLE;
            return;
        }

        // Sheltering from a monster: leave once it is dead or well away — unless another monster of the
        // threat is still close (a pack member): then shelter from that one instead of stepping out
        // into it and running back in (the shelter <-> idle ping-pong).
        if (reason === 'shelter') {
            let foe = this.memory.shelterFromId != null ? ai.getEntity(this.memory.shelterFromId) : null;
            if (!foe || !foe.isAlive() || dist(this.x, this.y, foe.x, foe.y) > 14) {
                const ignored = this.memory.ignoreThreatTimer > 0 ? this.memory.ignoreThreatId : null;
                const onLand = !ai.world.getTile(Math.floor(this.x), Math.floor(this.y))?.isWater();
                const next = ai.findNearestEnemyFor(this, SHELTER_RECHECK_TILES, false, (o) =>
                    !o.raceDef.isCivilized && o.id !== ignored && !(onLand && o.isAquatic()));
                // The spatial hash is built once per step: a creature removed since (despawned, gone
                // off-map) can still turn up in it. Only a registered one counts.
                if (next && ai.getEntity(next.id) === next) {
                    this.memory.shelterFromId = next.id;
                    foe = next;
                }
            }
            if (!foe || !foe.isAlive() || dist(this.x, this.y, foe.x, foe.y) > 14) {
                this.memory.shelterFromId = null;
                this.memory.shelterId = null;
                this.memory.shelterTravel = 0;
                this.memory.shelterTotal = 0;
                this.shelterTimer = 0;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.4;
                return;
            }
        }
        // Cured: quarantine is over.
        if (reason === 'quarantine' && !this.infected) {
            this.memory.quarantineSpot = null;
            this.state = EntityState.IDLE;
            this.stateTimer = 0.4;
            return;
        }

        // Choose real destination (preferring uncrowded spots & spread personal offset around building!)
        let dest = null;
        let spot = null;
        if (reason === 'shelter') {
            // Stuck on the way (blocked route, or 20 s without getting inside): give up sheltering and
            // ignore this monster for a while.
            this.memory.shelterTravel = this.shelterTimer > 0 ? 0 : (this.memory.shelterTravel ?? 0) + dt;
            this.memory.shelterTotal = (this.memory.shelterTotal ?? 0) + dt;
            // ...or 30 s in all: a beast that lingers without attacking is ignored for a while (a child
            // already inside stays there, it has no work to get back to, up to CHILD_SHELTER_MAX_SECONDS).
            const lingered = this.memory.shelterTotal > 30 &&
                !(this.isChild() && this.shelterTimer > 0 && this.memory.shelterTotal <= CHILD_SHELTER_MAX_SECONDS);
            if ((this.memory.noProgress ?? 0) >= REST_STALL_SECONDS || this.memory.shelterTravel > 20 || lingered) {
                this.memory.shelterTravel = 0;
                this.memory.shelterTotal = 0;
                this.memory.ignoreThreatId = this.memory.shelterFromId;
                this.memory.ignoreThreatTimer = 10;
                this.memory.shelterFromId = null;
                this.memory.shelterId = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.4;
                return;
            }
            dest = this._pickShelter(ai, village);
            // No shelter within reach (out in the wilds): run straight away from the monster instead.
            if (!dest || distToBuilding(this.x, this.y, dest) > SHELTER_MAX_TILES) {
                dest = null;
                const foe = ai.getEntity(this.memory.shelterFromId);
                if (!foe) {
                    this.memory.shelterFromId = null;
                    this.memory.shelterId = null;
                    this.state = EntityState.IDLE;
                    this.stateTimer = 0.4;
                    return;
                }
                const dx = this.x - foe.x;
                const dy = this.y - foe.y;
                const d = Math.hypot(dx, dy) || 1;
                const raw = this._clampToMap(ai, this.x + (dx / d) * 6, this.y + (dy / d) * 6, 1);
                spot = isTileWalkable(ai.world, Math.floor(raw.x), Math.floor(raw.y), this.isFireImmune(), this.canSail(ai))
                    ? raw : (this._nearestWalkable(ai, raw.x, raw.y, 3) || raw);
            }
        } else if (reason === 'quarantine') {
            dest = this._nearestBuilding(village, (b) =>
                b.type === BuildingType.HOSPITAL || b.type === BuildingType.APOTHECARY || b.type === BuildingType.HEALING_SANCTUARY || b.type === BuildingType.TEMPLE);
            if (!dest) spot = this._quarantineSpot(ai, village);
        } else if (this.hp < this.maxHp * 0.65) {
            dest = this._nearestBuilding(village, (b) =>
                (b.type === BuildingType.HOSPITAL || b.type === BuildingType.APOTHECARY || b.type === BuildingType.HEALING_SANCTUARY) &&
                !this._isSpotCrowded(ai, buildingCenter(b).x, buildingCenter(b).y, 3));
        }
        const home = !dest && !spot && this.homeBuildingId !== null
            ? village.buildings.find((b) => b.id === this.homeBuildingId && b.constructed && !b.ruined) : null;
        if (!dest && this.hunger > 55) {
            // The nearest tavern / bakery / granary, not the first one built (a meal is served from the
            // village pantry wherever it is eaten: walking across a grown city to the oldest tavern
            // left citizens starving on the way). Home instead when it is much closer.
            const hall = this._nearestBuilding(village, (b) =>
                (b.type === BuildingType.TAVERN || b.type === BuildingType.BAKERY || b.type === BuildingType.GRANARY) &&
                !this._isSpotCrowded(ai, buildingCenter(b).x, buildingCenter(b).y, 3));
            if (hall && !(home && distToBuilding(this.x, this.y, home) + MEAL_HOME_MARGIN < distToBuilding(this.x, this.y, hall))) dest = hall;
        }
        if (!dest && !spot && home) dest = home;
        // No usable house/tavern/hospital: rest beside the Town Hall. The point is measured against the
        // spot a person can actually stand on (footprints are blocked), and always lies on the map.
        if (!dest && !spot) dest = village.buildings.find((b) => b.type === BuildingType.TOWN_HALL && !b.ruined) || null;
        const restAng = (this.id * 2.39996) % (Math.PI * 2);
        const goal = spot || this._restGoal(ai, village, dest, restAng);
        const hx = goal.x;
        const hy = goal.y;
        // Safety net: a resting citizen that has made no headway for a while rests/eats where it stands.
        const stalled = (this.memory?.noProgress ?? 0) >= REST_STALL_SECONDS && (reason === 'eat' || reason === 'sleep' || reason === 'quarantine' || this.hunger > 70);
        const arrived = dist(this.x, this.y, hx, hy) < 1.95 || (dest && distToBuilding(this.x, this.y, dest) <= 1.35);
        if (reason === 'shelter' && dest && (arrived || distToBuilding(this.x, this.y, dest) <= 2.0)) this.shelterTimer = SHELTER_SECONDS;
        if (stalled || arrived) {
            if (this.hunger > 15 && (village.resources.meat ?? 0) > 0) {
                village.resources.meat--;
                if (village.resources.food > 0) village.resources.food--;
                this.hunger = Math.max(0, this.hunger - 65);
                this.hp = Math.min(this.maxHp, this.hp + 14);
                if (this.memory) this.memory.morale = Math.min(100, (this.memory.morale ?? 75) + 8);
                this.restWaitTimer = 0;
            } else if (village.resources.food > 0 && this.hunger > 15) {
                village.resources.food--;
                this.hunger = Math.max(0, this.hunger - 55);
                this.restWaitTimer = 0;
            } else if (this.hunger >= 25 && village.resources.food <= 0 && reason !== 'shelter' && reason !== 'quarantine') {
                // v26.0 ANTI-CLUMPING FIX: break out of infinite REST trap when pantry is empty!
                this.restWaitTimer += dt;
                if (this.restWaitTimer >= 2.0) {
                    this.restWaitTimer = 0;
                    this.state = EntityState.GATHER;
                    this.target = null;
                    this.memory.intent = 'emergency_forage';
                    this.memory.intentReason = 'Foraging food (pantry empty)';
                    this.stateTimer = 4.0;
                    return;
                }
            }
            this.hp = Math.min(this.maxHp, this.hp + dt * 18);
            // A night's sleep only ends once the citizen is actually rested; shelter and quarantine end
            // on their own conditions (monster gone / cured, checked above).
            // ...and it is light again, or after a full night in bed.
            if (reason === 'sleep') this.memory.slept = (this.memory.slept ?? 0) + dt;
            const nightNow = ai.world.getNightFactor?.() ?? 0;
            const upAt = 0.92 - (this.id % 4) * 0.03;
            const light = nightNow < upAt && (ai.world.isMorningSide?.() ?? true);
            const sleptIn = (this.memory?.fatigue ?? 0) < 20 && (light || (this.memory.slept ?? 0) >= SLEEP_MAX_SECONDS);
            const rested = (reason !== 'sleep' || sleptIn) && reason !== 'shelter' && reason !== 'quarantine';
            if (rested && (this.hunger < 25 || village.resources.food <= 0) && this.hp >= this.maxHp * 0.85) {
                this.restWaitTimer = 0;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.8;
                if (reason === 'sleep') {
                    this.memory.indoors = false;
                    this._pose('wake', 'stretch', 1.3, simRandom() < 0.3 ? 'sun' : null);
                }
            } else if (!stalled) this._goInside(dt, ai, dest);
        } else {
            this.memory.indoors = false;
            this._moveToward(dt, ai, hx, hy);
        }
    }

    /**
     * Resting at a building with a roof happens inside: the last steps to the door, then out of sight
     * (memory.indoors: not drawn, not in anyone's way) until the rest is over.
     */
    _goInside(dt, ai, dest) {
        const m = this.memory;
        if (m.indoors || !dest || OPEN_AIR.has(dest.type)) return;
        const door = buildingDoorPoint(dest);
        if (dist(this.x, this.y, door.x, door.y) < 0.7) {
            m.indoors = true;
            this.path = [];
        } else {
            this._moveToward(dt, ai, door.x, door.y);
        }
    }

    /** Nearest constructed, standing building of `village` that passes `pred` (null if none). */
    _nearestBuilding(village, pred) {
        let best = null;
        let bestD = Infinity;
        for (const b of village.buildings) {
            if (!b.constructed || b.ruined || !pred(b)) continue;
            const d = distToBuilding(this.x, this.y, b);
            if (d < bestD) {
                bestD = d;
                best = b;
            }
        }
        return best;
    }

    /** Walkable, on-map stand point for resting at `dest` (or around the village centre without one). */
    _restGoal(ai, village, dest, ang) {
        const w = ai.world;
        const raw = dest
            ? buildingRingPoint(dest, ang, 0.85)
            : { x: village.centerX + 0.5 + Math.cos(ang) * 1.35, y: village.centerY + 0.5 + Math.sin(ang) * 1.35 };
        let p = this._clampToMap(ai, raw.x, raw.y);
        const fixed = this._resolveGoal(ai, p.x, p.y);
        if (fixed) p = this._clampToMap(ai, fixed.x, fixed.y);
        if (!isTileWalkable(w, Math.floor(p.x), Math.floor(p.y), this.isFireImmune(), this.canSail(ai))) {
            if (dest) {
                const door = buildingDoorPoint(dest);
                if (isTileWalkable(w, Math.floor(door.x), Math.floor(door.y), this.isFireImmune(), this.canSail(ai))) return door;
            }
            p = this._nearestWalkable(ai, p.x, p.y, 3) || p;
        }
        return p;
    }

    _stateDefend(dt, ai) {
        const village = this.villageId !== null ? ai.getVillage(this.villageId) : null;
        const camp = ai?.getCampaign?.(this.campaignId);
        const tac = camp?.tactic || null;
        const clsDef = (this.role === 'soldier' || this.role === 'leader')
            ? (COMBAT_CLASS_DEFS[this.unitClass || CombatClass.VANGUARD] || COMBAT_CLASS_DEFS.vanguard)
            : null;
        const atkRange = this.getAttackRange(ai);
        const atkCd = clsDef?.cooldown ?? 0.85;
        // A raid party heading home breaks off the plunder (it still fights back when attacked).
        if (camp?.isRaid && camp.phase === 'returning' && this.target?.kind === 'building') {
            this.target = null;
            this.state = EntityState.IDLE;
            this.stateTimer = 0;
            return;
        }

        // Battlemage AoE Heal Pulse for injured comrades nearby!
        if (this.unitClass === CombatClass.BATTLEMAGE && this.healPulseCooldown <= 0 && village) {
            let healed = 0;
            ai._forEntitiesInRadius(this.x, this.y, 3.8, (ally) => {
                if (ally.isAlive() && ally.villageId === this.villageId && ally.hp < ally.maxHp * 0.82) {
                    ally.hp = Math.min(ally.maxHp, ally.hp + 18);
                    if (ally.memory) ally.memory.morale = Math.min(100, (ally.memory.morale ?? 75) + 12);
                    healed++;
                }
            });
            if (healed > 0) {
                this.healPulseCooldown = 3.8;
                ai.vfx?.spawnRing?.(this.x * ai.world.tileSize, this.y * ai.world.tileSize, 28, '#72efdd', 0.45);
            }
        }

        // ===== BRANCH A: SIEGE ATTACK ON ENEMY BUILDING =====
        if (this.target?.kind === 'building') {
            const enemyVillage = ai.getVillage(this.target.villageId);
            const bld = enemyVillage?.buildings.find((b) => b.id === this.target.buildingId);
            if (!enemyVillage || !bld || bld.ruined || bld.hp <= 0 ||
                (village && (enemyVillage.kingdomId === village.kingdomId || !village.isAtWarWith(enemyVillage.id)))) {
                this.target = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.4;
                return;
            }
            const bc = buildingCenter(bld);
            const bx = bc.x;
            const by = bc.y;
            const d = distToBuilding(this.x, this.y, bld);
            const siegeRange = Math.max(1.45, atkRange);
            if (d <= siegeRange) {
                if (this.attackCooldown <= 0) {
                    this.facing = bx >= this.x ? 1 : -1;
                    const clsSiege = clsDef?.siegeMult ?? 1.2;
                    const tacSiege = tac?.siegeMult ?? 1.0;
                    const dmg = Math.round(this.getDamage(ai) * clsSiege * tacSiege);
                    const destroyed = bld.takeDamage(dmg);
                    if (clsDef?.projectile) {
                        ai.vfx?.spawnProjectile?.(this.x * ai.world.tileSize, this.y * ai.world.tileSize - 4, bx * ai.world.tileSize, by * ai.world.tileSize - 3, clsDef.projectile);
                    } else {
                        ai.vfx?.spawnSlash?.(bx * ai.world.tileSize, by * ai.world.tileSize - 3, Math.atan2(by - this.y, bx - this.x), '#ff9f1c', 11);
                    }
                    // Siege / Dwarf Sapper AoE splash damages nearby defenders too!
                    if (clsDef?.aoeRadius || tac?.explosiveBreach) {
                        const rad = clsDef?.aoeRadius || 2.0;
                        ai._forEntitiesInRadius(bx, by, rad, (foe) => {
                            if (foe.isAlive() && foe.villageId === enemyVillage.id) {
                                foe.takeDamage(dmg * 0.38, { moraleShock: 10, sourceVillageId: this.villageId });
                            }
                        });
                        ai.vfx?.spawnRing?.(bx * ai.world.tileSize, by * ai.world.tileSize, rad * ai.world.tileSize * 0.65, '#ff9f1c', 0.35);
                    }
                    // Orc Raider Pillage ignites buildings & loots resources!
                    if (tac?.pillageBurn && simRandom() < 0.35) {
                        const bt = ai.world.getTile(Math.floor(bx), Math.floor(by));
                        if (bt && !bt.isWater()) ai.world.igniteTile(bt, 30);
                    }
                    sfxAt(ai, bx, by)?.playHit?.();
                    if (destroyed) {
                        enemyVillage.recalcMaxPop();
                        ai.vfx?.spawnExplosion?.(bx * ai.world.tileSize, by * ai.world.tileSize, bld.type === BuildingType.TOWN_HALL ? 1.15 : 0.65);
                        if (tac?.pillageBurn && village) {
                            village.resources.food += 5;
                            village.resources.gold += 3;
                        }
                        this.gainXp(12);
                        this.target = null;
                        this.state = EntityState.IDLE;
                        this.stateTimer = 0.35;
                    }
                    this.attackCooldown = atkCd;
                }
            } else {
                const sp = this._buildingStandPoint(ai, bld);
                this._moveToward(dt, ai, sp.x, sp.y, 140, tac?.forestStealth ? { preferForest: true } : null);
            }
            return;
        }

        // ===== BRANCH C: SUSTAINABLE WILD GAME HUNTING =====
        if (this.target?.kind === 'hunt') {
            const prey = this.target.entityId ? ai.getEntity(this.target.entityId) : null;
            // Stop when the animal is gone or corralled, its species fell to its wildlife minimum, or
            // it kept out of reach for HUNT_GIVE_UP_SECONDS (blacklisted for a while).
            this.memory.huntTime = (this.memory.huntTime ?? 0) + dt;
            const gaveUp = this.memory.huntTime > HUNT_GIVE_UP_SECONDS;
            if (!prey || !ai.isHuntableGame(prey) || gaveUp) {
                if (prey && gaveUp) this.memory.skipTargets.set(`e:${prey.id}`, 40);
                this.memory.huntTime = 0;
                this.target = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.5;
                return;
            }
            const hasRanged = Boolean(village && (village.countBuildings(BuildingType.HUNTER_POST) > 0 || village.countBuildings(BuildingType.ARCHERY_RANGE) > 0));
            const huntRange = hasRanged ? 2.6 : 1.45;
            const d = dist(this.x, this.y, prey.x, prey.y);
            if (d <= huntRange) {
                if (this.attackCooldown <= 0) {
                    this.facing = prey.x >= this.x ? 1 : -1;
                    const dmg = Math.max(14, this.getDamage(ai));
                    const killed = prey.takeDamage(dmg, { trueDamage: true, source: this });
                    if (hasRanged) {
                        ai.vfx?.spawnProjectile?.(this.x * ai.world.tileSize, this.y * ai.world.tileSize - 3, prey.x * ai.world.tileSize, prey.y * ai.world.tileSize - 2, 'arrow');
                    } else {
                        ai.vfx?.spawnSlash?.(prey.x * ai.world.tileSize, prey.y * ai.world.tileSize - 2, Math.atan2(prey.y - this.y, prey.x - this.x), '#f8f9fa', 8);
                    }
                    sfxAt(ai, prey.x, prey.y)?.[hasRanged ? 'playBow' : 'playHit']?.();
                    if (killed) {
                        const yieldAmt = RACES[prey.race]?.meatYield ?? 8;
                        this.inventory.meat = (this.inventory.meat || 0) + yieldAmt;
                        this.gainXp(8);
                        this.gainSkillXp(6);
                        ai.vfx?.spawnText?.(prey.x * ai.world.tileSize, prey.y * ai.world.tileSize - 6, `+${yieldAmt}🍖`, '#ff9f1c', 1.0);
                        ai.world.logEvent('festival', 'event.huntSuccess', `${this.name} (+${yieldAmt})`, prey.x, prey.y);
                        this.target = null;
                        this.state = EntityState.GATHER;
                        this.memory.intent = 'return_meat';
                        this.memory.intentReason = 'Carrying meat home';
                        this.stateTimer = 0.5;
                        return;
                    }
                    this.attackCooldown = 0.85;
                }
            } else {
                this._moveToward(dt, ai, prey.x, prey.y, 96);
            }
            return;
        }

        // ===== BRANCH R: REGROUP (see BEAST_REGROUP_SECONDS) =====
        if (this.target?.kind === 'regroup') {
            if (this.stateTimer <= 0 || !village) {
                this.target = null;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.5;
            } else if (dist(this.x, this.y, this.target.x, this.target.y) > 3) {
                this._moveToward(dt, ai, this.target.x, this.target.y);
            }
            return;
        }

        // ===== BRANCH B: COMBAT AGAINST HOSTILE ENTITY =====
        const enemy = this.target?.entityId ? ai.getEntity(this.target.entityId) : null;
        if (!enemy || !enemy.isAlive()) {
            this._regroupOrStandDown(village, Boolean(this.target?.beast), 0.5);
            return;
        }

        const d = dist(this.x, this.y, enemy.x, enemy.y);

        // Do not chase a beast out of town into the wilds (it is not hunting us any more).
        const mem = this.memory;
        if (!enemy.raceDef.isCivilized && village && enemy.combatTargetId !== this.id && !this.campaignId &&
            dist(enemy.x, enemy.y, village.centerX + 0.5, village.centerY + 0.5) > Math.max(20, village.getUrbanRadius() + 6)) {
            mem.ignoreThreatId = enemy.id;
            mem.ignoreThreatTimer = 8;
            mem.ignoreThreatRace = enemy.race;
            this._regroupOrStandDown(village, true, 0.5);
            return;
        }

        // Give up on a foe we have not managed to hit for ~6 s (unreachable, outrunning us...) and ignore it for a while.
        if (mem.defendTargetId !== enemy.id) {
            mem.defendTargetId = enemy.id;
            mem.defendNoHitTimer = 0;
        }
        mem.defendNoHitTimer += dt;
        if (mem.defendNoHitTimer >= 6) {
            mem.ignoreThreatId = enemy.id;
            mem.ignoreThreatTimer = 10;
            mem.ignoreThreatRace = enemy.raceDef.isCivilized ? null : enemy.race;
            mem.defendNoHitTimer = 0;
            mem.defendTargetId = null;
            this._regroupOrStandDown(village, !enemy.raceDef.isCivilized, 0.5);
            return;
        }

        // Tactical Kiting for Archers / Elf Silver Volley / Guerrilla Harass when enemy melee closes in!
        const wantsKite = (clsDef?.kiteDist && (d < clsDef.kiteDist)) && (this.attackCooldown > 0.15);
        if (wantsKite && (tac?.kiteBonus || village?.activeDefense === 'guerrilla_harass' || this.unitClass === CombatClass.ARCHER)) {
            const dx = this.x - enemy.x;
            const dy = this.y - enemy.y;
            const len = Math.hypot(dx, dy) || 1;
            this._stepDirect(dt, ai, this.x + (dx / len) * 2.2, this.y + (dy / len) * 2.2);
            return;
        }

        // Giants (Crabzilla, Kraken, dragons...) are wider than a person: reach their body edge.
        if (d <= this.getReachTo(enemy, ai)) {
            if (this.attackCooldown <= 0) {
                this.facing = enemy.x >= this.x ? 1 : -1;
                const dmg = this.getDamage(ai);
                this.chargeReady = false;
                const pierce = tac?.armorPierce ?? 0;
                const moraleShock = (tac?.snipeLeader && enemy.role === 'leader') ? 22 : undefined;
                const killed = enemy.takeDamage(dmg, { armorPierce: pierce, moraleShock, source: this });
                mem.defendNoHitTimer = 0;

                // Visual ranged projectile or melee slash
                if (clsDef?.projectile) {
                    ai.vfx?.spawnProjectile?.(
                        this.x * ai.world.tileSize,
                        this.y * ai.world.tileSize - 4,
                        enemy.x * ai.world.tileSize,
                        enemy.y * ai.world.tileSize - 3,
                        clsDef.projectile
                    );
                } else {
                    const hitAng = Math.atan2(enemy.y - this.y, enemy.x - this.x);
                    ai.vfx?.spawnSlash?.(enemy.x * ai.world.tileSize, enemy.y * ai.world.tileSize - 3, hitAng, this.relic ? '#ffd166' : '#f8f9fa', this.relic ? 12 : 9);
                    ai.vfx?.spawnImpact?.(enemy.x * ai.world.tileSize, enemy.y * ai.world.tileSize - 3, this.relic ? '#ffd166' : '#ffe066');
                }

                // AoE Splash (Siege / Battlemage / Elf Verdant Storm)
                if (clsDef?.aoeRadius || tac?.applySlow) {
                    const rad = clsDef?.aoeRadius || 2.4;
                    ai._forEntitiesInRadius(enemy.x, enemy.y, rad, (other) => {
                        if (other.id !== enemy.id && other.isAlive() && ai._isHostilePair(this, other)) {
                            other.takeDamage(dmg * 0.42, { moraleShock: 9, sourceVillageId: this.villageId });
                            if (tac?.applySlow) other.slowTimer = 3.0;
                        }
                    });
                    if (tac?.applySlow) enemy.slowTimer = 3.0;
                }

                // Orc War Chant Lifesteal & Morale Boost!
                if (tac?.lifesteal && this.hp < this.maxHp) {
                    this.hp = Math.min(this.maxHp, this.hp + dmg * tac.lifesteal);
                }

                this._emitBloodHit(ai, enemy);
                sfxAt(ai, enemy.x, enemy.y)?.[COMBAT_SFX[clsDef?.projectile] ?? 'playSwordClash']?.();
                if (killed) {
                    this.awardKill(enemy, ai);
                    if (this.memory) this.memory.morale = Math.min(100, (this.memory.morale ?? 75) + 12);
                    // Leader death shocks enemy morale across their nearby squad!
                    if (enemy.role === 'leader') {
                        ai._forEntitiesInRadius(enemy.x, enemy.y, 10, (foe) => {
                            if (foe.isAlive() && foe.villageId === enemy.villageId && foe.memory) {
                                foe.memory.morale = Math.max(0, (foe.memory.morale ?? 75) - 32);
                            }
                        });
                    }
                }
                this.attackCooldown = atkCd;
            }
        } else {
            this.chargeReady = this.unitClass === CombatClass.CAVALRY && d > 3.5;
            this._moveToward(dt, ai, enemy.x, enemy.y, 120, tac?.forestStealth ? { preferForest: true } : null);
        }
    }

    // =========================================================================
    // Wild Animals & Monsters AI
    // =========================================================================
    _updateCreature(dt, ai) {
        // Herded animals stay peacefully inside their Corral wooden fence!
        if (this.corralId !== null) {
            let pen = null;
            for (const v of ai.villages) {
                const found = v.buildings.find((b) => b.id === this.corralId);
                if (found) { pen = found; break; }
            }
            if (!pen) {
                // Pen gone: the animal goes wild where it stands.
                this.corralId = null;
                this.homeX = this.x;
                this.homeY = this.y;
            } else {
                const pp = buildingDoorPoint(pen);
                const cx = pp.x;
                const cy = pp.y;
                if (this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + dt * 3.0);
                if (dist(this.x, this.y, cx, cy) > 0.55) {
                    this._stepDirect(dt, ai, cx + (simRandom() - 0.5) * 0.4, cy + (simRandom() - 0.5) * 0.4);
                }
                return;
            }
        }

        const beh = raceBehavior(this.race);
        const m = this.memory;
        if (this.homeX == null) {
            this.homeX = this.x;
            this.homeY = this.y;
        }
        this._tickCreatureTimers(dt, beh);

        // 0. Forest wardens walk up to burning forest and put it out (before fleeing the flames).
        if (beh.forestWarden && this._wardForest(dt, ai)) return;

        // 1. Danger map: burning ground and fresh god-power impact zones (fearless creatures only mind fire).
        const fireImmune = this.isFireImmune();
        const zones = !beh.fearless;
        if ((zones || !fireImmune) && ai.dangerAt(this.x, this.y, fireImmune, zones) > 0) {
            const src = ai.dangerSource(this.x, this.y, fireImmune, zones);
            if (src) {
                this._fleeFrom(dt, ai, beh, src.x, src.y, 'flee_danger');
                return;
            }
        }

        // 2. Threat response: courage (from aggression) vs the power of nearby threats.
        const threat = this._assessThreats(ai, beh);
        if (threat?.flee) {
            if (beh.group === 'herd') this._raiseHerdAlarm(ai, beh, threat.x, threat.y);
            this._fleeFrom(dt, ai, beh, threat.x, threat.y, 'flee');
            return;
        }
        // A herd member saw a threat: the whole herd runs from it.
        if (beh.group === 'herd' && m.alarmTimer > 0) {
            this._fleeFrom(dt, ai, beh, m.alarmX, m.alarmY, 'flee_herd');
            return;
        }
        m.fleeAng = null;

        // 3. Targets: ships (kraken), retaliation, guardian duty, forest wardens, pack / own prey.
        if (beh.shipHunter && this._huntShips(dt, ai, beh)) return;
        const target = this._chooseCreatureTarget(ai, beh);
        if (target) {
            this._engageTarget(dt, ai, beh, target);
            return;
        }

        // 4. Idle: lair, shade, flock / pack cohesion, home-range wandering.
        this.state = EntityState.IDLE;
        this.combatTargetId = null;
        this._creatureIdle(dt, ai, beh);
    }

    /** Creature timers: grudge, herd alarm and flight stamina (recovers 0.5 s per s). */
    _tickCreatureTimers(dt, beh) {
        const m = this.memory;
        if (m.attackedTimer > 0) m.attackedTimer = Math.max(0, m.attackedTimer - dt);
        if (m.alarmTimer > 0) m.alarmTimer = Math.max(0, m.alarmTimer - dt);
        if (m.fearTimer > 0) m.fearTimer = Math.max(0, m.fearTimer - dt);
        m.stamina = Math.min(beh.stamina, (m.stamina ?? beh.stamina) + dt * 0.5);
        if (m.winded && m.stamina >= beh.stamina * 0.5) m.winded = false;
    }

    /** Rough fighting power (HP x damage) used by creature threat assessment. */
    _combatPower() {
        let p = Math.max(1, this.hp) * Math.max(2, this.raceDef.damage);
        if (this.raceDef.isCivilized) {
            if (this.isChild()) p *= 0.3;
            else if (this.role === 'soldier' || this.role === 'leader') p *= 1.5;
        }
        return p;
    }

    /**
     * Threats within alertRange: anything hostile to this creature, whoever hit it recently and, for
     * skittish prey, citizens out hunting (noticed at HUNTER_NOTICE_FRACTION of the range). Returns null when there are none, else the power-weighted
     * threat centre and whether to flee: skittish prey always flees; others flee below fleeHp or when
     * the threats' power exceeds own power (plus 70% of nearby kin) x courage. Fearless never flee.
     */
    _assessThreats(ai, beh) {
        const m = this.memory;
        const range = beh.alertRange;
        const attacker = m.attackedTimer > 0 ? m.lastAttackerId : null;
        let pow = 0;
        let sx = 0;
        let sy = 0;
        let kin = 0;
        ai._forEntitiesInRadius(this.x, this.y, range, (o) => {
            if (o.id === this.id || !o.isAlive() || o.onVesselId != null) return;
            const d = dist(this.x, this.y, o.x, o.y);
            if (d > range) return;
            if (o.race === this.race && o.corralId === null && o.villageId === null) {
                kin += o._combatPower();
                return;
            }
            // Hunters stalk: prey only notices them at HUNTER_NOTICE_FRACTION of its alert range.
            const isThreat = o.id === attacker || ai._isHostilePair(o, this) ||
                (beh.skittish && o.raceDef.isCivilized && o.target?.kind === 'hunt' && d <= range * HUNTER_NOTICE_FRACTION);
            if (!isThreat) return;
            const p = o._combatPower();
            pow += p;
            sx += o.x * p;
            sy += o.y * p;
        });
        if (pow <= 0) return null;
        let flee = false;
        if (!beh.fearless) {
            if (beh.skittish) flee = true;
            else if (this.hp < this.maxHp * beh.fleeHp) flee = true;
            else if (pow > (this._combatPower() + kin * 0.7) * beh.courage * (this.prowlVillageId != null ? PROWL_COURAGE_MULT : 1)) flee = true;
        }
        return { flee, x: sx / pow, y: sy / pow };
    }

    /** Shared alarm: herd members within groupRange flee from (tx, ty) for the next 2.5 s. */
    _raiseHerdAlarm(ai, beh, tx, ty) {
        ai._forEntitiesInRadius(this.x, this.y, beh.groupRange, (o) => {
            if (o.id === this.id || o.race !== this.race || !o.isAlive() || o.corralId !== null) return;
            if (dist(this.x, this.y, o.x, o.y) > beh.groupRange) return;
            const om = o.memory;
            if (om.alarmTimer > 1.5) return;
            om.alarmX = tx;
            om.alarmY = ty;
            om.alarmTimer = 2.5;
        });
    }

    /** One flight step away from (fx, fy) along the best scored escape direction; drains stamina. */
    _fleeFrom(dt, ai, beh, fx, fy, intent = 'flee') {
        const m = this.memory;
        this.state = EntityState.IDLE;
        this.combatTargetId = null;
        m.intent = intent;
        // Remember where the danger was: wandering avoids that spot for a while (no walking straight back).
        m.fearX = fx;
        m.fearY = fy;
        m.fearTimer = CREATURE_FEAR_SECONDS;
        m.stamina = Math.max(0, (m.stamina ?? beh.stamina) - dt * 1.5);
        if (m.stamina <= 0) m.winded = true;
        this.path = [];
        const pick = this._pickFleePoint(ai, beh, fx, fy);
        if (!pick) {
            m.fleeAng = null;
            return;
        }
        m.fleeAng = pick.ang;
        this._stepDirect(dt, ai, pick.x, pick.y);
    }

    /** True if this creature may stand at (x, y): inside the map and walkable for its habitat. */
    _canStandAt(ai, x, y, fireImmune, sail) {
        const w = ai.world;
        if (x < 0.5 || y < 0.5 || x > w.width - 0.5 || y > w.height - 0.5) return false;
        return isTileWalkable(w, Math.floor(x), Math.floor(y), fireImmune, sail);
    }

    /**
     * Scored flee direction instead of a straight line: 12 headings, each scored on moving away from
     * the threat, a walkable step now and further on (no walking into walls / dead ends / the map edge),
     * staying out of water (land animals), danger (fire, impact zones), drifting back toward the home
     * range, favoured ground, and keeping the previous heading (no jitter). Null when cornered.
     */
    _pickFleePoint(ai, beh, fx, fy) {
        const m = this.memory;
        const w = ai.world;
        let ax = this.x - fx;
        let ay = this.y - fy;
        const al = Math.hypot(ax, ay);
        if (al < 0.01) {
            const a = (this.id * 2.39996) % (Math.PI * 2);
            ax = Math.cos(a);
            ay = Math.sin(a);
        } else {
            ax /= al;
            ay /= al;
        }
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        const land = this.habitat === HABITAT.LAND;
        const zones = !beh.fearless;
        const favored = this.raceDef.favoredBiomes || [];
        const hx = this.homeX ?? this.x;
        const hy = this.homeY ?? this.y;
        const hr = beh.lairRadius > 0 ? beh.lairRadius : beh.homeRadius;
        const dHome = dist(this.x, this.y, hx, hy);
        const isWaterAt = (x, y) => Boolean(w.getTile(Math.floor(x), Math.floor(y))?.isWater());
        let best = null;
        let bestScore = -Infinity;
        for (let k = 0; k < 12; k++) {
            const ang = (k * Math.PI) / 6;
            const dx = Math.cos(ang);
            const dy = Math.sin(ang);
            const x1 = this.x + dx * 1.2;
            const y1 = this.y + dy * 1.2;
            if (!this._canStandAt(ai, x1, y1, fireImmune, sail)) continue;
            const x2 = this.x + dx * 3;
            const y2 = this.y + dy * 3;
            const ok2 = this._canStandAt(ai, x2, y2, fireImmune, sail);
            let score = (dx * ax + dy * ay) * 3;
            if (!ok2) score -= 2.5;
            else if (!this._canStandAt(ai, this.x + dx * 5, this.y + dy * 5, fireImmune, sail)) score -= 1;
            if (land) {
                if (isWaterAt(x1, y1)) score -= 2;
                if (ok2 && isWaterAt(x2, y2)) score -= 1.5;
            }
            score -= ai.dangerAt(x1, y1, fireImmune, zones) * 3;
            if (ok2) {
                score -= ai.dangerAt(x2, y2, fireImmune, zones) * 1.5;
                if (dHome > hr * 0.6) score += ((dHome - dist(x2, y2, hx, hy)) / 3) * 0.8;
                const t2 = w.getTile(Math.floor(x2), Math.floor(y2));
                if (t2 && favored.includes(t2.type)) score += 0.4;
            }
            if (m.fleeAng != null) score += Math.cos(ang - m.fleeAng) * 0.8;
            if (score > bestScore) {
                bestScore = score;
                best = ok2 ? { x: x2, y: y2, ang } : { x: x1, y: y1, ang };
            }
        }
        return best;
    }

    /** Diurnal creatures rest at night, nocturnal ones by day (nf: world night factor, 1 = midnight). */
    _isResting(beh, nf) {
        if (this.prowlVillageId != null) return false; // a hungry pack on the prowl does not doze
        if (beh.activity === 'diurnal') return nf > 0.7;
        if (beh.activity === 'nocturnal') return nf < 0.3;
        return false;
    }

    /**
     * Picks the creature's foe: whoever hit it (retaliators), a monster attacking citizens / peaceful
     * animals nearby (guardians), a woodcutter in its grove (forest wardens), the pack leader's prey
     * (packs), else the nearest pursuable enemy. Bosses only chase within 2 x lairRadius of the lair
     * and notice intruders 4 tiles further while at home; resting predators and undead in daylight
     * notice less.
     */
    _chooseCreatureTarget(ai, beh) {
        const m = this.memory;
        if (beh.retaliate && m.attackedTimer > 0 && m.lastAttackerId != null) {
            const foe = ai.getEntity(m.lastAttackerId);
            if (foe && foe.isAlive() && foe.onVesselId == null && foe.race !== this.race && !foe.sheltered) {
                const d = dist(this.x, this.y, foe.x, foe.y);
                if (d < 9 && this._canPursue(ai, foe, d)) return foe;
            }
        }
        if (beh.guardian) {
            const monster = this._findMonsterAttackingAllies(ai, 7);
            if (monster) return monster;
        }
        if (beh.forestWarden) {
            const cutter = this._findWoodcutter(ai, 6);
            if (cutter) return cutter;
        }

        const nf = ai.world.getNightFactor?.() ?? 0;
        let range = beh.chaseRange;
        if (this._isResting(beh, nf)) range *= 0.7;
        if (this.prowlVillageId != null) range += PROWL_CHASE_BONUS;
        if (beh.undead && nf < 0.4) range = Math.min(range, 5);
        const lair = beh.lairRadius > 0;
        const leash = beh.lairRadius * 2;
        if (lair && dist(this.x, this.y, this.homeX, this.homeY) <= beh.lairRadius) range += 4;
        const prowling = this.prowlVillageId != null;
        const accept = (o, d) => this._canPursue(ai, o, d) && (!lair || dist(o.x, o.y, this.homeX, this.homeY) <= leash) &&
            (!prowling || d <= PROWL_ARMED_CONTACT || !isArmedCitizen(o));

        if (beh.group === 'pack') {
            const shared = this._packTarget(ai, beh, range + 4, accept);
            if (shared) return shared;
        }
        return ai.findNearestEnemyFor(this, range, false, accept);
    }

    /**
     * Pack focus: the lowest-id packmate (within groupRange) that is fighting leads; the others adopt
     * its target. Null when this creature leads or the leader's target is not one it may pursue.
     */
    _packTarget(ai, beh, maxD, accept) {
        let leader = null;
        ai._forEntitiesInRadius(this.x, this.y, beh.groupRange, (o) => {
            if (o.id === this.id || o.race !== this.race || !o.isAlive() || o.state !== EntityState.DEFEND || o.combatTargetId == null) return;
            if (dist(this.x, this.y, o.x, o.y) > beh.groupRange) return;
            if (!leader || o.id < leader.id) leader = o;
        });
        if (!leader) return null;
        if (this.state === EntityState.DEFEND && this.combatTargetId != null && this.id < leader.id) return null;
        const t = ai.getEntity(leader.combatTargetId);
        if (!t || !t.isAlive() || !ai._isHostilePair(this, t)) return null;
        const d = dist(this.x, this.y, t.x, t.y);
        return d <= maxD && accept(t, d) ? t : null;
    }

    /** Guardian duty: nearest hostile creature within range that is attacking a citizen or a peaceful creature. */
    _findMonsterAttackingAllies(ai, range) {
        let best = null;
        let bestD = Infinity;
        ai._forEntitiesInRadius(this.x, this.y, range, (o) => {
            if (o.race === this.race || !o.isAlive() || o.raceDef.isCivilized || !o.raceDef.isHostile) return;
            if (o.state !== EntityState.DEFEND || o.combatTargetId == null) return;
            const victim = ai.getEntity(o.combatTargetId);
            if (!victim || !victim.isAlive() || (!victim.raceDef.isCivilized && victim.raceDef.isHostile)) return;
            const d = dist(this.x, this.y, o.x, o.y);
            if (d > range || d >= bestD || !this._canPursue(ai, o, d)) return;
            best = o;
            bestD = d;
        });
        return best;
    }

    /** Forest warden: nearest citizen that felled a tree within the last 5 s inside the grove (range). */
    _findWoodcutter(ai, range) {
        const now = ai.world.tickCount;
        let best = null;
        let bestD = Infinity;
        ai._forEntitiesInRadius(this.x, this.y, range, (o) => {
            if (!o.isAlive() || !o.raceDef.isCivilized || o.onVesselId != null) return;
            const last = o.memory?.lastChopTick;
            if (last == null || now - last > 100) return;
            const d = dist(this.x, this.y, o.x, o.y);
            if (d > range || d >= bestD || !this._canPursue(ai, o, d)) return;
            best = o;
            bestD = d;
        });
        return best;
    }

    /** Most wounded ally within range: a citizen or peaceful creature neither side is hostile to. */
    _findWoundedAlly(ai, range) {
        let best = null;
        let bestMissing = 0;
        ai._forEntitiesInRadius(this.x, this.y, range, (o) => {
            if (o.id === this.id || !o.isAlive() || o.hp >= o.maxHp || o.onVesselId != null) return;
            if (!o.raceDef.isCivilized && o.raceDef.isHostile) return;
            if (dist(this.x, this.y, o.x, o.y) > range) return;
            if (ai._isHostilePair(this, o) || ai._isHostilePair(o, this)) return;
            const missing = 1 - o.hp / o.maxHp;
            if (missing > bestMissing) {
                bestMissing = missing;
                best = o;
            }
        });
        return best;
    }

    /** Chase / attack the chosen foe; packmates close in from their own side of the prey (surround). */
    _engageTarget(dt, ai, beh, target) {
        this.state = EntityState.DEFEND;
        this.combatTargetId = target.id;
        const d = dist(this.x, this.y, target.x, target.y);
        const reach = this.getReachTo(target, ai);
        if (this._chaseStalled(dt, target, d, reach)) {
            this._giveUpTarget(target);
            this.state = EntityState.IDLE;
            this.combatTargetId = null;
            this.path = [];
            this.stateTimer = 0;
            return;
        }
        if (d < reach) {
            if (this.attackCooldown <= 0) this._creatureStrike(ai, beh, target);
            return;
        }
        if (beh.group === 'pack' && d > reach + 1.2 && this._packmatesOn(ai, beh, target.id) > 0) {
            const ang = (this.id * 2.39996) % (Math.PI * 2);
            const off = Math.min(1.2, d * 0.4);
            this._moveToward(dt, ai, target.x + Math.cos(ang) * off, target.y + Math.sin(ang) * off);
            return;
        }
        this._moveToward(dt, ai, target.x, target.y);
    }

    /** Number of packmates within groupRange fighting the same target. */
    _packmatesOn(ai, beh, targetId) {
        let n = 0;
        ai._forEntitiesInRadius(this.x, this.y, beh.groupRange, (o) => {
            if (o.id !== this.id && o.race === this.race && o.isAlive() && o.combatTargetId === targetId && o.state === EntityState.DEFEND) n++;
        });
        return n;
    }

    /** A landed creature hit and its species' on-hit effects (race behaviour `onHit`). */
    _creatureStrike(ai, beh, target) {
        this.facing = target.x >= this.x ? 1 : -1;
        const killed = target.takeDamage(this.getDamage(ai), { source: this });
        this._emitBloodHit(ai, target);
        sfxAt(ai, target.x, target.y)?.playHit?.();
        if (killed) this.awardKill(target, ai);
        const fx = beh.onHit;
        if (fx) {
            if (fx.infect && target.race !== RaceId.DEMON && target.race !== RaceId.ZOMBIE && target.race !== RaceId.SKELETON && simRandom() < fx.infect) {
                target.infected = true;
            }
            if (fx.poison) {
                target.poisonTimer = fx.poison;
                sfxAt(ai, target.x, target.y)?.playPoisonHiss?.();
            }
            if (fx.freeze) {
                target.frozenTimer = fx.freeze;
                sfxAt(ai, target.x, target.y)?.playFrostShatter?.();
                const ft = ai.world.getTile(Math.floor(target.x), Math.floor(target.y));
                if (fx.snow && ft && ft.type !== TileType.LAVA) {
                    ft.type = TileType.SNOW;
                    ai.world.markDirty(ft);
                }
            }
            if (fx.ignite) {
                const tt = ai.world.getTile(Math.floor(target.x), Math.floor(target.y));
                if (tt && !tt.isWater()) ai.world.igniteTile(tt, fx.ignite);
            }
            if (fx.slow) target.slowTimer = Math.max(target.slowTimer, fx.slow);
        }
        // A forest warden's blow drives a woodcutter out of the grove: it drops the tree it was felling.
        if (beh.forestWarden && target.raceDef.isCivilized && target.isAlive()) target._abandonWoodcutting();
        this.attackCooldown = beh.attackCooldown;
        if (this.memory) {
            this.memory.chaseNoGain = 0;
            this.memory.chaseTime = 0;
        }
    }

    /** Citizen hit by a forest warden: stops felling, blacklists that tree for 30 s and re-decides. */
    _abandonWoodcutting() {
        const m = this.memory;
        if (!m) return;
        m.lastChopTick = null;
        if (this.target?.kind === 'resource' && this.target.resourceType === 'wood') {
            m.skipTargets.set(`t:${Math.floor(this.target.x)},${Math.floor(this.target.y)}`, 30);
            this.target = null;
            this.path = [];
            this.state = EntityState.IDLE;
            this.stateTimer = 0.3;
        }
    }

    /**
     * Forest warden firefighting: walks up to the nearest burning forest tile within 7 tiles and puts
     * it (and burning forest right next to it) out. True while busy with a fire.
     */
    _wardForest(dt, ai) {
        const w = ai.world;
        if (w.burningTiles.size === 0) return false;
        const tx = Math.floor(this.x);
        const ty = Math.floor(this.y);
        const R = 7;
        let best = null;
        let bestD = Infinity;
        for (let oy = -R; oy <= R; oy++) {
            for (let ox = -R; ox <= R; ox++) {
                const t = w.getTile(tx + ox, ty + oy);
                if (!t || !t.isBurning || t.type !== TileType.FOREST) continue;
                const d = dist(this.x, this.y, t.x + 0.5, t.y + 0.5);
                if (d < bestD && d <= R) {
                    bestD = d;
                    best = t;
                }
            }
        }
        if (!best) return false;
        this.state = EntityState.IDLE;
        this.combatTargetId = null;
        this.memory.intent = 'firefight';
        if (bestD <= 1.75) {
            for (let oy = -1; oy <= 1; oy++) {
                for (let ox = -1; ox <= 1; ox++) {
                    const t = w.getTile(best.x + ox, best.y + oy);
                    if (t?.isBurning && t.type === TileType.FOREST) w.extinguishTile(t);
                }
            }
            ai.vfx?.spawnBurst?.((best.x + 0.5) * w.tileSize, (best.y + 0.5) * w.tileSize, 4, { color: '#90e0ef', minSpeed: 4, maxSpeed: 14, size: 1.5, life: 0.5, gravity: 20 });
            return true;
        }
        // Stop next to the flames rather than walking into them.
        const cx = best.x + 0.5;
        const cy = best.y + 0.5;
        const k = 1.2 / Math.max(0.01, bestD);
        this._moveToward(dt, ai, cx + (this.x - cx) * k, cy + (this.y - cy) * k);
        return true;
    }

    /**
     * Ship hunter (kraken): attacks the nearest vessel within 9 tiles (and within 2 x lairRadius of
     * its lair); a sunk vessel is wrecked and its passengers washed ashore. True while engaged.
     */
    _huntShips(dt, ai, beh) {
        if (!ai.vessels || ai.vessels.length === 0) return false;
        const leash = beh.lairRadius > 0 ? beh.lairRadius * 2 : Infinity;
        let best = null;
        let bestD = 9;
        for (const s of ai.vessels) {
            const d = dist(this.x, this.y, s.x, s.y);
            if (d < bestD && dist(s.x, s.y, this.homeX ?? this.x, this.homeY ?? this.y) <= leash) {
                bestD = d;
                best = s;
            }
        }
        if (!best) return false;
        this.state = EntityState.DEFEND;
        this.combatTargetId = null;
        this.memory.intent = 'hunt_ship';
        const reach = this.getAttackRange(ai) + this.getBodyRadius() + (best.isLarge ? 0.6 : 0.3);
        if (bestD < reach) {
            if (this.attackCooldown <= 0) {
                this.facing = best.x >= this.x ? 1 : -1;
                const sunk = best.takeDamage(this.getDamage(ai));
                sfxAt(ai, best.x, best.y)?.playHit?.();
                ai.vfx?.spawnBurst?.(best.x * ai.world.tileSize, best.y * ai.world.tileSize, 5, { color: '#caf0f8', minSpeed: 8, maxSpeed: 24, size: 1.5, life: 0.5, gravity: 40 });
                this.attackCooldown = beh.attackCooldown;
                if (sunk) {
                    ai.vfx?.spawnExplosion?.(best.x * ai.world.tileSize, best.y * ai.world.tileSize, 0.7);
                    ai.world.logEvent('☠', 'event.shipwreck', `${ai.getVillage(best.villageId)?.name ?? this.name}`, best.x, best.y);
                    ai._discardVessel(best);
                    this.awardKill(best, ai);
                }
            }
        } else {
            this._moveToward(dt, ai, best.x, best.y);
        }
        return true;
    }

    /** Idle creature: return to the lair, seek shade (undead by day), keep with the group, wander. */
    _creatureIdle(dt, ai, beh) {
        const m = this.memory;
        if (beh.grazer && this.hp < this.maxHp) {
            const t = ai.world.getTile(Math.floor(this.x), Math.floor(this.y));
            if (t && (t.type === TileType.GRASS || t.type === TileType.SAND)) this.hp = Math.min(this.maxHp, this.hp + dt * 2.5);
        }
        if (beh.lairRadius > 0) {
            if (dist(this.x, this.y, this.homeX, this.homeY) > beh.lairRadius) {
                m.intent = 'return_lair';
                this._moveToward(dt, ai, this.homeX, this.homeY, 120);
                return;
            }
            if (this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.01 * dt);
        }
        const nf = ai.world.getNightFactor?.() ?? 0;
        // Undead lurk in forest shade through the day.
        if (beh.undead && nf < 0.4 && this._isShaded(ai)) {
            m.intent = 'lurk';
            this.path = [];
            return;
        }
        if (beh.undead && nf < 0.4 && !this._isShaded(ai)) {
            if (this.stateTimer <= 0 || !m.shade) {
                m.shade = this._nearestTileOfType(ai, TileType.FOREST, 8);
                this.stateTimer = 2;
            }
            if (m.shade) {
                m.intent = 'seek_shade';
                this._moveToward(dt, ai, m.shade.x + 0.5, m.shade.y + 0.5);
                return;
            }
        } else {
            m.shade = null;
        }
        this._followPath(dt, ai);
        // Sea creatures keep swimming: a new patrol leg as soon as the last one is reached.
        if (this.stateTimer <= 0 || (this.path.length === 0 && this.isAquatic())) {
            const resting = this._isResting(beh, nf);
            this._chooseWanderGoal(ai, beh, resting);
            this.stateTimer = (1.8 + simRandom() * 2.0) * (resting ? 2 : 1);
        }
    }

    /**
     * Next wander leg: back toward home when outside the home range (lair radius for bosses; 60%
     * while resting), toward the group centre for herds / packs that drifted apart, toward a distant
     * mate for solitary breeders (the pair then shares a home), else a biome-weighted step.
     */
    _chooseWanderGoal(ai, beh, resting) {
        const m = this.memory;
        const hr = (beh.lairRadius > 0 ? beh.lairRadius : beh.homeRadius) * (resting ? 0.6 : 1);
        if (dist(this.x, this.y, this.homeX, this.homeY) > hr) {
            m.intent = 'return_home';
            this._pickRandomStep(ai, this.homeX, this.homeY, Math.max(2, hr * 0.4), beh);
            const goal = this.path[0];
            if (goal) this._navigateTo(ai, goal.x, goal.y, 240);
            // Home cut off (water rose, town walls, too far round): settle a new home range here.
            if (this.path.length === 0) {
                this.homeX = this.x;
                this.homeY = this.y;
            }
            return;
        }
        m.intent = 'wander';
        if (beh.group) {
            const c = this._groupCentroid(ai, beh);
            if (c && dist(this.x, this.y, c.x, c.y) > (beh.group === 'pack' ? 4 : 2.5)) {
                this._walkTo(ai, c.x + (simRandom() - 0.5) * 2, c.y + (simRandom() - 0.5) * 2);
                return;
            }
        } else if (this.raceDef.rangeTiles > 0 && this.age >= this.maxAge * 0.14) {
            // Solitary breeders drift toward a distant mate so pairs can form; the pair shares a home.
            const mate = ai.findNearestSameRace(this, 16);
            if (mate && mate.corralId === null && dist(this.x, this.y, mate.x, mate.y) > 3 && simRandom() < 0.5) {
                this._walkTo(ai, mate.x + (simRandom() - 0.5) * 2, mate.y + (simRandom() - 0.5) * 2);
                if (mate.homeX != null) {
                    this.homeX = (this.homeX + mate.homeX) * 0.5;
                    this.homeY = (this.homeY + mate.homeY) * 0.5;
                }
                return;
            }
        }
        this._pickRandomStep(ai, this.x, this.y, resting ? 2.5 : (beh.group === 'herd' ? 3 : 5), beh);
    }

    /** Centre of this creature's group (same race, wild) within groupRange (x1.5 for packs), or null. */
    _groupCentroid(ai, beh) {
        const r = beh.group === 'pack' ? beh.groupRange * 1.5 : beh.groupRange;
        let sx = 0;
        let sy = 0;
        let n = 0;
        ai._forEntitiesInRadius(this.x, this.y, r, (o) => {
            if (o.id === this.id || o.race !== this.race || !o.isAlive() || o.corralId !== null) return;
            if (dist(this.x, this.y, o.x, o.y) > r) return;
            sx += o.x;
            sy += o.y;
            n++;
        });
        return n > 0 ? { x: sx / n, y: sy / n } : null;
    }

    /** Nearest walkable tile of `type` within maxR (ring search, closest tile of the first ring hit), or null. */
    _nearestTileOfType(ai, type, maxR = 8) {
        const w = ai.world;
        const tx = Math.floor(this.x);
        const ty = Math.floor(this.y);
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        for (let r = 1; r <= maxR; r++) {
            let best = null;
            let bestD = Infinity;
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const t = w.getTile(tx + dx, ty + dy);
                    if (!t || t.type !== type || t.isBurning || !isTileWalkable(w, t.x, t.y, fireImmune, sail)) continue;
                    const d = dx * dx + dy * dy;
                    if (d < bestD) {
                        bestD = d;
                        best = { x: t.x, y: t.y };
                    }
                }
            }
            if (best) return best;
        }
        return null;
    }

    /**
     * Target filter for creatures: skips blacklisted targets and ones standing where this creature
     * cannot go (deep water for land animals, land for sea creatures) unless already within reach.
     * Wild predators (those with a prey list, unlike prey-null monsters) do not stalk people inside a
     * town's territory: they take lone travellers and livestock-free game in the wilds instead.
     */
    _canPursue(ai, other, d) {
        if (this._isSkippedTarget(`e:${other.id}`)) return false;
        // People sheltering inside a building are out of reach.
        if (other.sheltered) return false;
        const reach = this.getReachTo(other, ai);
        if (d < reach) return true;
        // No hopeless chase of a faster creature that is not its prey and is not fighting anyone (a bear
        // seeing off a fox or a direwolf ran 20 s legs after quarry it could never catch): only up close.
        // One that is fighting (this creature, a villager, a sheep) stands its ground, so guardians,
        // retaliators and defenders still go for it.
        if (!other.raceDef?.isCivilized && !(Array.isArray(this.raceDef.prey) && this.raceDef.prey.includes(other.race)) &&
            other.combatTargetId == null && d > reach + CHASE_FASTER_CONTACT &&
            other.getSpeed(ai) > this.getSpeed(ai) * 1.05) return false;
        const t = ai.world.getTile(Math.floor(other.x), Math.floor(other.y));
        if (!t) return false;
        // Predators leave people inside a village territory alone, except a pack prowling that village.
        if (other.raceDef?.isCivilized && t.zoneOwner != null && Array.isArray(this.raceDef.prey) && this.prowlVillageId !== other.villageId) return false;
        return isTileWalkable(ai.world, t.x, t.y, this.isFireImmune(), this.canSail(ai));
    }

    /**
     * Give-up timer for a creature's chase of `target`. Stalled time grows while the creature neither
     * gets closer (best distance improved by >= 0.5 tile) nor moves 0.5 tile itself, i.e. it is stuck
     * at a river bank / wall; outrunning prey keeps it running and does not count. True after
     * CREATURE_GIVE_UP_SECONDS stalled, or CREATURE_CHASE_MAX_SECONDS without landing a hit.
     */
    _chaseStalled(dt, target, d, reach) {
        const m = this.memory;
        if (!m) return false;
        if (m.chaseTargetId !== target.id) {
            m.chaseTargetId = target.id;
            m.chaseBest = d;
            m.chaseNoGain = 0;
            m.chaseTime = 0;
            m.chaseX = this.x;
            m.chaseY = this.y;
            return false;
        }
        if (d < reach) return false;
        m.chaseTime += dt;
        if (m.chaseTime >= CREATURE_CHASE_MAX_SECONDS) return true;
        if (d < m.chaseBest - 0.5 || Math.hypot(this.x - m.chaseX, this.y - m.chaseY) >= 0.5) {
            m.chaseBest = Math.min(m.chaseBest, d);
            m.chaseX = this.x;
            m.chaseY = this.y;
            m.chaseNoGain = 0;
            return false;
        }
        m.chaseNoGain += dt;
        return m.chaseNoGain >= CREATURE_GIVE_UP_SECONDS;
    }

    /** Blacklists a target for CREATURE_BLACKLIST_SECONDS (see _canPursue). */
    _giveUpTarget(target) {
        const m = this.memory;
        if (!m) return;
        m.skipTargets.set(`e:${target.id}`, CREATURE_BLACKLIST_SECONDS);
        m.chaseTargetId = null;
        m.chaseNoGain = 0;
        m.chaseTime = 0;
    }

    // =========================================================================
    // Resource Search & Navigation Helpers
    // =========================================================================
    _findNearestResource(ai, village) {
        const world = ai.world;
        const gate = village.getGateNeeds ? village.getGateNeeds(ai.aiTick) : { short: {} };
        const needFood = village.resources.food < Math.max(20, village.population * 3.5);
        const needWood = village.resources.wood < 32 || Boolean(gate.short.wood);
        const needStone = village.resources.stone < 24 || Boolean(gate.short.stone);
        const keeper = Boolean(raceCulture(this.race)?.forestKeeper);
        const greedy = Boolean(this.personality && PERSONALITY_DEFS[this.personality]?.preferRare);

        // Check Farm buildings first ONLY when food is genuinely low
        if (needFood) {
            for (const b of village.buildings) {
                if (b.type === BuildingType.FARM && b.constructed && !this._isSkippedTarget(`t:${b.x},${b.y}`)) {
                    return { kind: 'resource', resourceType: 'food', ...buildingDoorPoint(b) };
                }
            }
        }

        // Smart balanced economy: prioritize whichever resource the village actually lacks!
        let best = null;
        let bestScore = -Infinity;
        const scanRadius = 28 + village.techLevel * 5;

        for (let i = 0; i < 48; i++) {
            const rx = Math.floor(village.centerX + (simRandom() - 0.5) * scanRadius);
            const ry = Math.floor(village.centerY + (simRandom() - 0.5) * scanRadius);
            const t = world.getTile(rx, ry);
            if (!t || t.type === TileType.LAVA) continue;
            if (this._isSkippedTarget(`t:${rx},${ry}`)) continue;
            // Allow coastal / boating citizens to harvest marine & freshwater nodes!
            if (t.isWater() && !(this.canSail(ai) || t.type === TileType.SHALLOW_WATER)) continue;
            const d = dist(this.x, this.y, rx + 0.5, ry + 0.5);

            let resType = null;
            let value = 0;

            if (t.resource) {
                if (t.resource === 'crystal') {
                    resType = 'crystal';
                    value = gate.short.crystal ? 56 : ((needWood || needStone) ? 14 : 34);
                } else if (t.resource === 'gold') {
                    resType = 'gold';
                    value = gate.short.gold ? 56 : ((needWood || needStone) ? 12 : 30);
                } else if (t.resource === 'iron') {
                    resType = 'iron';
                    value = gate.short.iron ? 60 : ((needWood || needStone) ? 12 : 26);
                } else if (t.resource === 'herb') {
                    resType = 'herb';
                    value = (village.resources.herb ?? 0) < 10 ? 28 : 14;
                } else if (t.resource === 'pearl') {
                    resType = 'gold';
                    value = (this.canSail(ai) || t.type === TileType.SHALLOW_WATER) ? 32 : 0;
                } else if (t.resource === 'fish') {
                    resType = 'food';
                    value = needFood ? 38 : 14;
                } else if (t.resource === 'kelp') {
                    resType = 'herb';
                    value = (village.resources.herb ?? 0) < 12 ? 22 : 10;
                } else {
                    resType = 'food';
                    value = needFood ? 36 : 4;
                }
            } else if (t.type === TileType.FOREST) {
                // Forest keepers (elves) let a tree with one harvest left recover.
                if (keeper && (t.resourceAmount ?? 4) <= 1) continue;
                resType = 'wood';
                value = needWood ? 36 : 10;
            } else if (t.type === TileType.MOUNTAIN) {
                resType = 'stone';
                value = village.resources.stone < 10 || gate.short.stone ? 54 : (needStone ? 42 : 12);
            } else if (t.type === TileType.GRASS && needFood) {
                resType = 'food';
                value = 24;
            }

            if (resType) {
                if (greedy && (resType === 'gold' || resType === 'crystal' || resType === 'iron')) value += 14; // greedy: rare ore
                const score = value - d * 0.85;
                if (score > bestScore) {
                    bestScore = score;
                    best = { kind: 'resource', resourceType: resType, x: rx + 0.5, y: ry + 0.5 };
                }
            }
        }
        // Surveyed deposits of whatever blocks the next era (random sampling rarely hits an ore node).
        if (village.getResourceSurvey && (gate.short.iron || gate.short.gold || gate.short.crystal || gate.short.stone)) {
            const survey = village.getResourceSurvey(world, ai.aiTick * 0.05);
            const consider = (list, resType, value) => {
                for (let i = 0; i < Math.min(3, list.length); i++) {
                    const n = list[i];
                    if (this._isSkippedTarget(`t:${n.x},${n.y}`)) continue;
                    const score = value - dist(this.x, this.y, n.x + 0.5, n.y + 0.5) * 0.85;
                    if (score > bestScore) {
                        bestScore = score;
                        best = { kind: 'resource', resourceType: resType, x: n.x + 0.5, y: n.y + 0.5 };
                    }
                }
            };
            if (gate.short.iron) consider(survey.iron, 'iron', 60);
            if (gate.short.gold) consider(survey.gold, 'gold', 56);
            if (gate.short.crystal) consider(survey.crystal, 'crystal', 56);
            if (gate.short.stone) consider(survey.rock, 'stone', 54);
        }
        return best;
    }

    /** Movement domain from race data: 'land' | 'amphibious' | 'aquatic' | 'flying'. */
    get habitat() {
        return this.raceDef?.habitat || HABITAT.LAND;
    }

    isAquatic() {
        return this.habitat === HABITAT.AQUATIC;
    }

    /**
     * Deep-water movement mode passed to the walkability / A* helpers: SWIM_ONLY for aquatic races
     * (water only), true for amphibious and flying races, otherwise the village's boats.
     */
    canSail(ai = null) {
        const hab = this.habitat;
        if (hab === HABITAT.AQUATIC) return SWIM_ONLY;
        if (hab !== HABITAT.LAND) return true;
        if (ai && this.villageId !== null) {
            return Boolean(ai.getVillage(this.villageId)?.hasBoats);
        }
        return false;
    }

    /** Unified A* path setter replacing raw straight-line assignments that caused beach/wall clumping. */
    /**
     * Goals that fall on a blocked building-footprint tile are moved to where a person can actually
     * stand: the footprint edge facing this unit, or the door.
     */
    _resolveGoal(ai, gx, gy) {
        const w = ai.world;
        const tx = Math.floor(gx);
        const ty = Math.floor(gy);
        const t = w.tiles?.[ty]?.[tx];
        if (!t || !t.blocked) return null;
        const b = buildingAtTile(w, tx, ty);
        if (!b) return null;
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        return buildingApproachPoint(b, this.x, this.y, (x, y) => isTileWalkable(w, x, y, fireImmune, sail));
    }

    /** Stand point for visiting / working at a building (edge facing this unit, door as fallback). */
    _buildingStandPoint(ai, b) {
        const w = ai.world;
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        return buildingApproachPoint(b, this.x, this.y, (x, y) => isTileWalkable(w, x, y, fireImmune, sail));
    }

    /** Clamps a point to the playable map (half a tile inside the border). */
    _clampToMap(ai, x, y, margin = 0.5) {
        const w = ai.world;
        return {
            x: Math.max(margin, Math.min(w.width - margin, x)),
            y: Math.max(margin, Math.min(w.height - margin, y)),
        };
    }

    /** Centre of the nearest walkable tile within `radius` tiles of (x, y), or null. */
    _nearestWalkable(ai, x, y, radius = 2) {
        const w = ai.world;
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        const cx = Math.floor(x);
        const cy = Math.floor(y);
        let best = null;
        let bestD = Infinity;
        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                const tx = cx + dx;
                const ty = cy + dy;
                if (!isTileWalkable(w, tx, ty, fireImmune, sail)) continue;
                const d = Math.hypot(tx + 0.5 - x, ty + 0.5 - y);
                if (d < bestD) {
                    bestD = d;
                    best = { x: tx + 0.5, y: ty + 0.5 };
                }
            }
        }
        return best;
    }

    /**
     * Sets a single hand-picked waypoint (leisure, play, patrol, visits): clamped to the map, moved off
     * building footprints and onto a walkable tile. Blocked straight-line steps toward it are routed
     * around by `_followPath`. Returns false (path left empty) when no walkable spot is nearby.
     */
    _walkTo(ai, x, y) {
        const w = ai.world;
        let p = this._clampToMap(ai, x, y);
        const fixed = this._resolveGoal(ai, p.x, p.y);
        if (fixed) p = this._clampToMap(ai, fixed.x, fixed.y);
        if (!isTileWalkable(w, Math.floor(p.x), Math.floor(p.y), this.isFireImmune(), this.canSail(ai))) {
            p = this._nearestWalkable(ai, p.x, p.y, 2);
            if (!p) {
                this.path = [];
                return false;
            }
        }
        this.path = [p];
        this.pathGoal = null;
        if (this.memory) this.memory.blockedReplans = 0;
        return true;
    }

    /**
     * The straight step toward the next waypoint is blocked (building corner, water): route around it
     * with A* to the path's final goal. After repeated failures the path is dropped and an idle
     * citizen re-decides at once instead of freezing until its timer runs out.
     */
    _detourBlocked(ai, goal) {
        if (!this.raceDef.isCivilized || !this.memory) return;
        const m = this.memory;
        if ((m.blockedReplans ?? 0) < 2) {
            m.blockedReplans = (m.blockedReplans ?? 0) + 1;
            let gx = goal.x;
            let gy = goal.y;
            const fixed = this._resolveGoal(ai, gx, gy);
            if (fixed) {
                gx = fixed.x;
                gy = fixed.y;
            }
            const p = findPath(ai.world, this.x, this.y, gx, gy, this.isFireImmune(), 120, this.canSail(ai));
            if (p.length > 0) {
                this.path = p;
                return;
            }
        }
        m.blockedReplans = 0;
        this.path = [];
        if (this.state === EntityState.IDLE) this.stateTimer = 0;
    }

    /**
     * Generic no-progress safeguard for citizens: time spent trying to move without getting 0.5 tile
     * away from the last progress anchor. Every NO_PROGRESS_REPLAN seconds the route is dropped and
     * re-planned (idle citizens also re-decide); `_stateRest` uses the same counter as a safety net.
     */
    _trackProgress(dt) {
        const m = this.memory;
        const tried = this._triedMove === true;
        this._triedMove = false;
        if (m.progressX === undefined) {
            m.progressX = this.x;
            m.progressY = this.y;
            m.noProgress = 0;
            m.noProgressReplans = 0;
        }
        if (Math.hypot(this.x - m.progressX, this.y - m.progressY) >= 0.5) {
            m.progressX = this.x;
            m.progressY = this.y;
            m.noProgress = 0;
            m.noProgressReplans = 0;
            return;
        }
        if (!tried) {
            m.noProgress = Math.max(0, m.noProgress - dt * 0.5);
            return;
        }
        m.noProgress += dt;
        if (m.noProgress >= NO_PROGRESS_REPLAN * (m.noProgressReplans + 1)) {
            m.noProgressReplans++;
            if (this.state !== EntityState.DEFEND) {
                this.path = [];
                this.pathGoal = null;
                this.pathCooldown = 0;
                m.blockedReplans = 0;
                if (this.state === EntityState.IDLE) this.stateTimer = 0;
            }
        }
    }

    /** A* options for citizens: route around live danger zones (god-power impacts) as well. */
    _pathOptions(ai, options) {
        if (!this.raceDef.isCivilized || !ai.dangerZones || ai.dangerZones.length === 0) return options;
        return { ...(options || {}), dangerZones: ai.dangerZones };
    }

    _navigateTo(ai, gx, gy, maxNodes = 84, options = null) {
        options = this._pathOptions(ai, options);
        const w = ai.world;
        const fixed = this._resolveGoal(ai, gx, gy);
        if (fixed) {
            gx = fixed.x;
            gy = fixed.y;
        }
        const cx = Math.max(1.2, Math.min(w.width - 1.2, gx));
        const cy = Math.max(1.2, Math.min(w.height - 1.2, gy));
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        const path = findPath(w, this.x, this.y, cx, cy, fireImmune, maxNodes, sail, options);
        if (path.length > 0) {
            this.path = straightenPath(w, this.x, this.y, path, fireImmune, sail, options);
        } else if (dist(this.x, this.y, cx, cy) <= 3.5 && isTileWalkable(w, Math.floor(cx), Math.floor(cy), fireImmune, sail)) {
            this.path = [{ x: cx, y: cy }];
        } else {
            this.path = [];
        }
    }

    _moveToward(dt, ai, gx, gy, maxNodes = 84, options = null) {
        const fixed = this._resolveGoal(ai, gx, gy);
        if (fixed) {
            gx = fixed.x;
            gy = fixed.y;
        }
        // Goals off the map are unreachable (findPath returns nothing): aim at the nearest in-bounds point.
        gx = Math.max(0.5, Math.min(ai.world.width - 0.5, gx));
        gy = Math.max(0.5, Math.min(ai.world.height - 0.5, gy));
        const fireImmune = this.isFireImmune();
        const sail = this.canSail(ai);
        // Direct steering if close and walkable; a blocked straight step (e.g. a footprint corner in
        // between) falls through to A* instead of standing still.
        if (dist(this.x, this.y, gx, gy) <= 1.8 && isTileWalkable(ai.world, Math.floor(gx), Math.floor(gy), fireImmune, sail)) {
            if (this._stepDirect(dt, ai, gx, gy) || !this.raceDef.isCivilized) return;
        }

        // A route computed for a different goal is stale: drop it and re-plan.
        if (this.path.length > 0 && (!this.pathGoal || dist(this.pathGoal.x, this.pathGoal.y, gx, gy) > 1)) {
            this.path = [];
        }
        if (this.path.length === 0 && this.pathCooldown <= 0) {
            const opts = this._pathOptions(ai, options);
            this.path = straightenPath(ai.world, this.x, this.y, findPath(ai.world, this.x, this.y, gx, gy, fireImmune, maxNodes, sail, opts), fireImmune, sail, opts);
            this.pathGoal = { x: gx, y: gy };
            this.pathCooldown = 0.65 + simRandom() * 0.35;
        }

        if (this.path.length > 0) {
            this._followPath(dt, ai);
        } else {
            this._stepDirect(dt, ai, gx, gy);
        }
    }

    _followPath(dt, ai) {
        if (this.path.length === 0) return;
        let wp = this.path[0];
        // A hand-set waypoint inside a building footprint: retarget it to the reachable edge / door.
        const fixed = this._resolveGoal(ai, wp.x, wp.y);
        if (fixed) {
            wp = { x: fixed.x, y: fixed.y };
            this.path[0] = wp;
        }
        const goal = this.path[this.path.length - 1];
        // The whole step is walked even when it passes a waypoint: stopping at each one made people
        // stutter along their route.
        for (let k = 0, left = dt; k < 4; k++) {
            this._stepLeft = 0;
            if (!this._stepDirect(left, ai, wp.x, wp.y)) {
                this._detourBlocked(ai, goal);
                return;
            }
            if (dist(this.x, this.y, wp.x, wp.y) >= 0.25) return;
            this.path.shift();
            if (this.memory) this.memory.blockedReplans = 0;
            left = this._stepLeft;
            if (left <= 0.02 || this.path.length === 0 || this._resolveGoal(ai, this.path[0].x, this.path[0].y)) return;
            wp = this.path[0];
        }
    }

    /** True while an idle walk is close enough to its end to be worth finishing (see TRIP_GRACE). */
    _tripOn() {
        if (this.path.length === 0 || this.stateTimer < -TRIP_GRACE) return false;
        let d = 0;
        let x = this.x;
        let y = this.y;
        for (const p of this.path) {
            d += dist(x, y, p.x, p.y);
            x = p.x;
            y = p.y;
        }
        return d / Math.max(0.3, this.getSpeed()) <= TRIP_GRACE;
    }

    /** One straight step toward (tx, ty). Returns false when the step is blocked (the path is dropped). */
    _stepDirect(dt, ai, tx, ty) {
        const dx = tx - this.x;
        const dy = ty - this.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.02) return true;
        this._triedMove = true;

        // Real-world physics: swimming in shallow water is slower unless riding a boat
        const sail = this.canSail(ai);
        const curTile = ai.world.getTile(Math.floor(this.x), Math.floor(this.y));
        const waterMod =
            curTile && curTile.type === TileType.SHALLOW_WATER ? (sail ? 1.0 : 0.58) :
            curTile && curTile.type === TileType.DEEP_WATER ? 1.15 : 1.0;

        const pace = this.getSpeed(ai) * waterMod;
        const step = Math.min(d, pace * dt);
        this._stepLeft = pace > 0 ? dt - step / pace : 0;
        const nx = this.x + (dx / d) * step;
        const ny = this.y + (dy / d) * step;

        // Units caught inside a footprint (site laid out under them) may always walk out of it.
        let canStep = isTileWalkable(ai.world, Math.floor(nx), Math.floor(ny), this.isFireImmune(), sail) ||
            (curTile?.blocked && isTerrainWalkable(ai.world, Math.floor(nx), Math.floor(ny), this.isFireImmune(), sail));
        // Nobody walks into flames (but anyone may always walk out of them); citizens re-route via A*.
        if (canStep && !curTile?.isBurning && !this.isFireImmune()) {
            const next = ai.world.getTile(Math.floor(nx), Math.floor(ny));
            if (next?.isBurning) canStep = false;
        }
        if (canStep) {
            if (Math.abs(dx) > 0.02) this.facing = dx >= 0 ? 1 : -1;
            this.x = Math.max(0.2, Math.min(ai.world.width - 0.2, nx));
            this.y = Math.max(0.2, Math.min(ai.world.height - 0.2, ny));
            // Subtle sand/snow footprint dust trail
            if (ai.vfx && curTile && (curTile.type === TileType.SAND || curTile.type === TileType.SNOW) && Math.random() < 0.06) {
                ai.vfx.spawnBurst(this.x * ai.world.tileSize, this.y * ai.world.tileSize + 2, 1, {
                    color: curTile.type === TileType.SNOW ? 'rgba(130,155,175,0.65)' : 'rgba(145,115,65,0.6)',
                    minSpeed: 0,
                    maxSpeed: 2,
                    size: 1.5,
                    life: 1.8,
                    gravity: 0,
                });
            }
            return true;
        }
        this.path = [];
        return false;
    }

    /**
     * Random wander leg within `radius` of (cx, cy), restricted by habitat. With creature behaviour
     * `beh`, up to 4 valid candidates are scored (favoured biome, inside the home range, no danger)
     * and the best one is taken; without it (citizens) the first valid one.
     */
    _pickRandomStep(ai, cx, cy, radius, beh = null) {
        const sail = this.canSail(ai);
        const hab = this.habitat;
        const w = ai.world;

        // Amphibious creatures stranded far from the shore head back to it first; with no shore in
        // reach at all they roam like land animals until they find one (instead of freezing).
        let leashed = hab === HABITAT.AMPHIBIOUS;
        if (leashed && this._shoreDistance(ai, this.x, this.y, SHORE_LEASH + 1) > SHORE_LEASH) {
            const shore = this._nearestShoreTile(ai, 14, true);
            if (shore) {
                this.path = [{ x: shore.x + 0.5, y: shore.y + 0.5 }];
                return;
            }
            if (!this._nearestShoreTile(ai, 14)) leashed = false;
        }

        // Habitat decides which tiles a wander step may end on: aquatic = water only, land = dry land
        // only, amphibious = land or water near the shore, flying = anything (land preferred).
        let best = null;
        let bestScore = -Infinity;
        let valid = 0;
        for (let attempt = 0; attempt < 12; attempt++) {
            const tx = Math.floor(cx + (simRandom() - 0.5) * radius * 2);
            const ty = Math.floor(cy + (simRandom() - 0.5) * radius * 2);
            const tile = w.getTile(tx, ty);
            if (!tile) continue;
            const water = tile.isWater();
            if (hab === HABITAT.AQUATIC && !water) continue;
            if (hab === HABITAT.LAND && water) continue;
            if (hab === HABITAT.FLYING && water && attempt < 6) continue;
            if (leashed && this._shoreDistance(ai, tx, ty, SHORE_LEASH + 1) > SHORE_LEASH) continue;
            if (isTileWalkable(w, tx, ty, this.isFireImmune(), sail)) {
                if (!beh) {
                    this.path = [{ x: tx + 0.5, y: ty + 0.5 }];
                    return;
                }
                const score = this._wanderScore(ai, beh, tile);
                if (score > bestScore) {
                    bestScore = score;
                    best = { x: tx + 0.5, y: ty + 0.5 };
                }
                if (++valid >= 4) break;
            }
        }
        if (best) this.path = [best];
    }

    /** Wander-candidate score: favoured biome, staying inside the home range, avoiding danger. */
    _wanderScore(ai, beh, tile) {
        const fireImmune = this.isFireImmune();
        let s = simRandom();
        if (this.raceDef.favoredBiomes?.includes(tile.type)) s += 2;
        const hr = beh.lairRadius > 0 ? beh.lairRadius : beh.homeRadius;
        const dh = dist(tile.x + 0.5, tile.y + 0.5, this.homeX ?? this.x, this.homeY ?? this.y);
        if (dh > hr) s -= (dh - hr) * 0.5;
        s -= ai.dangerAt(tile.x + 0.5, tile.y + 0.5, fireImmune, !beh.fearless) * 3;
        if (this._fearedSpot(tile.x + 0.5, tile.y + 0.5)) s -= 4;
        // Undead keep to forest shade by day.
        if (beh.undead && (ai.world.getNightFactor?.() ?? 1) < 0.4) s += tile.type === TileType.FOREST ? 4 : -4;
        return s;
    }

    /** True if (x, y) lies near the spot this creature fled from within the last CREATURE_FEAR_SECONDS. */
    _fearedSpot(x, y) {
        const m = this.memory;
        return m?.fearTimer > 0 && dist(x, y, m.fearX, m.fearY) < CREATURE_FEAR_RADIUS;
    }

    /**
     * Chebyshev distance (tiles) from tile (tx, ty) to the nearest tile of the other kind (land <->
     * water), i.e. to the shore line; returns maxR + 1 when there is none within maxR.
     */
    _shoreDistance(ai, x, y, maxR = 4) {
        const w = ai.world;
        const tx = Math.floor(x);
        const ty = Math.floor(y);
        const here = w.getTile(tx, ty);
        if (!here) return maxR + 1;
        const water = here.isWater();
        for (let r = 1; r <= maxR; r++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const t = w.getTile(tx + dx, ty + dy);
                    if (t && t.isWater() !== water) return r;
                }
            }
        }
        return maxR + 1;
    }

    /**
     * Nearest tile within maxR that lies on the shore line (land next to water or water next to land);
     * with `avoidFear`, shore near the spot the creature last fled from is skipped.
     */
    _nearestShoreTile(ai, maxR = 14, avoidFear = false) {
        const w = ai.world;
        const tx = Math.floor(this.x);
        const ty = Math.floor(this.y);
        const here = w.getTile(tx, ty);
        if (!here) return null;
        const water = here.isWater();
        const sail = this.canSail(ai);
        for (let r = 1; r <= maxR; r++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const t = w.getTile(tx + dx, ty + dy);
                    if (t && t.isWater() !== water && isTileWalkable(w, t.x, t.y, this.isFireImmune(), sail) &&
                        !(avoidFear && this._fearedSpot(t.x + 0.5, t.y + 0.5))) return { x: t.x, y: t.y };
                }
            }
        }
        return null;
    }

    /**
     * If a unit is stranded outside its habitat (e.g. terrain changed beneath it), move it back: land
     * units off deep water to the nearest dry land, aquatic creatures off land into the nearest water.
     * Amphibious and flying creatures are at home on both.
     */
    _rescueFromWater(dt, ai) {
        const cur = ai.world.getTile(Math.floor(this.x), Math.floor(this.y));
        if (!cur) return false;
        const hab = this.habitat;
        if (hab === HABITAT.AQUATIC) {
            if (cur.isWater()) return false;
            const sea = this._nearestWaterTile(ai, 20);
            if (!sea) return false;
            const dx = sea.x + 0.5 - this.x;
            const dy = sea.y + 0.5 - this.y;
            const d = Math.hypot(dx, dy) || 1;
            const step = Math.min(d, this.getSpeed(ai) * 0.65 * dt);
            this.x = Math.max(0.2, Math.min(ai.world.width - 0.2, this.x + (dx / d) * step));
            this.y = Math.max(0.2, Math.min(ai.world.height - 0.2, this.y + (dy / d) * step));
            this.path = [];
            return true;
        }
        if (!cur.isWater()) return false;
        if (hab !== HABITAT.LAND) return false;
        // Citizens with boats are allowed to sail across deep water intentionally
        if (this.canSail(ai) && this.path.length > 0) return false;

        // Only force-rescue when idling or standing in deep ocean without a boat
        if (cur.type === TileType.DEEP_WATER && !this.canSail(ai)) {
            const shore = ai.findNearestLandTile(Math.floor(this.x), Math.floor(this.y), 12);
            if (shore) {
                const dx = shore.x + 0.5 - this.x;
                const dy = shore.y + 0.5 - this.y;
                const d = Math.hypot(dx, dy) || 1;
                const step = Math.min(d, this.getSpeed(ai) * 0.65 * dt);
                this.x = Math.max(0.2, Math.min(ai.world.width - 0.2, this.x + (dx / d) * step));
                this.y = Math.max(0.2, Math.min(ai.world.height - 0.2, this.y + (dy / d) * step));
                return true;
            }
        }
        return false;
    }

    /** Nearest water tile within maxR (ring search), or null. */
    _nearestWaterTile(ai, maxR = 20) {
        const w = ai.world;
        const tx = Math.floor(this.x);
        const ty = Math.floor(this.y);
        for (let r = 1; r <= maxR; r++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                    const t = w.getTile(tx + dx, ty + dy);
                    if (t && t.isWater() && !t.blocked) return { x: t.x, y: t.y };
                }
            }
        }
        return null;
    }
}

Object.assign(Entity.prototype, MindMethods, SocialMethods);
