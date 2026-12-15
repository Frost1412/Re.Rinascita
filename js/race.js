/**
 * Race, animal, monster, and Unit Trait definitions for RE.Rinascita.
 * Modeled after WorldBox's core sandbox design:
 * - Humans: balanced all-rounders
 * - Elves: fast, forest-friendly
 * - Dwarves: sturdy mountain miners
 * - Orcs: aggressive, high HP raiders
 * - Sheep: peaceful herding grazers
 * - Wolves: pack predators hunting sheep & weak units
 * - Demons: fire-immune destroyers attacking everyone
 * - Zombies: contagious undead
 */

import { TileType } from './config.js';
import { simRandom } from './simContext.js';

export const RaceId = Object.freeze({
    HUMAN: 'human',
    ELF: 'elf',
    DWARF: 'dwarf',
    ORC: 'orc',
    SHEEP: 'sheep',
    WOLF: 'wolf',
    DEMON: 'demon',
    ZOMBIE: 'zombie',
    CHICKEN: 'chicken',
    BEAR: 'bear',
    CRAB: 'crab',
    SKELETON: 'skeleton',
    DRAGON: 'dragon',
    GOLEM: 'golem',
    CRABZILLA: 'crabzilla',
    // 18 Fantasy Bestiary additions (total 33 species!)
    DEER: 'deer',
    BOAR: 'boar',
    FOX: 'fox',
    RABBIT: 'rabbit',
    PENGUIN: 'penguin',
    SCORPION: 'scorpion',
    TURTLE: 'turtle',
    SLIME: 'slime',
    UNICORN: 'unicorn',
    ENT: 'ent',
    GRIFFIN: 'griffin',
    YETI: 'yeti',
    DIREWOLF: 'direwolf',
    WISP: 'wisp',
    PHOENIX: 'phoenix',
    KRAKEN: 'kraken',
    SEA_SERPENT: 'sea_serpent',
    REEF_SHARK: 'reef_shark',
    HYDRA: 'hydra',
    FROSTWYRM: 'frostwyrm',
});

export const TRAIT_DEFS = Object.freeze({
    strong: { id: 'strong', icon: '💪', dmgMult: 1.3 },
    giant: { id: 'giant', icon: '🛡', hpMult: 1.4 },
    fast: { id: 'fast', icon: '⚡', speedMult: 1.25 },
    wise: { id: 'wise', icon: '📖', workMult: 1.3 },
    regen: { id: 'regen', icon: '💚', regenRate: 2.2 },
    fireproof: { id: 'fireproof', icon: '🔥', fireImmune: true },
    veteran: { id: 'veteran', icon: '🎖', hpMult: 1.25, dmgMult: 1.25 },
    immortal: { id: 'immortal', icon: '∞', immortal: true, hpMult: 1.2 },
    blessed: { id: 'blessed', icon: '✦', hpMult: 1.35, dmgMult: 1.3, speedMult: 1.15, regenRate: 3.5 },
});

export const ALL_EDITABLE_TRAITS = Object.freeze(['strong', 'giant', 'fast', 'wise', 'regen', 'fireproof', 'veteran', 'immortal', 'blessed']);

/** 16 Distinct NPC Personalities affecting AI behavior, combat, research & politics. */
export const PERSONALITY_DEFS = Object.freeze({
    diligent:    { id: 'diligent',    icon: '⚒', gatherMult: 1.25, buildMult: 1.25 },
    lazy:        { id: 'lazy',        icon: '💤', gatherMult: 0.78, buildMult: 0.78 },
    scholar:     { id: 'scholar',     icon: '📚', wisdomBonus: 2, studyChance: 0.78 },
    greedy:      { id: 'greedy',      icon: '💰', preferRare: true },
    brave:       { id: 'brave',       icon: '🦁', dmgMult: 1.15, noFlee: true },
    coward:      { id: 'coward',      icon: '😰', fleeHpRatio: 0.6 },
    berserker:   { id: 'berserker',   icon: '🔥', dmgMult: 1.25, noFlee: true, detectBonus: 3.0 },
    guardian:    { id: 'guardian',    icon: '🛡', preferPatrol: true },
    ambitious:   { id: 'ambitious',   icon: '👑', coupMult: 2.2 },
    charismatic: { id: 'charismatic', icon: '✨', diplomacyBonus: 2, stabilityBonus: 2 },
    pacifist:    { id: 'pacifist',    icon: '🕊', warChanceMult: 0.45 },
    paranoid:    { id: 'paranoid',    icon: '👁', detectBonus: 2.5, preferPatrol: true },
    kind:        { id: 'kind',        icon: '💚', healMult: 1.3 },
    cruel:       { id: 'cruel',       icon: '🗡', dmgMult: 1.1 },
    explorer:    { id: 'explorer',    icon: '🧭', wanderRadius: 9.0 },
    mystic:      { id: 'mystic',      icon: '🔮', wisdomBonus: 1, studyChance: 0.72 },
});

export const PERSONALITY_IDS = Object.freeze(Object.keys(PERSONALITY_DEFS));

const RACE_PERSONALITY_BIAS = Object.freeze({
    human: ['diligent', 'scholar', 'charismatic', 'greedy', 'explorer', 'kind'],
    elf:   ['scholar', 'pacifist', 'mystic', 'kind', 'explorer', 'charismatic'],
    dwarf: ['diligent', 'greedy', 'guardian', 'brave', 'paranoid', 'mystic'],
    orc:   ['berserker', 'brave', 'ambitious', 'cruel', 'paranoid', 'lazy'],
});

export function pickPersonalityForRace(raceId) {
    const bias = RACE_PERSONALITY_BIAS[raceId];
    if (bias && simRandom() < 0.62) {
        return bias[Math.floor(simRandom() * bias.length)];
    }
    return PERSONALITY_IDS[Math.floor(simRandom() * PERSONALITY_IDS.length)];
}

export const RANDOM_TRAIT_POOL = Object.freeze(['strong', 'giant', 'fast', 'wise', 'regen', 'fireproof']);

export const WORLD_AGES = Object.freeze([
    { id: 'hope', icon: '☀', tint: null, fireMult: 0.9, growthMult: 1.15, aggMult: 0.85 },
    { id: 'sun', icon: '🌞', tint: 'rgba(255, 190, 90, 0.07)', fireMult: 1.45, growthMult: 0.95, aggMult: 1.05 },
    { id: 'wonder', icon: '✨', tint: 'rgba(130, 210, 255, 0.06)', fireMult: 0.8, growthMult: 1.35, aggMult: 0.75 },
    { id: 'chaos', icon: '🌑', tint: 'rgba(160, 28, 36, 0.12)', fireMult: 1.5, growthMult: 0.9, aggMult: 1.85 },
    { id: 'tears', icon: '🌧', tint: 'rgba(65, 115, 175, 0.11)', fireMult: 0.35, growthMult: 1.1, aggMult: 0.9 },
]);

/**
 * Movement domain of a race: the single source of every swim / water / deep-water rule.
 * - land:       walks on land, wades shallow water, never enters deep water.
 * - amphibious: land, shallow and deep water; wanders only within a few tiles of the shore.
 * - aquatic:    shallow and deep water only, never land.
 * - flying:     crosses any terrain (including deep water); still prefers land when wandering.
 */
export const HABITAT = Object.freeze({
    LAND: 'land',
    AMPHIBIOUS: 'amphibious',
    AQUATIC: 'aquatic',
    FLYING: 'flying',
});

/** Habitat of a race id (defaults to land). */
export function raceHabitat(raceId) {
    return RACES[raceId]?.habitat || HABITAT.LAND;
}

/** True if units of this race may cross deep water (amphibious, aquatic and flying races). */
export function habitatCrossesDeepWater(raceId) {
    return raceHabitat(raceId) !== HABITAT.LAND;
}

/** Default body radius (tiles) of a person / ordinary animal; giants override `bodyRadius` in RACES. */
export const DEFAULT_BODY_RADIUS = 0.2;

/** Body radius (tiles) used by melee reach and separation. */
export function raceBodyRadius(raceId) {
    return RACES[raceId]?.bodyRadius ?? DEFAULT_BODY_RADIUS;
}

export const RACES = Object.freeze({
    [RaceId.HUMAN]: {
        id: RaceId.HUMAN, habitat: HABITAT.LAND,
        label: 'Human',
        isCivilized: true,
        isHostile: false,
        maxHp: 100,
        damage: 10,
        speed: 1.85, // Tiles per second
        maxAge: 75,
        gatherSpeed: 1.0,
        aggression: 0.32,
        fireImmune: false,
        innateTraits: ['wise'],
        favoredSeason: 'summer',
        buildStyle: 'balanced',
        archStyle: { wall: '#e6ccb2', roof: '#bc6c25', trim: '#3a86ff' },
        favoredBiomes: [TileType.GRASS, TileType.SAND],
        bodyColor: '#f4d35e',
        accentColor: '#3a86ff',
        villageColor: '#3a86ff',
        namePrefixes: ['Oak', 'River', 'Bright', 'West', 'Gold', 'Sun'],
        nameSuffixes: ['haven', 'ford', 'wick', 'vale', 'burg', 'crest'],
    },
    [RaceId.ELF]: {
        id: RaceId.ELF, habitat: HABITAT.LAND,
        label: 'Elf',
        isCivilized: true,
        isHostile: false,
        maxHp: 85,
        damage: 11,
        speed: 2.35,
        maxAge: 130,
        gatherSpeed: 1.15,
        aggression: 0.22,
        fireImmune: false,
        innateTraits: ['fast', 'regen'],
        favoredSeason: 'spring',
        buildStyle: 'nature',
        archStyle: { wall: '#f4f1de', roof: '#2d9b72', trim: '#ffd166' },
        favoredBiomes: [TileType.FOREST, TileType.GRASS],
        bodyColor: '#b7e4c7',
        accentColor: '#2ec4b6',
        villageColor: '#2ec4b6',
        namePrefixes: ['Syl', 'Loth', 'Aer', 'Elv', 'Moon', 'Leaf'],
        nameSuffixes: ['glade', 'wood', 'spire', 'bloom', 'mere', 'song'],
    },
    [RaceId.DWARF]: {
        id: RaceId.DWARF, habitat: HABITAT.LAND,
        label: 'Dwarf',
        isCivilized: true,
        isHostile: false,
        maxHp: 130,
        damage: 13,
        speed: 1.5,
        maxAge: 105,
        gatherSpeed: 1.35, // Faster miners
        aggression: 0.38,
        fireImmune: false,
        innateTraits: ['giant', 'fireproof'],
        favoredSeason: 'winter',
        buildStyle: 'industry',
        archStyle: { wall: '#8d99ae', roof: '#4a4e69', trim: '#f4a261' },
        favoredBiomes: [TileType.MOUNTAIN, TileType.GRASS],
        bodyColor: '#e07a5f',
        accentColor: '#f2cc8f',
        villageColor: '#f4a261',
        namePrefixes: ['Iron', 'Stone', 'Deep', 'Khaz', 'Forge', 'Hammer'],
        nameSuffixes: ['hold', 'delve', 'crag', 'hall', 'peak', 'gate'],
    },
    [RaceId.ORC]: {
        id: RaceId.ORC, habitat: HABITAT.LAND,
        label: 'Orc',
        isCivilized: true,
        isHostile: false,
        maxHp: 145,
        damage: 16,
        speed: 1.75,
        maxAge: 65,
        gatherSpeed: 0.9,
        aggression: 0.72,
        fireImmune: false,
        innateTraits: ['strong', 'regen'],
        favoredSeason: 'autumn',
        buildStyle: 'war',
        archStyle: { wall: '#7f5539', roof: '#9b2226', trim: '#e63946' },
        favoredBiomes: [TileType.GRASS, TileType.ASH, TileType.SAND],
        bodyColor: '#7cb518',
        accentColor: '#d62828',
        villageColor: '#e63946',
        namePrefixes: ['Grim', 'Rok', 'Skull', 'Ash', 'Blood', 'Krog'],
        nameSuffixes: ['gar', 'mok', 'fang', 'maw', 'pit', 'crag'],
    },
    [RaceId.SHEEP]: {
        id: RaceId.SHEEP, habitat: HABITAT.LAND, rangeTiles: 40,
        label: 'Sheep',
        isCivilized: false,
        isHostile: false,
        maxHp: 35,
        damage: 0,
        speed: 1.35,
        maxAge: 56,
        meatYield: 8,
        canDomesticate: true,
        wildCap: 16,
        wildFloor: 6,
        gatherSpeed: 0,
        aggression: 0,
        behavior: { group: 'herd', skittish: true, grazer: true, activity: 'diurnal', homeRadius: 8 },
        fireImmune: false,
        favoredBiomes: [TileType.GRASS],
        bodyColor: '#f8f9fa',
        accentColor: '#495057',
    },
    [RaceId.WOLF]: {
        id: RaceId.WOLF, habitat: HABITAT.LAND, rangeTiles: 120, wildCap: 6, wildFloor: 2,
        label: 'Wolf',
        isCivilized: false,
        isHostile: true,
        prey: [RaceId.SHEEP, RaceId.HUMAN, RaceId.ELF],
        maxHp: 70,
        damage: 12,
        speed: 2.25,
        maxAge: 32,
        gatherSpeed: 0,
        aggression: 0.9,
        behavior: { group: 'pack', activity: 'nocturnal', homeRadius: 18, fleeHp: 0.25 },
        fireImmune: false,
        favoredBiomes: [TileType.FOREST, TileType.SNOW, TileType.GRASS],
        bodyColor: '#adb5bd',
        accentColor: '#343a40',
    },
    [RaceId.DEMON]: {
        id: RaceId.DEMON, habitat: HABITAT.LAND, bodyRadius: 0.3,
        label: 'Demon',
        isCivilized: false,
        isHostile: true,
        prey: null, // Attacks everyone except other demons
        maxHp: 190,
        damage: 22,
        speed: 2.0,
        maxAge: 200,
        gatherSpeed: 0,
        aggression: 1.0,
        behavior: { lairRadius: 10, fearless: true, chaseRange: 11.5, attackCooldown: 0.75 },
        fireImmune: true,
        favoredBiomes: [TileType.LAVA, TileType.ASH, TileType.MOUNTAIN],
        bodyColor: '#e63946',
        accentColor: '#ffd166',
    },
    [RaceId.ZOMBIE]: {
        id: RaceId.ZOMBIE, habitat: HABITAT.LAND,
        label: 'Zombie',
        isCivilized: false,
        isHostile: true,
        prey: null, // Attacks all living entities
        maxHp: 95,
        damage: 11,
        speed: 1.25,
        maxAge: 140,
        gatherSpeed: 0,
        aggression: 1.0,
        behavior: { undead: true, fearless: true, activity: 'nocturnal', homeRadius: 14, onHit: { infect: 0.55 } },
        fireImmune: false,
        favoredBiomes: [TileType.ASH, TileType.GRASS],
        bodyColor: '#6a994e',
        accentColor: '#386641',
    },
    [RaceId.CHICKEN]: {
        id: RaceId.CHICKEN, habitat: HABITAT.LAND, rangeTiles: 40,
        label: 'Chicken',
        isCivilized: false,
        isHostile: false,
        maxHp: 20,
        damage: 0,
        speed: 1.45,
        maxAge: 38,
        meatYield: 4,
        canDomesticate: true,
        wildCap: 14,
        wildFloor: 5,
        gatherSpeed: 0,
        aggression: 0,
        behavior: { group: 'herd', skittish: true, grazer: true, activity: 'diurnal', homeRadius: 6 },
        fireImmune: false,
        favoredBiomes: [TileType.GRASS],
        bodyColor: '#ffffff',
        accentColor: '#e63946',
    },
    [RaceId.BEAR]: {
        id: RaceId.BEAR, habitat: HABITAT.LAND, bodyRadius: 0.3, rangeTiles: 160, wildCap: 4, wildFloor: 2,
        label: 'Bear',
        isCivilized: false,
        isHostile: false,
        maxHp: 175,
        damage: 18,
        speed: 1.55,
        maxAge: 45,
        gatherSpeed: 0,
        aggression: 0.45,
        behavior: { retaliate: true, homeRadius: 14 },
        fireImmune: false,
        favoredBiomes: [TileType.FOREST, TileType.MOUNTAIN],
        bodyColor: '#6f4e37',
        accentColor: '#3e2723',
    },
    [RaceId.CRAB]: {
        id: RaceId.CRAB, habitat: HABITAT.AMPHIBIOUS, rangeTiles: 14,
        label: 'Crab',
        isCivilized: false,
        isHostile: false,
        maxHp: 28,
        damage: 2,
        speed: 1.35,
        maxAge: 52,
        meatYield: 5,
        canDomesticate: false,
        wildCap: 8,
        wildFloor: 4,
        gatherSpeed: 0,
        aggression: 0,
        behavior: { skittish: true, grazer: true, homeRadius: 6 },
        fireImmune: false,
        favoredBiomes: [TileType.SAND, TileType.SHALLOW_WATER],
        bodyColor: '#ff595e',
        accentColor: '#b5171e',
    },
    [RaceId.SKELETON]: {
        id: RaceId.SKELETON, habitat: HABITAT.LAND,
        label: 'Skeleton',
        isCivilized: false,
        isHostile: true,
        prey: null,
        maxHp: 75,
        damage: 12,
        speed: 1.55,
        maxAge: 150,
        gatherSpeed: 0,
        aggression: 1.0,
        behavior: { undead: true, fearless: true, activity: 'nocturnal', homeRadius: 12 },
        fireImmune: false,
        favoredBiomes: [TileType.ASH, TileType.MOUNTAIN],
        bodyColor: '#e9ecef',
        accentColor: '#adb5bd',
    },
    [RaceId.DRAGON]: {
        id: RaceId.DRAGON, habitat: HABITAT.FLYING, bodyRadius: 0.6,
        label: 'Dragon',
        isCivilized: false,
        isHostile: true,
        prey: null,
        maxHp: 420,
        damage: 34,
        speed: 2.4,
        maxAge: 260,
        gatherSpeed: 0,
        aggression: 1.0,
        behavior: { lairRadius: 12, fearless: true, chaseRange: 11.5, attackCooldown: 0.65, onHit: { ignite: 45 } },
        fireImmune: true,
        favoredBiomes: [TileType.MOUNTAIN, TileType.LAVA, TileType.ASH],
        bodyColor: '#d00000',
        accentColor: '#ffd166',
    },
    [RaceId.GOLEM]: {
        id: RaceId.GOLEM, habitat: HABITAT.LAND, bodyRadius: 0.4,
        label: 'Golem',
        isCivilized: false,
        isHostile: false,
        maxHp: 340,
        damage: 26,
        speed: 1.15,
        maxAge: 280,
        gatherSpeed: 0,
        aggression: 0.4,
        behavior: { retaliate: true, homeRadius: 12 },
        fireImmune: true,
        favoredBiomes: [TileType.MOUNTAIN, TileType.FOREST],
        bodyColor: '#6c757d',
        accentColor: '#72efdd',
    },
    [RaceId.CRABZILLA]: {
        id: RaceId.CRABZILLA, habitat: HABITAT.AMPHIBIOUS, bodyRadius: 1.3,
        label: 'Crabzilla',
        isCivilized: false,
        isHostile: true,
        prey: null,
        maxHp: 950,
        damage: 48,
        speed: 1.1,
        maxAge: 360,
        gatherSpeed: 0,
        aggression: 1.0,
        behavior: { lairRadius: 10, fearless: true, chaseRange: 11.5 },
        fireImmune: true,
        favoredBiomes: [TileType.SAND, TileType.SHALLOW_WATER],
        bodyColor: '#d00000',
        accentColor: '#ffd166',
    },
    // --- 8 Biome Wildlife ---
    [RaceId.DEER]: {
        id: RaceId.DEER, habitat: HABITAT.LAND, rangeTiles: 50, label: 'Deer', isCivilized: false, isHostile: false,
        behavior: { group: 'herd', skittish: true, grazer: true, activity: 'diurnal', homeRadius: 12, stamina: 7 },
        maxHp: 55, damage: 4, speed: 2.35, maxAge: 68, gatherSpeed: 0, aggression: 0,
        meatYield: 10, canDomesticate: true, wildCap: 14, wildFloor: 5,
        fireImmune: false, favoredBiomes: [TileType.FOREST, TileType.GRASS],
        bodyColor: '#b07d4f', accentColor: '#f4d35e',
    },
    [RaceId.BOAR]: {
        id: RaceId.BOAR, habitat: HABITAT.LAND, rangeTiles: 60, label: 'Boar', isCivilized: false, isHostile: false,
        behavior: { retaliate: true, courage: 2.2, activity: 'diurnal', homeRadius: 10 },
        maxHp: 85, damage: 11, speed: 1.85, maxAge: 68, gatherSpeed: 0, aggression: 0.25,
        meatYield: 12, canDomesticate: true, wildCap: 12, wildFloor: 4,
        fireImmune: false, favoredBiomes: [TileType.FOREST, TileType.GRASS],
        bodyColor: '#6b4226', accentColor: '#f8f9fa',
    },
    [RaceId.FOX]: {
        id: RaceId.FOX, habitat: HABITAT.LAND, rangeTiles: 110, wildCap: 5, wildFloor: 2, label: 'Fox', isCivilized: false, isHostile: true,
        behavior: { activity: 'nocturnal', homeRadius: 12 },
        prey: [RaceId.CHICKEN, RaceId.RABBIT],
        maxHp: 48, damage: 8, speed: 2.5, maxAge: 28, gatherSpeed: 0, aggression: 0.55,
        fireImmune: false, favoredBiomes: [TileType.FOREST, TileType.SNOW],
        bodyColor: '#f48c06', accentColor: '#ffffff',
    },
    [RaceId.RABBIT]: {
        id: RaceId.RABBIT, habitat: HABITAT.LAND, rangeTiles: 35, label: 'Rabbit', isCivilized: false, isHostile: false,
        behavior: { skittish: true, grazer: true, homeRadius: 6, stamina: 6 },
        maxHp: 22, damage: 0, speed: 2.6, maxAge: 38, gatherSpeed: 0, aggression: 0,
        meatYield: 4, canDomesticate: true, wildCap: 12, wildFloor: 5,
        fireImmune: false, favoredBiomes: [TileType.GRASS, TileType.SNOW],
        bodyColor: '#f8f9fa', accentColor: '#ffccd5',
    },
    [RaceId.PENGUIN]: {
        id: RaceId.PENGUIN, habitat: HABITAT.AMPHIBIOUS, rangeTiles: 20, label: 'Penguin', isCivilized: false, isHostile: false,
        behavior: { group: 'herd', skittish: true, grazer: true, homeRadius: 8 },
        maxHp: 40, damage: 2, speed: 1.45, maxAge: 52, gatherSpeed: 0, aggression: 0,
        meatYield: 6, canDomesticate: false, wildCap: 6, wildFloor: 3,
        fireImmune: false, favoredBiomes: [TileType.SNOW, TileType.SHALLOW_WATER],
        bodyColor: '#1b263b', accentColor: '#ff9f1c',
    },
    [RaceId.SCORPION]: {
        id: RaceId.SCORPION, habitat: HABITAT.LAND, rangeTiles: 40, wildCap: 5, wildFloor: 2, label: 'Scorpion', isCivilized: false, isHostile: true,
        behavior: { activity: 'nocturnal', homeRadius: 8, onHit: { poison: 4 } },
        prey: [RaceId.CHICKEN, RaceId.RABBIT, RaceId.HUMAN],
        maxHp: 62, damage: 12, speed: 1.75, maxAge: 32, gatherSpeed: 0, aggression: 0.78,
        fireImmune: true, favoredBiomes: [TileType.SAND, TileType.ASH],
        bodyColor: '#9c6644', accentColor: '#ffd166',
    },
    [RaceId.TURTLE]: {
        id: RaceId.TURTLE, habitat: HABITAT.AMPHIBIOUS, rangeTiles: 18, label: 'Turtle', isCivilized: false, isHostile: false,
        behavior: { skittish: true, grazer: true, homeRadius: 6 },
        maxHp: 145, damage: 4, speed: 0.95, maxAge: 52, gatherSpeed: 0, aggression: 0,
        meatYield: 7, canDomesticate: false, wildCap: 6, wildFloor: 2,
        fireImmune: false, favoredBiomes: [TileType.SAND, TileType.SHALLOW_WATER],
        bodyColor: '#2d6a4f', accentColor: '#b7e4c7',
    },
    [RaceId.SLIME]: {
        id: RaceId.SLIME, habitat: HABITAT.LAND, rangeTiles: 90, wildCap: 6, wildFloor: 2, label: 'Slime', isCivilized: false, isHostile: false,
        behavior: { homeRadius: 8 },
        maxHp: 44, damage: 5, speed: 1.3, maxAge: 45, gatherSpeed: 0, aggression: 0.15,
        fireImmune: false, favoredBiomes: [TileType.GRASS, TileType.FOREST],
        bodyColor: '#48bfe3', accentColor: '#caf0f8',
    },
    // --- 6 Fantasy Guardians ---
    [RaceId.UNICORN]: {
        id: RaceId.UNICORN, habitat: HABITAT.LAND, rangeTiles: 300, wildCap: 3, wildFloor: 1, label: 'Unicorn', isCivilized: false, isHostile: false,
        behavior: { guardian: true, healer: true, retaliate: true, courage: 1.5, homeRadius: 16 },
        maxHp: 180, damage: 14, speed: 2.65, maxAge: 180, gatherSpeed: 0, aggression: 0,
        fireImmune: false, innateTraits: ['fast', 'regen'],
        favoredBiomes: [TileType.FOREST, TileType.GRASS],
        bodyColor: '#f8f9fa', accentColor: '#ffd166',
    },
    [RaceId.ENT]: {
        id: RaceId.ENT, habitat: HABITAT.LAND, bodyRadius: 0.4, rangeTiles: 250, wildCap: 3, wildFloor: 1, label: 'Treant', isCivilized: false, isHostile: false,
        behavior: { guardian: true, forestWarden: true, retaliate: true, courage: 3, homeRadius: 8 },
        maxHp: 320, damage: 22, speed: 0.95, maxAge: 320, gatherSpeed: 0, aggression: 0.1,
        fireImmune: false, innateTraits: ['giant', 'regen'],
        favoredBiomes: [TileType.FOREST],
        bodyColor: '#5c4033', accentColor: '#52b788',
    },
    [RaceId.GRIFFIN]: {
        id: RaceId.GRIFFIN, habitat: HABITAT.FLYING, bodyRadius: 0.35, rangeTiles: 250, wildCap: 2, wildFloor: 1, label: 'Griffin', isCivilized: false, isHostile: false,
        behavior: { guardian: true, retaliate: true, homeRadius: 18 },
        maxHp: 240, damage: 24, speed: 2.75, maxAge: 150, gatherSpeed: 0, aggression: 0.35,
        fireImmune: false, innateTraits: ['fast', 'strong'],
        favoredBiomes: [TileType.MOUNTAIN, TileType.GRASS],
        bodyColor: '#d4a373', accentColor: '#ffd166',
    },
    [RaceId.YETI]: {
        id: RaceId.YETI, habitat: HABITAT.LAND, bodyRadius: 0.35, label: 'Yeti', isCivilized: false, isHostile: true,
        behavior: { homeRadius: 12 },
        prey: null, maxHp: 290, damage: 24, speed: 1.45, maxAge: 170, gatherSpeed: 0, aggression: 0.65,
        fireImmune: false, innateTraits: ['giant', 'strong'],
        favoredBiomes: [TileType.SNOW, TileType.MOUNTAIN],
        bodyColor: '#e9ecef', accentColor: '#48bfe3',
    },
    [RaceId.DIREWOLF]: {
        id: RaceId.DIREWOLF, habitat: HABITAT.LAND, label: 'Direwolf', isCivilized: false, isHostile: true,
        behavior: { group: 'pack', activity: 'nocturnal', homeRadius: 20, fleeHp: 0.25 },
        prey: [RaceId.SHEEP, RaceId.DEER, RaceId.HUMAN, RaceId.ELF],
        maxHp: 135, damage: 18, speed: 2.55, maxAge: 55, gatherSpeed: 0, aggression: 0.92,
        fireImmune: false, innateTraits: ['fast'],
        favoredBiomes: [TileType.FOREST, TileType.ASH, TileType.SNOW],
        bodyColor: '#2b2d42', accentColor: '#9b5de5',
    },
    [RaceId.WISP]: {
        id: RaceId.WISP, habitat: HABITAT.FLYING, rangeTiles: 120, wildCap: 5, wildFloor: 2, label: 'Wisp', isCivilized: false, isHostile: false,
        behavior: { guardian: true, activity: 'nocturnal', courage: 1.2, homeRadius: 10, onHit: { slow: 2 } },
        maxHp: 35, damage: 0, speed: 2.1, maxAge: 90, gatherSpeed: 0, aggression: 0,
        fireImmune: true, innateTraits: ['fast'],
        favoredBiomes: [TileType.FOREST, TileType.GRASS],
        bodyColor: '#72efdd', accentColor: '#fff3b0',
    },
    // --- 4 Legendary Mythical Bosses ---
    [RaceId.PHOENIX]: {
        id: RaceId.PHOENIX, habitat: HABITAT.FLYING, bodyRadius: 0.4, label: 'Phoenix', isCivilized: false, isHostile: true,
        behavior: { lairRadius: 12, fearless: true, chaseRange: 11.5 },
        prey: null, maxHp: 360, damage: 30, speed: 2.8, maxAge: 280, gatherSpeed: 0, aggression: 0.55,
        fireImmune: true, innateTraits: ['fireproof', 'regen'],
        favoredBiomes: [TileType.MOUNTAIN, TileType.SAND, TileType.ASH],
        bodyColor: '#ff6d00', accentColor: '#ffd166',
    },
    [RaceId.KRAKEN]: {
        id: RaceId.KRAKEN, habitat: HABITAT.AQUATIC, bodyRadius: 1, label: 'Kraken', isCivilized: false, isHostile: true,
        behavior: { lairRadius: 14, fearless: true, chaseRange: 11.5, shipHunter: true },
        prey: null, maxHp: 560, damage: 36, speed: 1.45, maxAge: 340, gatherSpeed: 0, aggression: 0.95,
        fireImmune: true, innateTraits: ['giant'],
        favoredBiomes: [TileType.DEEP_WATER],
        bodyColor: '#5a189a', accentColor: '#ffd166',
    },
    [RaceId.SEA_SERPENT]: {
        id: RaceId.SEA_SERPENT, habitat: HABITAT.AQUATIC, bodyRadius: 0.4, label: 'Sea Serpent', isCivilized: false, isHostile: true,
        behavior: { homeRadius: 20 },
        prey: null, maxHp: 280, damage: 22, speed: 2.35, maxAge: 260, gatherSpeed: 0, aggression: 0.9,
        fireImmune: false, innateTraits: ['fast'],
        favoredBiomes: [TileType.DEEP_WATER, TileType.SHALLOW_WATER],
        bodyColor: '#0077b6', accentColor: '#80ed99',
    },
    [RaceId.REEF_SHARK]: {
        id: RaceId.REEF_SHARK, habitat: HABITAT.AQUATIC, label: 'Reef Shark', isCivilized: false, isHostile: true,
        behavior: { homeRadius: 16 },
        prey: null, maxHp: 110, damage: 14, speed: 2.65, maxAge: 180, gatherSpeed: 0, aggression: 0.82,
        fireImmune: false, innateTraits: ['fast'],
        favoredBiomes: [TileType.SHALLOW_WATER, TileType.DEEP_WATER],
        bodyColor: '#5c6b73', accentColor: '#e0fbfc',
    },
    [RaceId.HYDRA]: {
        id: RaceId.HYDRA, habitat: HABITAT.LAND, bodyRadius: 0.6, label: 'Hydra', isCivilized: false, isHostile: true,
        behavior: { lairRadius: 9, fearless: true, chaseRange: 11.5, onHit: { poison: 4 } },
        prey: null, maxHp: 620, damage: 32, speed: 1.25, maxAge: 320, gatherSpeed: 0, aggression: 0.92,
        fireImmune: false, innateTraits: ['giant', 'regen'],
        favoredBiomes: [TileType.ASH, TileType.GRASS, TileType.SHALLOW_WATER],
        bodyColor: '#1b5139', accentColor: '#80ed99',
    },
    [RaceId.FROSTWYRM]: {
        id: RaceId.FROSTWYRM, habitat: HABITAT.FLYING, bodyRadius: 0.6, label: 'Frost Wyrm', isCivilized: false, isHostile: true,
        behavior: { lairRadius: 12, fearless: true, chaseRange: 11.5, onHit: { freeze: 1.6, snow: true } },
        prey: null, maxHp: 460, damage: 34, speed: 2.35, maxAge: 290, gatherSpeed: 0, aggression: 0.95,
        fireImmune: false, innateTraits: ['giant', 'strong'],
        favoredBiomes: [TileType.SNOW, TileType.MOUNTAIN],
        bodyColor: '#48bfe3', accentColor: '#caf0f8',
    },
});

/** Meat-bearing land/coastal fauna tracked by the independent wildlife ecological budget. */
export const MEAT_FAUNA_RACES = Object.freeze([
    RaceId.SHEEP,
    RaceId.CHICKEN,
    RaceId.DEER,
    RaceId.BOAR,
    RaceId.RABBIT,
    RaceId.CRAB,
    RaceId.PENGUIN,
    RaceId.TURTLE,
]);

/**
 * Self-sustaining wild species (bred by AISystem._updateWildlifeEcosystem). Per race:
 * - rangeTiles: favoured-biome tiles (sampled every 2nd tile, i.e. ~4 map tiles each) one animal
 *   needs: carrying capacity = favoured samples / rangeTiles, clamped to [wildFloor, wildCap].
 * - wildCap / wildFloor: absolute capacity ceiling / migration floor (repopulated when below it).
 */
export const WILD_BREEDING_RACES = Object.freeze(Object.keys(RACES).filter((r) => RACES[r].rangeTiles > 0));

/**
 * Creature behaviour parameters (`behavior` in RACES), merged over these defaults by raceBehavior().
 * - courage:      flee when the summed power of nearby threats exceeds own (+ nearby kin) power x courage.
 *                 Derived from `aggression` when omitted: 0.5 + aggression * 2.5.
 * - fleeHp:       HP fraction below which any nearby threat makes the creature flee.
 *                 Derived from `aggression` when omitted: max(0.1, 0.4 - aggression * 0.3).
 * - fearless:     never flees threats or god-power danger zones (bosses, mindless undead).
 * - skittish:     prey: flees every threat, citizens out hunting and whoever hit it.
 * - grazer:       regenerates while standing on grass / sand.
 * - stamina:      seconds of flight before the animal is winded (slowed until it recovers).
 * - alertRange:   tiles within which threats are noticed.
 * - group:        'herd' (shared alarm: the whole herd flees a threat seen by one member, flock
 *                 cohesion) | 'pack' (packmates share the pack leader's target and surround it) | null.
 * - groupRange:   tiles within which herd / pack members coordinate.
 * - homeRadius:   home-range leash around the spawn / birth point; wander prefers favoredBiomes.
 * - lairRadius:   > 0 marks a boss: its home is a lair it returns to (and heals at), defends with extra
 *                 aggro, and never chases beyond 2 x lairRadius from.
 * - chaseRange:   tiles within which enemies are chased.
 * - activity:     'diurnal' | 'nocturnal' | null: outside its active period the creature rests near home
 *                 (slower wandering, predators notice prey at 70% range).
 * - retaliate:    turns on whoever attacked it (boar, bear, guardians).
 * - guardian:     attacks monsters that are attacking citizens or peaceful animals nearby.
 * - healer:       heals wounded allies nearby (any race it is not hostile to).
 * - forestWarden: puts out burning forest nearby and attacks citizens felling trees in its grove.
 * - shipHunter:   attacks vessels near its lair.
 * - undead:       stronger and faster at night, weaker and slower in daylight unless in forest shade
 *                 (which it seeks by day).
 * - onHit:        effects of a landed hit: { infect: chance, poison: s, freeze: s, snow: bool, ignite: ticks, slow: s }.
 * - attackCooldown: seconds between attacks.
 */
export const CREATURE_BEHAVIOR_DEFAULTS = Object.freeze({
    courage: null,
    fleeHp: null,
    fearless: false,
    skittish: false,
    grazer: false,
    stamina: 10,
    alertRange: 6,
    group: null,
    groupRange: 10,
    homeRadius: 10,
    lairRadius: 0,
    chaseRange: 7.5,
    activity: null,
    retaliate: false,
    guardian: false,
    healer: false,
    forestWarden: false,
    shipHunter: false,
    undead: false,
    onHit: null,
    attackCooldown: 0.9,
});

const BEHAVIOR_CACHE = new Map();

/** Merged, frozen behaviour parameters of a race (see CREATURE_BEHAVIOR_DEFAULTS). */
export function raceBehavior(raceId) {
    let b = BEHAVIOR_CACHE.get(raceId);
    if (b) return b;
    const def = RACES[raceId] || {};
    const agg = def.aggression ?? 0;
    const merged = { ...CREATURE_BEHAVIOR_DEFAULTS, ...(def.behavior || {}) };
    if (merged.courage == null) merged.courage = 0.5 + agg * 2.5;
    if (merged.fleeHp == null) merged.fleeHp = Math.max(0.1, 0.4 - agg * 0.3);
    b = Object.freeze(merged);
    BEHAVIOR_CACHE.set(raceId, b);
    return b;
}

/**
 * Civilised race identity (A5): what each culture values, read by the planners.
 * - homeland:   town-centre terrain score (homelandScore): `centre` weights for the centre tile,
 *               `around` weights per tile within HOMELAND_RADIUS (summed, capped at `aroundCap`),
 *               `coast` bonus when water is near, `farmland` minimum of grass/forest tiles around,
 *               `woodland` minimum of forest tiles around (a town with no trees starves for wood).
 * - expandRank: frontier tile preference when the border grows (lower = claimed first; default 2).
 * - jobBias:    task-board claim bonus per job kind (village.claimJob).
 * - professions: weighted pool new workers are drawn from (by id).
 * - earlyBuildings: signature buildings unlocked before their usual era (building -> min tier).
 * - forestKeeper: fells no living tree it can avoid (placement, roads, harvest down to a stump).
 * - miningCulture: works its mines for ore all the time, not only for the next era gate.
 * - raids:      sends small raid parties for loot between (and instead of only) full war waves.
 * - tradeFirst: caravans to any peaceful neighbour, walls when threatened, allies before war.
 */
export const RACE_CULTURE = Object.freeze({
    [RaceId.HUMAN]: Object.freeze({
        homeland: { centre: { grass: 4, sand: 2, forest: 1 }, around: { grass: 0.12, sand: 0.04, mountain: -0.12 }, aroundCap: 8, coast: 3, farmland: 14, woodland: 12 },
        expandRank: { grass: 0, sand: 0, forest: 1, snow: 2, ash: 2, mountain: 3 },
        jobBias: { farm: 14, fish: 8, forage_food: 6, tend_corral: 6, build: 4 },
        professions: ['farmer', 'farmer', 'builder', 'farmer', 'fisher', 'lumberjack', 'miner', 'scholar', 'healer'],
        earlyBuildings: { windmill: 2, market: 2 },
        tradeFirst: true,
    }),
    [RaceId.ELF]: Object.freeze({
        homeland: { centre: { grass: 3, forest: 2 }, around: { forest: 0.4, grass: 0.05 }, aroundCap: 10, coast: 0, farmland: 12 },
        expandRank: { forest: 0, grass: 0, sand: 2, snow: 2, ash: 3, mountain: 3 }, // woods and the glades in them
        jobBias: { replant_tree: 18, study: 8, heal: 6, chop_wood: -22, hunt_game: -8 },
        professions: ['scholar', 'lumberjack', 'farmer', 'healer', 'scholar', 'fisher', 'builder', 'farmer'],
        earlyBuildings: { nursery: 3 },
        forestKeeper: true,
    }),
    [RaceId.DWARF]: Object.freeze({
        homeland: { centre: { mountain: 6, grass: 1, snow: 1 }, around: { mountain: 0.5 }, aroundCap: 10, coast: 0, farmland: 14, woodland: 12 },
        expandRank: { mountain: 0, grass: 1, snow: 1, forest: 1, sand: 2, ash: 2 },
        jobBias: { mine_ore: 18, quarry: 16, smith: 16, build: 4 },
        professions: ['miner', 'miner', 'builder', 'farmer', 'miner', 'lumberjack', 'farmer', 'scholar', 'healer'],
        earlyBuildings: { mine: 1, quarry: 1, smithy: 2 },
        miningCulture: true,
    }),
    [RaceId.ORC]: Object.freeze({
        homeland: { centre: { grass: 3, ash: 3, sand: 2 }, around: { grass: 0.08, ash: 0.3, sand: 0.04 }, aroundCap: 8, coast: 0, farmland: 12, woodland: 8 },
        expandRank: { grass: 0, ash: 0, sand: 1, forest: 1, snow: 2, mountain: 2 },
        jobBias: { hunt_game: 14, patrol: 10, tend_corral: 6 },
        professions: ['builder', 'farmer', 'herder', 'lumberjack', 'herder', 'miner', 'fisher', 'healer'],
        earlyBuildings: { barracks: 1 },
        raids: true,
    }),
});

/** Culture block of a race (null for creatures). */
export function raceCulture(raceId) {
    return RACE_CULTURE[raceId] || null;
}

/** Tiles (Chebyshev radius) a town-centre site is judged over. */
export const HOMELAND_RADIUS = 4;

/**
 * How well (x, y) suits `raceId` as a town centre (higher is better; 0 when the race has no
 * homeland preference). Centre tile, surrounding terrain mix, coast, and enough farmland nearby.
 */
export function homelandScore(raceId, world, x, y) {
    const h = RACE_CULTURE[raceId]?.homeland;
    const c = world.getTile(x, y);
    if (!h || !c) return 0;
    let s = h.centre[c.type] ?? 0;
    let around = 0;
    let farmland = 0;
    let woods = 0;
    let water = 0;
    for (let dy = -HOMELAND_RADIUS; dy <= HOMELAND_RADIUS; dy++) {
        for (let dx = -HOMELAND_RADIUS; dx <= HOMELAND_RADIUS; dx++) {
            const t = world.getTile(x + dx, y + dy);
            if (!t) continue;
            if (t.isWater()) {
                water++;
                continue;
            }
            around += h.around[t.type] ?? 0;
            if (t.type === TileType.GRASS || t.type === TileType.FOREST) farmland++;
            if (t.type === TileType.FOREST) woods++;
        }
    }
    s += Math.max(-h.aroundCap, Math.min(h.aroundCap, around));
    if (h.coast && water > 0 && water < 30) s += h.coast;
    if (farmland < h.farmland) s -= (h.farmland - farmland) * 0.6;
    if (h.woodland && woods < h.woodland) s -= (h.woodland - woods) * 0.4;
    return s;
}

/**
 * Founding doctrine of a new realm from the race's `aggression`: warlike races (>= 0.6) are blood
 * hegemons, gentle ones (<= 0.25) diplomats; in between a share of aggression / 2 turns hegemon and
 * the rest split expansionist / diplomatic (humans lean diplomatic, dwarves a little more expansive).
 * Trade-first cultures (humans) never found a hegemony: their share goes to expansionists.
 */
export function pickDoctrine(raceId) {
    const agg = RACES[raceId]?.aggression ?? 0.4;
    if (agg >= 0.6) return 'blood_hegemon';
    if (agg <= 0.25) return 'diplomatic';
    const r = simRandom();
    if (r < agg * 0.5) return RACE_CULTURE[raceId]?.tradeFirst ? 'expansionist' : 'blood_hegemon';
    return r < agg * 1.6 ? 'expansionist' : 'diplomatic';
}
