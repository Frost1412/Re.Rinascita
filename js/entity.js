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
import { RACES, RaceId, TRAIT_DEFS, RANDOM_TRAIT_POOL, PERSONALITY_DEFS, pickPersonalityForRace, HABITAT, raceBodyRadius, DEFAULT_BODY_RADIUS } from './race.js';
import { BuildingType, restoreLegacyFootprint, buildingAtTile, buildingApproachPoint, buildingCenter, buildingDoorPoint, buildingRingPoint, distToBuilding } from './building.js';
import { dist, findPath, isTileWalkable, isTerrainWalkable, SWIM_ONLY } from './pathfinding.js';
import { COMBAT_CLASS_DEFS, CombatClass, computeMilitaryPowerBonuses } from './warfare.js';
import { simRandom, nextSimId } from './simContext.js';

/** Hunger at which a citizen wakes up / skips sleep to eat (starvation damage starts at 95). */
export const CRITICAL_HUNGER = 85;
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
        this.corralId = null;
        /** Scout role memory: intel carried back physically to Town Hall before reporting to King */
        this.scoutPhase = 'depart'; // 'depart' | 'explore' | 'return'
        this.scoutMemory = [];
        this.scoutGoal = null;
        this.scoutTimer = 0; // Anchors herded animals inside a village Corral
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
            /** Why the entity is in REST: 'sleep' | 'eat' | 'heal' | 'flee' | 'routed' | null */
            restReason: null,
            /** DEFEND give-up bookkeeping: target being fought and seconds without landing a hit */
            defendTargetId: null,
            defendNoHitTimer: 0,
            /** Threat temporarily ignored after giving up on it (unreachable / never hit) */
            ignoreThreatId: null,
            ignoreThreatTimer: 0,
            /** Approach progress toward the current gather/build target */
            progressKey: null,
            progressBest: Infinity,
            progressTimer: 0,
            /** Short-lived per-entity skip list of unreachable targets: key -> seconds left */
            skipTargets: new Map(),
        };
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
            if (village?.activeDefense === 'counter_sally') tacMult *= 1.14;
        } else if (this.isMilitia) {
            milMult = 1.22;
        }
        return Math.round((this.raceDef.damage + relicBonus) * this._traitMult('dmgMult') * pDmg * techDmg * clsMult * milMult * tacMult * (1 + (this.level - 1) * 0.14));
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
            if (village?.activeDefense === 'guerrilla_harass') tacSpd *= 1.18;
            else if (village?.activeDefense === 'counter_sally') tacSpd *= 1.12;
        }
        const slowMod = (this.slowTimer > 0 && !camp?.tactic?.slowImmune) ? 0.58 : 1.0;
        const routMod = this.routedTimer > 0 ? 1.25 : 1.0;
        return this.raceDef.speed * this._traitMult('speedMult') * techSpd * ageMult * clsSpd * tacSpd * slowMod * routMod;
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
        if (this.skillXp >= needed && this.skillLevel < 5) {
            this.skillXp -= needed;
            this.skillLevel++;
            return true;
        }
        return false;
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

    awardKill() {
        this.kills++;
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

        // Passive regeneration trait (normal or blessed aura)
        const regen = this.traits.includes('blessed') ? 3.5 : this.traits.includes('regen') ? 2.2 : 0;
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
        if (this.memory) {
            this.memory.commitTimer = Math.max(0, this.memory.commitTimer - dt);
            if (this.memory.ignoreThreatTimer > 0) {
                this.memory.ignoreThreatTimer = Math.max(0, this.memory.ignoreThreatTimer - dt);
                if (this.memory.ignoreThreatTimer === 0) this.memory.ignoreThreatId = null;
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
                this.memory.fatigue = Math.min(100, this.memory.fatigue + dt * 2.2);
            } else {
                this.memory.fatigue = Math.max(0, this.memory.fatigue - dt * 1.5);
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
            if (this.race === RaceId.ENT && simRandom() < 0.04) {
                const et = world.getTile(Math.floor(this.x), Math.floor(this.y));
                if (et && (et.type === TileType.ASH || et.type === TileType.GRASS)) {
                    et.type = et.type === TileType.ASH ? TileType.GRASS : TileType.FOREST;
                    et.resourceAmount = 4;
                    world.markDirty(et);
                }
            } else if (this.race === RaceId.UNICORN && simRandom() < 0.1) {
                const ally = ai.findNearestSameRace(this, 3.5);
                if (ally && ally.hp < ally.maxHp) ally.hp = Math.min(ally.maxHp, ally.hp + 10);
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
        // Query radius covers the widest possible partner (Crabzilla).
        const queryR = SEPARATION_GAP + myR + 1.3 + 0.16;
        let pushX = 0;
        let pushY = 0;
        let count = 0;

        ai._forEntitiesInRadius(this.x, this.y, queryR, (other) => {
            if (count >= 6 || other.id === this.id || !other.isAlive()) return;
            // Never push away from the foe being fought: that kept melee units hovering out of reach.
            if (other.id === targetId) return;
            const minDist = SEPARATION_GAP + myR + raceBodyRadius(other.race);
            const dx = this.x - other.x;
            const dy = this.y - other.y;
            const d = Math.hypot(dx, dy);
            if (d < minDist) {
                const strength = (minDist - d) / minDist;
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
            const move = Math.min(0.42, 1.85 * dt);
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
            if (other.id === this.id || !other.isAlive() || other.onVesselId != null) return;
            if (Math.hypot(other.x - gx, other.y - gy) <= 1.8) near++;
        });
        return near >= limit;
    }

    /** v23.0 Personal Free-Will Autonomy: lets citizens stroll, date spouses, hunt, visit culture sites or walk frontiers! */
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
                o.isAlive() && o.corralId === null && (o.race === RaceId.BOAR || o.race === RaceId.DEER || o.race === RaceId.SHEEP) &&
                dist(o.x, o.y, village.centerX, village.centerY) < urbanR + 10
            );
            if (prey) {
                this.state = EntityState.DEFEND;
                this.target = { kind: 'hunt', entityId: prey.id, x: prey.x, y: prey.y };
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
                this.memory.morale = Math.min(100, (this.memory.morale ?? 70) + 4);
                this.stateTimer = 3.2 + simRandom() * 2.2;
                return true;
            }
        }

        // 4. Scenic Nature / Frontier Stroll across the wider territory (6..urbanR tiles from center!)
        const tileKeys = Array.from(village.tiles);
        const isStrollSpot = (tx, ty) => {
            const t = w.getTile(tx, ty);
            if (!t || !t.isLand() || t.type === TileType.LAVA || t.isBurning) return false;
            if (dist(tx, ty, village.centerX, village.centerY) < 5) return false; // Spread OUT of Town Hall core!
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
                if (isStrollSpot(tx, ty)) spot = [tx, ty];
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
        this._decideCitizen(dt, ai);
        // A new activity never inherits the previous activity's route.
        if (this.state !== startState) {
            if (this.path === startPath) this.path = [];
            this.pathGoal = null;
        }
        if (this.state !== EntityState.REST && this.memory) this.memory.restReason = null;
    }

    /**
     * Enters REST for `reason`; an ongoing sleep is not downgraded (its exit condition is the strictest),
     * except that critical hunger wakes a sleeper to go and eat.
     */
    _enterRest(reason) {
        const asleep = this.state === EntityState.REST && this.memory.restReason === 'sleep';
        if (!asleep || (reason === 'eat' && this.hunger >= CRITICAL_HUNGER)) {
            this.memory.restReason = reason;
        }
        this.state = EntityState.REST;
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

        // Children don't fight, build, or mine — they play safely near parents & study at knowledge sites!
        if (this.isChild()) {
            // ...but a hungry child still goes home to eat like everyone else.
            const childCanEat = this.inventory.food > 0 || (village && village.resources.food > 0);
            if (this.hunger > 70 && childCanEat) {
                this._enterRest('eat');
                this.memory.intent = 'eat';
                this.memory.intentReason = 'Going home to eat';
            }
            if (this.state === EntityState.REST && this.memory.restReason === 'eat') {
                this._stateRest(dt, ai, village);
                if (this.state === EntityState.REST) return;
            }
            this.state = EntityState.IDLE;
            this._followPath(dt, ai);
            if (this.stateTimer <= 0) {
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

        const fleeRatio = pDef?.noFlee ? 0 : (pDef?.fleeHpRatio ?? (!isCombatant ? 0.35 : 0));
        if (fleeRatio > 0 && this.hp < this.maxHp * fleeRatio && village) {
            this._enterRest('flee');
        } else {
            const detectRange = (isCombatant ? 9.5 : 5.5) + (pDef?.detectBonus ?? 0);
            const hasBuildingTarget = this.state === EntityState.DEFEND && this.target?.kind === 'building';
            const hasHuntTarget = this.state === EntityState.DEFEND && this.target?.kind === 'hunt';
            // Only react to threats we can actually reach (no fighting a kraken out in deep water)
            // and not to one we recently gave up on.
            const ignoredId = this.memory.ignoreThreatTimer > 0 ? this.memory.ignoreThreatId : null;
            const fireImmune = this.isFireImmune();
            const sail = this.canSail(ai);
            const reach = this.getAttackRange(ai);
            const threat = ai.findNearestEnemyFor(this, detectRange, inActiveAssault, (o, d) =>
                o.id !== ignoredId && (d <= reach || isTileWalkable(ai.world, Math.floor(o.x), Math.floor(o.y), fireImmune, sail))
            );
            if (threat && !hasHuntTarget && (!hasBuildingTarget || (dist(this.x, this.y, threat.x, threat.y) < 3.2 && this.unitClass !== CombatClass.SIEGE))) {
                this.state = EntityState.DEFEND;
                this.target = { kind: 'entity', entityId: threat.id, x: threat.x, y: threat.y };
            } else if (this.state === EntityState.DEFEND && !hasBuildingTarget && !hasHuntTarget && (!this.target || this.stateTimer <= 0)) {
                this.state = EntityState.IDLE;
                this.target = null;
            }
        }

        // Wounded soldier tactical retreat to Hospital ONLY when not mid-assault (preserves army cohesion!)
        if (this.role === 'soldier' && !pDef?.noFlee && !inActiveAssault && this.hp < this.maxHp * 0.28 && village) {
            this._enterRest('heal');
            this.memory.intent = 'heal';
            this.memory.intentReason = 'Retreating to heal';
        }

        // Anti-Clumping Idle Crowd Breaker: if >= 4 peaceful citizens huddle within 1.6 tiles for > 2s, disperse!
        const asleep = this.state === EntityState.REST && this.memory.restReason === 'sleep';
        if (this.state !== EntityState.DEFEND && !asleep && village && !village.isAtWar()) {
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
        const personalDusk = 0.65 + (this.id % 5) * 0.06;
        const isOffShift = !isCombatant || (!village?.isAtWar() && this.id % 2 === 0);
        // Critically hungry citizens eat before turning in (the eat branch below takes over).
        const mustEatFirst = this.hunger >= CRITICAL_HUNGER && (this.inventory.food > 0 || (village && village.resources.food > 0));
        if (this.state !== EntityState.DEFEND && village && isOffShift && !mustEatFirst && ((nightFactor > personalDusk && (this.memory?.fatigue ?? 0) > 48) || (this.memory?.fatigue ?? 0) > 86)) {
            this.state = EntityState.REST;
            this.memory.restReason = 'sleep';
            this.memory.intent = 'sleep';
            this.memory.intentReason = 'Resting at home';
        }
        // If hungry or badly injured, prioritize REST / EAT (unless village food is empty -> go forage instead!)
        const canEatAtHome = this.inventory.food > 0 || (village && village.resources.food > 0);
        // Starving non-combatants abandon a fight to go eat.
        const mayLeaveDefend = this.state !== EntityState.DEFEND || (!isCombatant && this.hunger >= 90);
        if (mayLeaveDefend && ((this.hunger > 70 && canEatAtHome) || (this.hp < this.maxHp * 0.42 && !inActiveAssault && village))) {
            if (this.state === EntityState.DEFEND) this.target = null;
            this._enterRest(this.hunger > 70 && canEatAtHome ? 'eat' : 'heal');
        } else if (mayLeaveDefend && this.hunger > 72 && !canEatAtHome && village && !isCombatant) {
            // Village pantry is empty -> immediately go forage food instead of huddling in REST!
            this.state = EntityState.GATHER;
            this.target = null;
            this.memory.intent = 'emergency_forage';
            this.memory.intentReason = 'Foraging food (pantry empty)';
        }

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

    _stateIdle(dt, ai, village) {
        this._followPath(dt, ai);

        if (this.stateTimer > 0) return;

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
            const shelters = village.buildings.filter((b) =>
                b.constructed && !b.ruined &&
                (b.type === BuildingType.HOUSE || b.type === BuildingType.TEMPLE || b.type === BuildingType.KEEP) &&
                !this._isSpotCrowded(ai, buildingCenter(b).x, buildingCenter(b).y, 3)
            );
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
                if (dist(this.x, this.y, sx, sy) > 1.8) {
                    this._navigateTo(ai, sx, sy, 72);
                    this.memory.intent = 'evacuate';
                    this.memory.intentReason = 'Evacuating to safe district';
                    this.stateTimer = 2.2 + simRandom() * 1.4;
                    return;
                }
            }
        }

        // v23.0 Personal Free-Will Autonomy (~35% leisure chance when not in crisis/war so citizens roam freely!)
        if (village.activeDecree !== 'crisis_defense' && !village.isAtWar() && simRandom() < 0.35) {
            if (this._chooseFreeWillActivity(ai, village)) return;
        }

        // -0.5. Village Task Board Dispatch: ONLY for non-campaign civilian/peacetime duty (NEVER hijack active war soldiers!)
        const onWarDuty = this.campaignId != null || ((this.role === 'soldier' || this.isMilitia) && (village.isAtWar() || Boolean(village.activeDefense) || village.reliefTargetVillageId !== null));
        if (!onWarDuty && typeof village.claimJob === 'function') {
            const prefMap = {
                builder: ['build', 'rebuild_ruin'],
                farmer: ['farm', 'forage_food'],
                lumberjack: ['replant_tree', 'chop_wood', 'hunt_game', 'build'],
                miner: ['mine_ore', 'chop_wood'],
                fisher: ['fish', 'forage_food'],
                herder: ['tend_corral', 'hunt_game', 'farm', 'forage_food'],
                scholar: ['study'],
                scout: ['patrol'],
                soldier: ['patrol'],
                healer: ['heal'],
            };
            const job = village.claimJob(this, prefMap[this.profession] || []);
            if (job) {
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
                if (job.kind === 'study' || job.kind === 'heal') {
                    this._walkTo(ai, job.x, job.y);
                    this.memory.intent = job.kind;
                    this.memory.intentReason = `Decree: ${job.kind}`;
                    this.stateTimer = 3.0;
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
                    if (prey && prey.isAlive() && prey.corralId === null) {
                        this.state = EntityState.DEFEND;
                        this.target = { kind: 'hunt', entityId: prey.id, x: prey.x, y: prey.y };
                        this.memory.intent = 'hunt';
                        this.memory.intentReason = 'Hunting wild game';
                        this.stateTimer = 8.0;
                        return;
                    }
                }
                if (job.kind === 'chop_wood' || job.kind === 'forage_food' || job.kind === 'mine_ore' || job.kind === 'farm' || job.kind === 'fish') {
                    this.state = EntityState.GATHER;
                    this.memory.intent = job.kind;
                    this.memory.intentReason = `Decree: ${job.kind}`;
                    const resKind =
                        job.kind === 'chop_wood' ? 'wood' :
                        job.kind === 'mine_ore' ? 'iron' : 'food';
                    this.target = { kind: 'resource', x: job.x, y: job.y, resourceType: resKind };
                    this.stateTimer = 4.5;
                    return;
                }
            }
        }

        // 0. Scouts explore fog/unmapped sectors, record rare ores/land/threats, and return to report to the King!
        if (this.role === 'scout') {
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
                if (distToCity <= 14 || activeCampaign.phase === 'assaulting') {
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

        // 1b. Active Home Defense & Allied Relief Force when city is under attack or at war!
        if (isCombatUnit && (village.activeDefense || village.reliefTargetVillageId !== null || village.isAtWar())) {
            const defDoc = village.activeDefense;
            const reliefCity = village.reliefTargetVillageId !== null ? ai.getVillage(village.reliefTargetVillageId) : null;
            if (reliefCity && reliefCity.id !== village.id && this.id % 5 < 2) {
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
            if (defDoc) {
                const sallyR = defDoc === 'counter_sally' ? 18 : (defDoc === 'guerrilla_harass' ? 14 : 10);
                const invader = ai._findEnemyNearPoint(village.centerX + 0.5, village.centerY + 0.5, village, sallyR);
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
                    if (this.personality === 'scholar' || this.personality === 'wise') {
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
                this.stateTimer = 2.8 + simRandom() * 2.2;
                return;
            }
        }

        // 3. Soldier border patrol: Guards patrol watchtowers, walls & harbors instead of crowding the hall!
        if (this.role === 'soldier') {
            const posts = village.buildings.filter((b) =>
                b.constructed && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.WALL || b.type === BuildingType.BARRACKS || b.type === BuildingType.HARBOR)
            );
            if (posts.length > 0 && simRandom() < 0.72) {
                const post = posts[Math.floor(simRandom() * posts.length)];
                const ang = (this.id * 2.3999) % (Math.PI * 2);
                const beat = buildingRingPoint(post, ang, 0.5);
                this._walkTo(ai, beat.x, beat.y);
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
            // Grant tech & XP only once the citizen actually arrives at the knowledge site
            if (distToBuilding(this.x, this.y, site) <= 2.2) {
                village.addTech(0.6, ai.world);
                this.gainXp(2);
            }
            this.stateTimer = 2.2 + simRandom() * 1.8;
            return;
        }

        // Dispersed stroll across the village radius (never clumping at center)
        this._pickRandomStep(ai, village.centerX + 0.5, village.centerY + 0.5, 6.5);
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
            if (village.isAtWar() && village.warTargetVillageId !== null) {
                const enemyCity = ai.getVillage(village.warTargetVillageId);
                if (enemyCity && dist(this.x, this.y, enemyCity.centerX + 0.5, enemyCity.centerY + 0.5) < 16) {
                    const towers = enemyCity.buildings.filter((b) => b.constructed && !b.ruined && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET)).length;
                    const walls = enemyCity.buildings.filter((b) => b.constructed && !b.ruined && (b.type === BuildingType.WALL || b.type === BuildingType.PRISM_WALL)).length;
                    village.warIntel?.set(enemyCity.id, { towers, walls, pop: enemyCity.population, updatedAt: w.tickCount });
                    this.scoutMemory.push({ kind: 'intel', x: enemyCity.centerX, y: enemyCity.centerY });
                    this.scoutPhase = 'return';
                    this.memory.intent = 'report';
                    this.memory.intentReason = 'Reporting enemy defenses';
                    this._moveToward(dt, ai, hx, hy);
                    this.stateTimer = 1.2;
                    return;
                }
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
        const dHome = dist(this.x, this.y, hx, hy);
        if (dHome <= 2.6) {
            const added = village.recordScoutReport(this.scoutMemory, w);
            if (added > 0) {
                const first = this.scoutMemory[0];
                w.logEvent('scout', 'event.scoutReport', `${this.name}: ${first.kind} (${first.x},${first.y})`);
                village.addTech(2.0 + added * 0.8, w);
                this.gainXp(8 + added * 4);
                ai.vfx?.spawnBurst(hx * w.tileSize, hy * w.tileSize - 8, 5, { color: '#ffd166', minSpeed: 10, maxSpeed: 26, size: 1.5, life: 0.6, gravity: -18 });
                ai.vfx?.spawnText?.(hx * w.tileSize, hy * w.tileSize - 14, '📜', '#fff3b0', 1.2);
                ai.audio?.playScoutReport?.();
            }
            this.scoutMemory = [];
            this.scoutGoal = null;
            this.scoutPhase = 'depart';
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
                const techGather = village.techNode?.gatherMult ?? 1;
                const amt = Math.max(1, Math.round(2 * this.raceDef.gatherSpeed * techGather));
                const rt = this.target.resourceType;
                if (rt === 'wood') this.inventory.wood += amt;
                else if (rt === 'stone') this.inventory.stone += amt;
                else if (rt === 'iron') this.inventory.iron += 2;
                else if (rt === 'gold') this.inventory.gold += 2;
                else if (rt === 'crystal') this.inventory.crystal += 1;
                else if (rt === 'herb') this.inventory.herb += amt;
                else this.inventory.food += amt;
                // Actually deplete harvested tile (Elves preserve living forest roots!)
                const hTile = ai.world.getTile(Math.floor(this.target.x), Math.floor(this.target.y));
                if (hTile && (hTile.type === TileType.FOREST || hTile.resource)) {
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
            const finished = blueprint.addWork(dt * 12);
            if (finished) {
                targetVillage.recalcMaxPop();
                targetVillage.addTech(12, ai.world);
                this.gainXp(14);
                ai.audio?.playBuildingDone();
                if (isAlliedBuild && targetVillage.id !== village.id) {
                    if (village.kingdomId !== targetVillage.kingdomId) {
                        village.adjustTrust(targetVillage.kingdomId, 6);
                        targetVillage.adjustTrust(village.kingdomId, 6);
                    }
                    const bc = buildingCenter(blueprint);
                    ai.vfx?.spawnBurst?.(bc.x * ai.world.tileSize, bc.y * ai.world.tileSize - 4, 4, { color: '#72efdd', minSpeed: 6, maxSpeed: 18, size: 1.5, life: 0.65, gravity: -16 });
                    ai.vfx?.spawnText?.(bc.x * ai.world.tileSize, bc.y * ai.world.tileSize - 8, '🤝', '#72efdd', 1.1);
                    ai.world.logEvent('village', 'event.alliedBuild', `${village.name} 🤝 ${targetVillage.name}`, bc.x, bc.y);
                }
                this.state = EntityState.IDLE;
                this.target = null;
                this.stateTimer = 0.6;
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
        // Snack from carried food only when actually hungry; resting continues afterwards.
        if (this.inventory.food > 0 && this.hunger > 40) {
            this.inventory.food--;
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

        // Choose real destination (preferring uncrowded spots & spread personal offset around building!)
        let dest = null;
        if (this.hp < this.maxHp * 0.65) {
            dest = village.buildings.find((b) =>
                b.constructed && !b.ruined &&
                (b.type === BuildingType.HOSPITAL || b.type === BuildingType.APOTHECARY || b.type === BuildingType.HEALING_SANCTUARY) &&
                !this._isSpotCrowded(ai, buildingCenter(b).x, buildingCenter(b).y, 3)
            );
        }
        if (!dest && this.hunger > 55) {
            dest = village.buildings.find((b) =>
                b.constructed && !b.ruined &&
                (b.type === BuildingType.TAVERN || b.type === BuildingType.BAKERY || b.type === BuildingType.GRANARY) &&
                !this._isSpotCrowded(ai, buildingCenter(b).x, buildingCenter(b).y, 3)
            );
        }
        if (!dest && this.homeBuildingId !== null) {
            dest = village.buildings.find((b) => b.id === this.homeBuildingId && b.constructed && !b.ruined);
        }
        // No usable house/tavern/hospital: rest beside the Town Hall. The point is measured against the
        // spot a person can actually stand on (footprints are blocked), and always lies on the map.
        if (!dest) dest = village.buildings.find((b) => b.type === BuildingType.TOWN_HALL && !b.ruined) || null;
        const restAng = (this.id * 2.39996) % (Math.PI * 2);
        const goal = this._restGoal(ai, village, dest, restAng);
        const hx = goal.x;
        const hy = goal.y;
        // Safety net: a resting citizen that has made no headway for a while rests/eats where it stands.
        const stalled = (this.memory?.noProgress ?? 0) >= REST_STALL_SECONDS && (reason === 'eat' || reason === 'sleep' || this.hunger > 70);
        if (stalled || dist(this.x, this.y, hx, hy) < 1.95 || (dest && distToBuilding(this.x, this.y, dest) <= 1.35)) {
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
            } else if (this.hunger >= 25 && village.resources.food <= 0) {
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
            // A night's sleep only ends once the citizen is actually rested.
            const rested = reason !== 'sleep' || (this.memory?.fatigue ?? 0) < 20;
            if (rested && (this.hunger < 25 || village.resources.food <= 0) && this.hp >= this.maxHp * 0.85) {
                this.restWaitTimer = 0;
                this.state = EntityState.IDLE;
                this.stateTimer = 0.8;
            }
        } else {
            this._moveToward(dt, ai, hx, hy);
        }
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
                                foe.takeDamage(dmg * 0.38, { moraleShock: 10 });
                            }
                        });
                        ai.vfx?.spawnRing?.(bx * ai.world.tileSize, by * ai.world.tileSize, rad * ai.world.tileSize * 0.65, '#ff9f1c', 0.35);
                    }
                    // Orc Raider Pillage ignites buildings & loots resources!
                    if (tac?.pillageBurn && simRandom() < 0.35) {
                        const bt = ai.world.getTile(Math.floor(bx), Math.floor(by));
                        if (bt && !bt.isWater()) ai.world.igniteTile(bt, 30);
                    }
                    ai.audio?.playHit?.();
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
            if (!prey || !prey.isAlive() || prey.corralId !== null) {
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
                    const killed = prey.takeDamage(dmg, { trueDamage: true });
                    if (hasRanged) {
                        ai.vfx?.spawnProjectile?.(this.x * ai.world.tileSize, this.y * ai.world.tileSize - 3, prey.x * ai.world.tileSize, prey.y * ai.world.tileSize - 2, 'arrow');
                    } else {
                        ai.vfx?.spawnSlash?.(prey.x * ai.world.tileSize, prey.y * ai.world.tileSize - 2, Math.atan2(prey.y - this.y, prey.x - this.x), '#f8f9fa', 8);
                    }
                    ai.audio?.playHit?.();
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

        // ===== BRANCH B: COMBAT AGAINST HOSTILE ENTITY =====
        const enemy = this.target?.entityId ? ai.getEntity(this.target.entityId) : null;
        if (!enemy || !enemy.isAlive()) {
            this.target = null;
            this.state = EntityState.IDLE;
            this.stateTimer = 0.5;
            return;
        }

        const d = dist(this.x, this.y, enemy.x, enemy.y);

        // Give up on a foe we have not managed to hit for ~6 s (unreachable, outrunning us...) and ignore it for a while.
        const mem = this.memory;
        if (mem.defendTargetId !== enemy.id) {
            mem.defendTargetId = enemy.id;
            mem.defendNoHitTimer = 0;
        }
        mem.defendNoHitTimer += dt;
        if (mem.defendNoHitTimer >= 6) {
            mem.ignoreThreatId = enemy.id;
            mem.ignoreThreatTimer = 10;
            mem.defendNoHitTimer = 0;
            mem.defendTargetId = null;
            this.target = null;
            this.state = EntityState.IDLE;
            this.stateTimer = 0.5;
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
                const killed = enemy.takeDamage(dmg, { armorPierce: pierce, moraleShock });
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
                            other.takeDamage(dmg * 0.42, { moraleShock: 9 });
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
                ai.audio?.playHit();
                if (killed) {
                    this.awardKill();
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
                this.corralId = null;
        /** Scout role memory: intel carried back physically to Town Hall before reporting to King */
        this.scoutPhase = 'depart'; // 'depart' | 'explore' | 'return'
        this.scoutMemory = [];
        this.scoutGoal = null;
        this.scoutTimer = 0;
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
        // Peaceful wild animals flee nearby predators & herd together softly
        if (
            this.race === RaceId.SHEEP ||
            this.race === RaceId.CHICKEN ||
            this.race === RaceId.CRAB ||
            this.race === RaceId.DEER ||
            this.race === RaceId.RABBIT ||
            this.race === RaceId.PENGUIN ||
            this.race === RaceId.TURTLE
        ) {
            // Peaceful animals flee nearby predators & herd together softly
            const predator = ai.findNearestPredator(this, 5.0);
            if (predator) {
                const dx = this.x - predator.x;
                const dy = this.y - predator.y;
                const len = Math.hypot(dx, dy) || 1;
                this._stepDirect(dt, ai, this.x + (dx / len) * 2.5, this.y + (dy / len) * 2.5);
                return;
            }
            const t = ai.world.getTile(Math.floor(this.x), Math.floor(this.y));
            if (t && (t.type === TileType.GRASS || t.type === TileType.SAND) && this.hp < this.maxHp) {
                this.hp = Math.min(this.maxHp, this.hp + dt * 2.5);
            }
            this._followPath(dt, ai);
            if (this.stateTimer <= 0) {
                const mate = ai.findNearestSameRace(this, 8);
                if (mate && dist(this.x, this.y, mate.x, mate.y) > 2.2) {
                    this.path = [{ x: mate.x, y: mate.y }];
                } else {
                    this._pickRandomStep(ai, this.x, this.y, 3);
                }
                this.stateTimer = 2.0 + simRandom() * 2.5;
            }
            return;
        }

        // Injured wolves retreat briefly from danger
        if (this.race === RaceId.WOLF && this.hp < this.maxHp * 0.25) {
            const threat = ai.findNearestEnemyFor(this, 5.0);
            if (threat) {
                const dx = this.x - threat.x;
                const dy = this.y - threat.y;
                const len = Math.hypot(dx, dy) || 1;
                this._stepDirect(dt, ai, this.x + (dx / len) * 2, this.y + (dy / len) * 2);
                return;
            }
        }

        // All hostile monsters, predators, & mythic bosses seek prey / enemies using raceDef range
        const chaseRange =
            this.race === RaceId.DEMON ||
            this.race === RaceId.DRAGON ||
            this.race === RaceId.CRABZILLA ||
            this.race === RaceId.HYDRA ||
            this.race === RaceId.FROSTWYRM ||
            this.race === RaceId.PHOENIX ||
            this.race === RaceId.KRAKEN
                ? 11.5
                : 7.5;
        const target = ai.findNearestEnemyFor(this, chaseRange, false, (o, d) => this._canPursue(ai, o, d));
        if (target) {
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
                if (this.attackCooldown <= 0) {
                    this.facing = target.x >= this.x ? 1 : -1;
                    const killed = target.takeDamage(this.getDamage(ai));
                    this._emitBloodHit(ai, target);
                    ai.audio?.playHit();
                    if (killed) this.awardKill();
                    if (this.race === RaceId.ZOMBIE && target.race !== RaceId.DEMON && target.race !== RaceId.ZOMBIE && target.race !== RaceId.SKELETON && simRandom() < 0.55) {
                        target.infected = true;
                    }
                    if (this.race === RaceId.SCORPION || this.race === RaceId.HYDRA) {
                        target.poisonTimer = 4.0;
                        ai.audio?.playPoisonHiss?.();
                    }
                    if (this.race === RaceId.FROSTWYRM) {
                        target.frozenTimer = 1.6;
                        ai.audio?.playFrostShatter?.();
                        const ft = ai.world.getTile(Math.floor(target.x), Math.floor(target.y));
                        if (ft && ft.type !== TileType.LAVA) {
                            ft.type = TileType.SNOW;
                            ai.world.markDirty(ft);
                        }
                    }
                    if (this.race === RaceId.DRAGON) {
                        const targetTile = ai.world.getTile(Math.floor(target.x), Math.floor(target.y));
                        if (targetTile && !targetTile.isWater()) {
                            ai.world.igniteTile(targetTile, 45);
                        }
                    }
                    this.attackCooldown = this.race === RaceId.DRAGON ? 0.65 : this.race === RaceId.DEMON ? 0.75 : 0.9;
                    if (this.memory) {
                        this.memory.chaseNoGain = 0;
                        this.memory.chaseTime = 0;
                    }
                }
            } else {
                this._moveToward(dt, ai, target.x, target.y);
            }
            return;
        }

        this.state = EntityState.IDLE;
        this.combatTargetId = null;
        this._followPath(dt, ai);
        // Sea creatures keep swimming: a new patrol leg as soon as the last one is reached.
        if (this.stateTimer <= 0 || (this.path.length === 0 && this.isAquatic())) {
            // Solitary breeders (predators, guardians) drift toward a distant mate so pairs can form.
            const mate = this.raceDef.rangeTiles > 0 && this.age >= this.maxAge * 0.14 ? ai.findNearestSameRace(this, 16) : null;
            if (mate && dist(this.x, this.y, mate.x, mate.y) > 3 && simRandom() < 0.5) {
                this._walkTo(ai, mate.x + (simRandom() - 0.5) * 2, mate.y + (simRandom() - 0.5) * 2);
            } else {
                this._pickRandomStep(ai, this.x, this.y, 5);
            }
            this.stateTimer = 1.8 + simRandom() * 2.0;
        }
    }

    /**
     * Target filter for creatures: skips blacklisted targets and ones standing where this creature
     * cannot go (deep water for land animals, land for sea creatures) unless already within reach.
     * Wild predators (those with a prey list, unlike prey-null monsters) do not stalk people inside a
     * town's territory: they take lone travellers and livestock-free game in the wilds instead.
     */
    _canPursue(ai, other, d) {
        if (this._isSkippedTarget(`e:${other.id}`)) return false;
        if (d < this.getReachTo(other, ai)) return true;
        const t = ai.world.getTile(Math.floor(other.x), Math.floor(other.y));
        if (!t) return false;
        if (other.raceDef?.isCivilized && t.zoneOwner != null && Array.isArray(this.raceDef.prey)) return false;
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
        const needFood = village.resources.food < Math.max(20, village.population * 3.5);
        const needWood = village.resources.wood < 32;
        const needStone = village.resources.stone < 24;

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
                    value = (needWood || needStone) ? 14 : 34;
                } else if (t.resource === 'gold') {
                    resType = 'gold';
                    value = (needWood || needStone) ? 12 : 30;
                } else if (t.resource === 'iron') {
                    resType = 'iron';
                    value = (needWood || needStone) ? 12 : 26;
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
                resType = 'wood';
                value = needWood ? 36 : 10;
            } else if (t.type === TileType.MOUNTAIN) {
                resType = 'stone';
                value = village.resources.stone < 10 ? 54 : (needStone ? 42 : 12);
            } else if (t.type === TileType.GRASS && needFood) {
                resType = 'food';
                value = 24;
            }

            if (resType) {
                const score = value - d * 0.85;
                if (score > bestScore) {
                    bestScore = score;
                    best = { kind: 'resource', resourceType: resType, x: rx + 0.5, y: ry + 0.5 };
                }
            }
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

    _navigateTo(ai, gx, gy, maxNodes = 84, options = null) {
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
            this.path = path;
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
            this.path = findPath(ai.world, this.x, this.y, gx, gy, fireImmune, maxNodes, sail, options);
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
        if (!this._stepDirect(dt, ai, wp.x, wp.y)) {
            this._detourBlocked(ai, goal);
            return;
        }
        if (dist(this.x, this.y, wp.x, wp.y) < 0.25) {
            this.path.shift();
            if (this.memory) this.memory.blockedReplans = 0;
        }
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

        const step = Math.min(d, this.getSpeed(ai) * waterMod * dt);
        const nx = this.x + (dx / d) * step;
        const ny = this.y + (dy / d) * step;

        // Units caught inside a footprint (site laid out under them) may always walk out of it.
        const canStep = isTileWalkable(ai.world, Math.floor(nx), Math.floor(ny), this.isFireImmune(), sail) ||
            (curTile?.blocked && isTerrainWalkable(ai.world, Math.floor(nx), Math.floor(ny), this.isFireImmune(), sail));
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

    _pickRandomStep(ai, cx, cy, radius) {
        const sail = this.canSail(ai);
        const hab = this.habitat;
        const w = ai.world;

        // Amphibious creatures stranded far from the shore head back to it first.
        if (hab === HABITAT.AMPHIBIOUS && this._shoreDistance(ai, this.x, this.y, SHORE_LEASH + 1) > SHORE_LEASH) {
            const shore = this._nearestShoreTile(ai, 14);
            if (shore) {
                this.path = [{ x: shore.x + 0.5, y: shore.y + 0.5 }];
                return;
            }
        }

        // Habitat decides which tiles a wander step may end on: aquatic = water only, land = dry land
        // only, amphibious = land or water near the shore, flying = anything (land preferred).
        for (let attempt = 0; attempt < 12; attempt++) {
            const tx = Math.floor(cx + (simRandom() - 0.5) * radius * 2);
            const ty = Math.floor(cy + (simRandom() - 0.5) * radius * 2);
            const tile = w.getTile(tx, ty);
            if (!tile) continue;
            const water = tile.isWater();
            if (hab === HABITAT.AQUATIC && !water) continue;
            if (hab === HABITAT.LAND && water) continue;
            if (hab === HABITAT.FLYING && water && attempt < 6) continue;
            if (hab === HABITAT.AMPHIBIOUS && this._shoreDistance(ai, tx, ty, SHORE_LEASH + 1) > SHORE_LEASH) continue;
            if (isTileWalkable(w, tx, ty, this.isFireImmune(), sail)) {
                this.path = [{ x: tx + 0.5, y: ty + 0.5 }];
                return;
            }
        }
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

    /** Nearest tile within maxR that lies on the shore line (land next to water or water next to land). */
    _nearestShoreTile(ai, maxR = 14) {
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
                    if (t && t.isWater() !== water && isTileWalkable(w, t.x, t.y, this.isFireImmune(), sail)) return { x: t.x, y: t.y };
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
