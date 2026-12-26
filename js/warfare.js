/**
 * v26.0 Tactical Warfare Engine for RE.Rinascita:
 * - 5 Combat Classes (vanguard, archer, cavalry, siege, battlemage)
 * - 20 Race-Unique Offensive Tactics (5 per civilized race)
 * - 6 Active Defensive Doctrines (fortress_stand, counter_sally, guerrilla_harass,
 *   militia_levy, dispersed_evacuation, allied_reinforcement)
 * - ArmyGroup Campaign Manager (staging -> marching/naval -> assaulting -> regroup)
 * - Formation Slot Mathematics (prevents soldier clumping & executes real flanks/wedges/arcs)
 */

import { BuildingType, distToBuilding } from './building.js';
import { TileType } from './config.js';
import { RaceId } from './race.js';
import { dist } from './pathfinding.js';
import { simRandom, nextSimId } from './simContext.js';

export const CombatClass = Object.freeze({
    VANGUARD: 'vanguard',
    ARCHER: 'archer',
    CAVALRY: 'cavalry',
    SIEGE: 'siege',
    BATTLEMAGE: 'battlemage',
});

export const COMBAT_CLASS_DEFS = Object.freeze({
    [CombatClass.VANGUARD]: {
        id: CombatClass.VANGUARD,
        icon: '🛡',
        range: 1.25,
        hpMult: 1.55,
        dmgMult: 1.15,
        speedMult: 1.0,
        armorBonus: 0.16,
        towerResist: 0.35,
        siegeMult: 1.25,
        cooldown: 0.85,
    },
    [CombatClass.ARCHER]: {
        id: CombatClass.ARCHER,
        icon: '🏹',
        range: 5.4,
        hpMult: 1.15,
        dmgMult: 1.18,
        speedMult: 1.08,
        armorBonus: 0.06,
        towerResist: 0.1,
        siegeMult: 1.0,
        cooldown: 1.0,
        projectile: 'arrow',
        kiteDist: 2.6,
    },
    [CombatClass.CAVALRY]: {
        id: CombatClass.CAVALRY,
        icon: '🐎',
        range: 1.35,
        hpMult: 1.4,
        dmgMult: 1.28,
        speedMult: 1.38,
        armorBonus: 0.12,
        towerResist: 0.2,
        siegeMult: 1.2,
        cooldown: 0.8,
        chargeMult: 1.55,
    },
    [CombatClass.SIEGE]: {
        id: CombatClass.SIEGE,
        icon: '💣',
        range: 6.4,
        hpMult: 1.3,
        dmgMult: 1.22,
        speedMult: 0.86,
        armorBonus: 0.1,
        towerResist: 0.25,
        siegeMult: 3.1,
        aoeRadius: 1.85,
        cooldown: 1.55,
        projectile: 'cannon',
    },
    [CombatClass.BATTLEMAGE]: {
        id: CombatClass.BATTLEMAGE,
        icon: '✨',
        range: 4.8,
        hpMult: 1.2,
        dmgMult: 1.2,
        speedMult: 1.04,
        armorBonus: 0.08,
        towerResist: 0.15,
        siegeMult: 1.45,
        aoeRadius: 2.2,
        cooldown: 1.25,
        projectile: 'plasma',
        healPulse: 18,
    },
});

/**
 * 20 Race-Unique Offensive Tactics (5 per race).
 */
export const OFFENSIVE_TACTICS = Object.freeze({
    // ===== HUMAN (5) =====
    human_phalanx: {
        id: 'human_phalanx', race: RaceId.HUMAN, formation: 'line',
        dmgMult: 1.1, speedMult: 0.96, towerResist: 0.35, siegeMult: 1.25,
        focusBuildings: ['watchtower', 'turret', 'wall', 'town_hall'],
        minTier: 1,
    },
    human_pincer: {
        id: 'human_pincer', race: RaceId.HUMAN, formation: 'pincer',
        dmgMult: 1.18, speedMult: 1.18, flankAngle: 1.12, siegeMult: 1.15,
        focusBuildings: ['watchtower', 'barracks', 'town_hall'],
        minTier: 1,
    },
    human_siege_barrage: {
        id: 'human_siege_barrage', race: RaceId.HUMAN, formation: 'artillery_line',
        dmgMult: 1.12, speedMult: 0.94, siegeMult: 1.95, standoffDist: 5.8,
        focusBuildings: ['turret', 'watchtower', 'wall', 'prism_wall', 'keep', 'town_hall'],
        minTier: 2,
    },
    human_royal_crusade: {
        id: 'human_royal_crusade', race: RaceId.HUMAN, formation: 'wedge',
        dmgMult: 1.26, speedMult: 1.16, moraleFloor: 62, siegeMult: 1.4,
        focusBuildings: ['town_hall', 'keep', 'turret', 'watchtower'],
        minTier: 1,
    },
    human_amphibious: {
        id: 'human_amphibious', race: RaceId.HUMAN, formation: 'line',
        dmgMult: 1.16, speedMult: 1.12, preferNaval: true, siegeMult: 1.35,
        focusBuildings: ['harbor', 'watchtower', 'turret', 'town_hall'],
        minTier: 2,
    },

    // ===== ELF (5) =====
    elf_silver_volley: {
        id: 'elf_silver_volley', race: RaceId.ELF, formation: 'crescent',
        dmgMult: 1.16, speedMult: 1.12, armorPierce: 0.3, kiteBonus: 1.25, siegeMult: 1.15,
        focusBuildings: ['watchtower', 'turret', 'town_hall'],
        minTier: 1,
    },
    elf_shadow_ambush: {
        id: 'elf_shadow_ambush', race: RaceId.ELF, formation: 'pincer',
        dmgMult: 1.24, speedMult: 1.22, forestStealth: true, flankAngle: 0.95, siegeMult: 1.25,
        focusBuildings: ['watchtower', 'turret', 'town_hall'],
        minTier: 1,
    },
    elf_starlight_snipe: {
        id: 'elf_starlight_snipe', race: RaceId.ELF, formation: 'artillery_line',
        dmgMult: 1.28, speedMult: 1.08, snipeLeader: true, siegeMult: 1.55,
        focusBuildings: ['turret', 'watchtower', 'sky_citadel', 'town_hall'],
        minTier: 2,
    },
    elf_crescent: {
        id: 'elf_crescent', race: RaceId.ELF, formation: 'crescent',
        dmgMult: 1.14, speedMult: 1.15, siegeMult: 1.25,
        focusBuildings: ['wall', 'watchtower', 'turret', 'town_hall'],
        minTier: 1,
    },
    elf_verdant_storm: {
        id: 'elf_verdant_storm', race: RaceId.ELF, formation: 'crescent',
        dmgMult: 1.22, speedMult: 1.08, applySlow: true, siegeMult: 1.65,
        focusBuildings: ['turret', 'watchtower', 'barracks', 'town_hall'],
        minTier: 3,
    },

    // ===== DWARF (5) =====
    dwarf_shieldwall: {
        id: 'dwarf_shieldwall', race: RaceId.DWARF, formation: 'box',
        dmgMult: 1.12, speedMult: 0.9, towerResist: 0.45, armorBonus: 0.14, siegeMult: 1.35,
        focusBuildings: ['wall', 'watchtower', 'turret', 'town_hall'],
        minTier: 1,
    },
    dwarf_sapper: {
        id: 'dwarf_sapper', race: RaceId.DWARF, formation: 'wedge',
        dmgMult: 1.15, speedMult: 1.02, siegeMult: 2.25, explosiveBreach: true,
        focusBuildings: ['wall', 'prism_wall', 'turret', 'watchtower', 'town_hall'],
        minTier: 1,
    },
    dwarf_runic_artillery: {
        id: 'dwarf_runic_artillery', race: RaceId.DWARF, formation: 'artillery_line',
        dmgMult: 1.2, speedMult: 0.92, siegeMult: 2.1, standoffDist: 6.2,
        focusBuildings: ['turret', 'watchtower', 'keep', 'wall', 'town_hall'],
        minTier: 2,
    },
    dwarf_anvil_crush: {
        id: 'dwarf_anvil_crush', race: RaceId.DWARF, formation: 'pincer',
        dmgMult: 1.24, speedMult: 1.0, flankAngle: 1.35, armorBonus: 0.08, siegeMult: 1.4,
        focusBuildings: ['barracks', 'watchtower', 'town_hall'],
        minTier: 1,
    },
    dwarf_juggernaut: {
        id: 'dwarf_juggernaut', race: RaceId.DWARF, formation: 'box',
        dmgMult: 1.28, speedMult: 1.05, armorBonus: 0.22, slowImmune: true, siegeMult: 1.8,
        focusBuildings: ['town_hall', 'turret', 'wall', 'keep'],
        minTier: 3,
    },

    // ===== ORC (5) =====
    orc_waaagh: {
        id: 'orc_waaagh', race: RaceId.ORC, formation: 'wedge',
        dmgMult: 1.32, speedMult: 1.35, moraleFloor: 70, siegeMult: 1.5,
        focusBuildings: ['watchtower', 'wall', 'town_hall'],
        minTier: 1,
    },
    orc_pillage: {
        id: 'orc_pillage', race: RaceId.ORC, formation: 'pincer',
        dmgMult: 1.2, speedMult: 1.26, pillageBurn: true, flankAngle: 1.05, siegeMult: 1.75,
        focusBuildings: ['farm', 'granary', 'market', 'house', 'watchtower', 'town_hall'],
        minTier: 1,
    },
    orc_berserker_wedge: {
        id: 'orc_berserker_wedge', race: RaceId.ORC, formation: 'wedge',
        dmgMult: 1.3, speedMult: 1.22, lowHpRage: true, moraleFloor: 80, siegeMult: 1.55,
        focusBuildings: ['wall', 'turret', 'town_hall'],
        minTier: 1,
    },
    orc_hound_flank: {
        id: 'orc_hound_flank', race: RaceId.ORC, formation: 'pincer',
        dmgMult: 1.24, speedMult: 1.32, huntBackline: true, flankAngle: 1.25, siegeMult: 1.35,
        focusBuildings: ['archery_range', 'turret', 'watchtower', 'town_hall'],
        minTier: 1,
    },
    orc_war_chant: {
        id: 'orc_war_chant', race: RaceId.ORC, formation: 'line',
        dmgMult: 1.22, speedMult: 1.15, lifesteal: 0.22, moraleFloor: 75, siegeMult: 1.5,
        focusBuildings: ['watchtower', 'turret', 'town_hall'],
        minTier: 1,
    },
});

/**
 * Raid party tactic (race culture `raids`, i.e. orcs): 3-5 fast warriors strike an enemy outpost's
 * farms, granary, market and storehouses for loot and carry it home, between (and besides) the full
 * waves. Not part of any race's wave repertoire, so it never touches the wave tactic memory.
 */
export const RAID_TACTIC = Object.freeze({
    id: 'orc_raid', race: RaceId.ORC, formation: 'wedge', raid: true,
    dmgMult: 1.1, speedMult: 1.3, siegeMult: 1.2,
    focusBuildings: ['market', 'granary', 'storage_pit', 'farm', 'windmill', 'corral', 'house'],
    minTier: 1,
});
/** Raid party size and how much each raider can carry home. */
export const RAID_MIN_PARTY = 3;
export const RAID_MAX_PARTY = 5;
export const RAID_LOOT_PER_RAIDER = 12;

export const RACE_TACTIC_IDS = Object.freeze({
    [RaceId.HUMAN]: ['human_phalanx', 'human_pincer', 'human_siege_barrage', 'human_royal_crusade', 'human_amphibious'],
    [RaceId.ELF]:   ['elf_silver_volley', 'elf_shadow_ambush', 'elf_starlight_snipe', 'elf_crescent', 'elf_verdant_storm'],
    [RaceId.DWARF]: ['dwarf_shieldwall', 'dwarf_sapper', 'dwarf_runic_artillery', 'dwarf_anvil_crush', 'dwarf_juggernaut'],
    [RaceId.ORC]:   ['orc_waaagh', 'orc_pillage', 'orc_berserker_wedge', 'orc_hound_flank', 'orc_war_chant'],
});

/**
 * 6 Active Defensive Doctrines when a city is attacked.
 */
export const DEFENSIVE_DOCTRINES = Object.freeze({
    fortress_stand:       { id: 'fortress_stand',       towerBonus: 1.18,                        sallyRange: 7 },
    counter_sally:        { id: 'counter_sally',        dmgBonus: 1.14,   speedBonus: 1.12,      sallyRange: 18 },
    guerrilla_harass:     { id: 'guerrilla_harass',     kiteBonus: 1.25,  speedBonus: 1.18,      sallyRange: 14 },
    militia_levy:         { id: 'militia_levy',         draftRatio: 0.42, dmgBonus: 1.1,         sallyRange: 11 },
    dispersed_evacuation: { id: 'dispersed_evacuation', evadeDist: 9,     maxPerShelter: 3,      sallyRange: 8 },
    allied_reinforcement: { id: 'allied_reinforcement', reliefRatio: 0.42,                       sallyRange: 12 },
});

/**
 * Computes soldier HP, Damage, and Armor bonuses unlocked by a village's military buildings & tech era.
 */
export function computeMilitaryPowerBonuses(village) {
    if (!village) return { hpMult: 1, dmgMult: 1, armor: 0 };
    const count = (t) => village.countActive(t);
    const barracks = count(BuildingType.BARRACKS);
    const smithy = count(BuildingType.SMITHY) + count(BuildingType.FOUNDRY) + count(BuildingType.IRONWORKS);
    const keep = count(BuildingType.KEEP) + count(BuildingType.SKY_CITADEL) + count(BuildingType.GRAND_COLOSSEUM);
    const forge = count(BuildingType.AETHER_FORGE) + count(BuildingType.CANNON_FOUNDRY) + count(BuildingType.SHIELD_DOME);

    const techHp = village.techNode?.hpMult ?? 1;
    const hpMult = techHp * (1.35 + Math.min(0.45, barracks * 0.1 + keep * 0.15 + forge * 0.12));
    const dmgMult = 1.28 + Math.min(0.48, smithy * 0.1 + barracks * 0.06 + forge * 0.14);
    const armor = Math.min(0.45, 0.08 + village.techLevel * 0.04 + smithy * 0.04 + keep * 0.05 + forge * 0.06);
    return { hpMult, dmgMult, armor };
}

/**
 * Assigns a balanced Combat Class to a soldier based on Race, Buildings, and existing Army mix.
 */
export function assignCombatClass(entity, village, existingSoldiers = []) {
    if (!village) return CombatClass.VANGUARD;
    const counts = { vanguard: 0, archer: 0, cavalry: 0, siege: 0, battlemage: 0 };
    for (const s of existingSoldiers) {
        if (s.unitClass && counts[s.unitClass] !== undefined) counts[s.unitClass]++;
    }
    const total = Math.max(1, existingSoldiers.length);

    const hasArchery = village.countActive(BuildingType.ARCHERY_RANGE) > 0 || village.techLevel >= 2;
    const hasStables = village.countActive(BuildingType.STABLES) > 0 || village.countActive(BuildingType.CORRAL) > 0 || village.techLevel >= 3;
    const hasSiege = village.countActive(BuildingType.WORKSHOP) > 0 || village.countActive(BuildingType.CANNON_FOUNDRY) > 0 || village.countActive(BuildingType.FOUNDRY) > 0 || village.techLevel >= 2;
    const hasMage = village.countActive(BuildingType.TEMPLE) > 0 || village.countActive(BuildingType.ACADEMY) > 0 || village.countActive(BuildingType.ARCANE_SPIRE) > 0;

    // Race-flavored target composition ratios
    const targets = {
        [RaceId.HUMAN]: { vanguard: 0.36, archer: 0.24, cavalry: 0.16, siege: 0.14, battlemage: 0.10 },
        [RaceId.ELF]:   { vanguard: 0.18, archer: 0.44, cavalry: 0.12, siege: 0.10, battlemage: 0.16 },
        [RaceId.DWARF]: { vanguard: 0.42, archer: 0.14, cavalry: 0.08, siege: 0.28, battlemage: 0.08 },
        [RaceId.ORC]:   { vanguard: 0.44, archer: 0.12, cavalry: 0.24, siege: 0.14, battlemage: 0.06 },
    }[village.race] || { vanguard: 0.4, archer: 0.25, cavalry: 0.15, siege: 0.12, battlemage: 0.08 };

    const candidates = [
        { cls: CombatClass.VANGUARD, ok: true },
        { cls: CombatClass.ARCHER, ok: hasArchery || village.race === RaceId.ELF },
        { cls: CombatClass.CAVALRY, ok: hasStables || village.race === RaceId.ORC },
        { cls: CombatClass.SIEGE, ok: hasSiege || village.race === RaceId.DWARF },
        { cls: CombatClass.BATTLEMAGE, ok: hasMage },
    ];

    let bestCls = CombatClass.VANGUARD;
    let bestDeficit = -Infinity;
    for (const c of candidates) {
        if (!c.ok) continue;
        const deficit = (targets[c.cls] || 0.1) - (counts[c.cls] / total);
        if (deficit > bestDeficit) {
            bestDeficit = deficit;
            bestCls = c.cls;
        }
    }
    return bestCls;
}

/**
 * Checks whether a straight line between two cities crosses deep water (requiring Warship amphibious assault).
 */
export function routeCrossesDeepWater(world, ax, ay, bx, by) {
    const steps = Math.max(8, Math.ceil(dist(ax, ay, bx, by) * 1.1));
    let waterTiles = 0;
    for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const tile = world.getTile(Math.floor(ax + (bx - ax) * t), Math.floor(ay + (by - ay) * t));
        if (tile && tile.type === TileType.DEEP_WATER) {
            waterTiles++;
            if (waterTiles >= 2) return true;
        }
    }
    return false;
}

/** Recent tactics a village remembers (newest last) and the repeat penalty by recency (newest first). */
export const TACTIC_MEMORY = 4;
const TACTIC_REPEAT_PENALTY = Object.freeze([24, 14, 7, 3]);

/**
 * Records how a campaign wave with `tacticId` ended ('win' = city taken, 'loss' = wave broken or
 * stalled out, null = called off): keeps the village's recent-tactic memory (lastTacticId and
 * tacticHistory) and a small per-tactic win/loss tally the picker learns from.
 */
export function recordTacticOutcome(village, tacticId, outcome = null) {
    if (!village || !tacticId) return;
    village.lastTacticId = tacticId;
    const hist = Array.isArray(village.tacticHistory) ? village.tacticHistory : (village.tacticHistory = []);
    hist.push(tacticId);
    if (hist.length > TACTIC_MEMORY) hist.splice(0, hist.length - TACTIC_MEMORY);
    if (outcome === 'win' || outcome === 'loss') {
        const rec = (village.tacticRecord ||= {});
        const r = (rec[tacticId] ||= { win: 0, loss: 0 });
        r[outcome]++;
    }
}

/**
 * Context-aware offensive tactic picker: chooses among the 5 unique tactics of the attacker's race.
 * Score = random flair (0..14) + situational fit (sea crossing, enemy towers / walls, capital,
 * numbers) + a little learning from past wins / losses, minus a repeat penalty that fades over the
 * last TACTIC_MEMORY waves, so a race cycles through its repertoire instead of one favourite.
 */
export function chooseOffensiveTactic(village, targetVillage, ai, lastTacticId = null) {
    const pool = RACE_TACTIC_IDS[village.race] || RACE_TACTIC_IDS[RaceId.HUMAN];
    const allowed = pool
        .map((id) => OFFENSIVE_TACTICS[id])
        .filter((t) => t && village.techLevel >= (t.minTier || 1));
    if (allowed.length === 0) return OFFENSIVE_TACTICS[pool[0]];

    const intel = village.warIntel?.get(targetVillage.id);
    const enemyTowers = intel?.towers ?? targetVillage.buildings.filter((b) =>
        b.constructed && !b.ruined && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET)
    ).length;
    const enemyWalls = intel?.walls ?? targetVillage.buildings.filter((b) =>
        b.constructed && !b.ruined && (b.type === BuildingType.WALL || b.type === BuildingType.PRISM_WALL)
    ).length;
    const crossesSea = routeCrossesDeepWater(ai.world, village.centerX, village.centerY, targetVillage.centerX, targetVillage.centerY);

    const hist = Array.isArray(village.tacticHistory) ? village.tacticHistory : [];
    const recent = hist.length > 0 ? hist : (lastTacticId ? [lastTacticId] : []);
    let best = allowed[0];
    let bestScore = -Infinity;
    for (const tac of allowed) {
        let score = 10 + simRandom() * 14;
        // Adapt between waves: the newer the use, the bigger the penalty.
        for (let k = 0; k < recent.length; k++) {
            if (recent[recent.length - 1 - k] === tac.id) score -= TACTIC_REPEAT_PENALTY[k] ?? 0;
        }
        const rec = village.tacticRecord?.[tac.id];
        if (rec) score += Math.max(-8, Math.min(8, (rec.win - rec.loss) * 3));
        if (crossesSea && tac.preferNaval) score += 28;
        if (enemyTowers + enemyWalls >= 2 && (tac.siegeMult || 1) >= 1.6) score += 22;
        if (enemyTowers >= 2 && (tac.towerResist || 0) >= 0.3) score += 14;
        if (targetVillage.isCapital && (tac.snipeLeader || tac.id === 'human_royal_crusade' || tac.id === 'orc_waaagh')) score += 16;
        if (village.population >= targetVillage.population * 1.25 && (tac.id === 'orc_waaagh' || tac.id === 'elf_crescent' || tac.id === 'human_pincer')) score += 12;
        if (score > bestScore) {
            bestScore = score;
            best = tac;
        }
    }
    return best;
}

/**
 * Context-aware defensive doctrine picker when a city detects incoming invaders.
 */
export function chooseDefensiveDoctrine(village, attackers, defenders, ai) {
    const hall = village.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
    const hallHpRatio = hall ? hall.hp / Math.max(1, hall.maxHp) : 1;
    const ratio = defenders.length / Math.max(1, attackers.length);
    const towers = village.buildings.filter((b) =>
        b.constructed && !b.ruined && (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET)
    ).length;
    const hasAllies = ai.villages.some((o) =>
        o.id !== village.id && o.population >= 8 && (o.kingdomId === village.kingdomId ||
            (ai._isCoalitionPartner ? ai._isCoalitionPartner(village, o) : village.getRelationTier(o.kingdomId) === 'allied'))
    );

    // Hopelessly outnumbered with nothing to hold: scatter the people into the shelters and let the
    // garrison guard them rather than throwing everyone at the horde (unless allies can come).
    if (!hasAllies && attackers.length >= 6 && ratio < 0.3 && towers === 0 && (village.captureProgress || 0) < 22) {
        return DEFENSIVE_DOCTRINES.dispersed_evacuation;
    }
    if (hallHpRatio < 0.65 || (village.captureProgress || 0) >= 22) {
        return DEFENSIVE_DOCTRINES.militia_levy;
    }
    // Trade-first cultures (humans) lean on their alliances before anything else.
    const allyCall = village.race === RaceId.HUMAN ? 0.85 : 0.55;
    if (hasAllies && ratio < 0.85 && (village.activeDefense === 'allied_reinforcement' || simRandom() < allyCall)) { // once called, the allies are counted on
        return DEFENSIVE_DOCTRINES.allied_reinforcement;
    }
    if (village.race === RaceId.ORC && ratio >= 0.7) {
        return DEFENSIVE_DOCTRINES.counter_sally;
    }
    if (village.race === RaceId.ELF && ratio < 1.15) {
        return DEFENSIVE_DOCTRINES.guerrilla_harass;
    }
    if ((village.race === RaceId.DWARF || towers >= 2) && ratio < 1.1) {
        return DEFENSIVE_DOCTRINES.fortress_stand;
    }
    if (ratio >= 1.1) {
        return DEFENSIVE_DOCTRINES.counter_sally;
    }
    return ratio < 0.6 ? DEFENSIVE_DOCTRINES.guerrilla_harass : DEFENSIVE_DOCTRINES.fortress_stand;
}


/**
 * Defence against monsters (no war needed). `monsterPow` is the summed threat power of the beasts
 * near town, `defenderPow` the standing soldiers', `levyPow` what drafting up to MONSTER_MAX_DRAFT of
 * the adult workers would add. Returns the doctrine and the militia power to raise:
 * - beyond even a full levy -> dispersed_evacuation (shelter, guard the shelters, let towers work);
 * - soldiers alone too weak -> militia_levy sized to reach MONSTER_ENGAGE_ODDS x the threat;
 * - otherwise the race's usual stance (counter sally / fortress / guerrilla).
 */
export const MONSTER_ENGAGE_ODDS = 1.3;
export const MONSTER_MAX_DRAFT = 0.6;

export function chooseMonsterDoctrine(village, monsterPow, defenderPow, levyPow) {
    if (defenderPow + levyPow < monsterPow * 0.8) {
        return { doctrine: DEFENSIVE_DOCTRINES.dispersed_evacuation, militiaPow: 0, engage: false };
    }
    if (defenderPow < monsterPow * MONSTER_ENGAGE_ODDS) {
        return { doctrine: DEFENSIVE_DOCTRINES.militia_levy, militiaPow: monsterPow * MONSTER_ENGAGE_ODDS - defenderPow, engage: true };
    }
    const doctrine =
        village.race === RaceId.ELF ? DEFENSIVE_DOCTRINES.guerrilla_harass :
        village.race === RaceId.DWARF ? DEFENSIVE_DOCTRINES.fortress_stand :
        DEFENSIVE_DOCTRINES.counter_sally;
    return { doctrine, militiaPow: 0, engage: true };
}

/**
 * Active coordinated military Campaign (ArmyGroup) belonging to an attacking village.
 * Eliminates 1-by-1 feeding & Banner Bearer clumping by using real staging & spaced formation slots!
 */
export class ArmyGroup {
    constructor(village, targetVillage, tactic, isNaval = false) {
        this.id = nextSimId('campaign');
        this.villageId = village.id;
        this.kingdomId = village.kingdomId;
        this.targetVillageId = targetVillage.id;
        this.race = village.race;
        this.tacticId = tactic.id;
        this.tactic = tactic;
        this.isNaval = isNaval;
        this.phase = 'staging'; // 'staging' | 'marching' | 'naval' | 'assaulting' | 'regroup'
        this.timer = 0;
        this.commanderId = null;
        this.memberIds = [];
        this.vesselId = null;

        // Compute staging point on the edge of own city facing the target!
        const ang = Math.atan2(targetVillage.centerY - village.centerY, targetVillage.centerX - village.centerX);
        const stageR = Math.min(8, Math.max(4, (village.getUrbanRadius?.() || 8) * 0.55));
        this.stageX = village.centerX + 0.5 + Math.cos(ang) * stageR;
        this.stageY = village.centerY + 0.5 + Math.sin(ang) * stageR;
        this.anchorX = this.stageX;
        this.anchorY = this.stageY;
        this.marchAngle = ang;
    }

    /**
     * Computes a spaced, non-clumping tactical world position for soldier `slotIndex` of `total`.
     */
    computeFormationPoint(slotIndex, total, unitClass, targetX, targetY) {
        const ang = Math.atan2(targetY - this.anchorY, targetX - this.anchorX);
        const perpX = -Math.sin(ang);
        const perpY = Math.cos(ang);
        const fwdX = Math.cos(ang);
        const fwdY = Math.sin(ang);
        const spacing = 1.4;
        const n = Math.max(1, total);
        const centered = slotIndex - (n - 1) * 0.5;
        const f = this.tactic.formation || 'line';

        if (f === 'pincer') {
            const isFlanker = unitClass === CombatClass.CAVALRY || (slotIndex % 5 >= 3);
            if (isFlanker) {
                const side = slotIndex % 2 === 0 ? 1 : -1;
                const flankAng = ang + side * (this.tactic.flankAngle || 1.1);
                const rad = 5.5 + (slotIndex % 3) * 1.1;
                return {
                    x: targetX - Math.cos(flankAng) * rad,
                    y: targetY - Math.sin(flankAng) * rad,
                };
            }
        }

        if (f === 'crescent') {
            const frac = n > 1 ? (slotIndex / (n - 1)) - 0.5 : 0;
            const arcAng = ang + Math.PI + frac * Math.PI * 0.95;
            const rad = unitClass === CombatClass.ARCHER || unitClass === CombatClass.SIEGE ? 5.6 : 4.0;
            return {
                x: targetX + Math.cos(arcAng) * rad,
                y: targetY + Math.sin(arcAng) * rad,
            };
        }

        if (f === 'artillery_line') {
            const isBack = unitClass === CombatClass.SIEGE || unitClass === CombatClass.ARCHER || unitClass === CombatClass.BATTLEMAGE;
            const standoff = isBack ? (this.tactic.standoffDist || 6.0) : 3.2;
            const lateral = Math.max(-5, Math.min(5, centered * spacing));
            return {
                x: targetX - fwdX * standoff + perpX * lateral,
                y: targetY - fwdY * standoff + perpY * lateral,
            };
        }

        if (f === 'wedge') {
            const row = Math.floor(slotIndex / 2);
            const side = slotIndex % 2 === 0 ? 1 : -1;
            const distBack = 2.0 + row * 1.2;
            return {
                x: targetX - fwdX * distBack + perpX * side * (0.7 + row * 0.95),
                y: targetY - fwdY * distBack + perpY * side * (0.7 + row * 0.95),
            };
        }

        if (f === 'box') {
            const cols = Math.max(2, Math.ceil(Math.sqrt(n)));
            const r = Math.floor(slotIndex / cols);
            const c = (slotIndex % cols) - (cols - 1) * 0.5;
            return {
                x: targetX - fwdX * (2.6 + r * 1.35) + perpX * (c * 1.35),
                y: targetY - fwdY * (2.6 + r * 1.35) + perpY * (c * 1.35),
            };
        }

        // Default 'line' / Phalanx: vanguards front, archers/siege 3 tiles behind
        const isBack = unitClass === CombatClass.ARCHER || unitClass === CombatClass.SIEGE || unitClass === CombatClass.BATTLEMAGE;
        const depth = isBack ? 5.0 : 2.2;
        const lateral = Math.max(-6, Math.min(6, centered * spacing));
        return {
            x: targetX - fwdX * depth + perpX * lateral,
            y: targetY - fwdY * depth + perpY * lateral,
        };
    }

    /**
     * Picks the highest-priority hostile building to demolish for the current offensive tactic!
     */
    pickPriorityBuilding(targetVillage, soldierX, soldierY, unitClass) {
        if (!targetVillage) return null;
        const live = targetVillage.buildings.filter((b) => b.constructed && !b.ruined && b.hp > 0);
        if (live.length === 0) return null;

        const liveTowers = live.filter((b) => b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET).length;
        const order = this.tactic.focusBuildings || ['turret', 'watchtower', 'wall', 'town_hall'];
        let best = null;
        let bestScore = -Infinity;

        for (const b of live) {
            let score = 0;
            const idx = order.indexOf(b.type);
            // Raiders want the stores, not the walls: only the plunder targets are worth their time.
            if (this.tactic.raid && idx < 0) continue;
            if (idx >= 0) score += (order.length - idx) * 18;
            if (b.type === BuildingType.TOWN_HALL) {
                score += liveTowers === 0 ? 90 : 36; // Focus down Town Hall immediately once towers fall!
            } else if (b.type === BuildingType.WATCHTOWER || b.type === BuildingType.TURRET) {
                score += 32;
            } else if (b.type === BuildingType.WALL || b.type === BuildingType.PRISM_WALL) {
                score += 20;
            } else if (idx < 0) {
                score += 4;
            }

            if (unitClass === CombatClass.SIEGE && (b.type === BuildingType.TURRET || b.type === BuildingType.WATCHTOWER || b.type === BuildingType.WALL || b.type === BuildingType.PRISM_WALL)) {
                score += 28;
            }
            const d = distToBuilding(soldierX, soldierY, b);
            score -= d * 1.6;
            if (score > bestScore) {
                bestScore = score;
                best = b;
            }
        }
        return best;
    }
}
