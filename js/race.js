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

export const RaceId = Object.freeze({
    HUMAN: 'human',
    ELF: 'elf',
    DWARF: 'dwarf',
    ORC: 'orc',
    SHEEP: 'sheep',
    WOLF: 'wolf',
    DEMON: 'demon',
    ZOMBIE: 'zombie',
});

export const TRAIT_DEFS = Object.freeze({
    strong: { id: 'strong', icon: '💪', dmgMult: 1.3 },
    giant: { id: 'giant', icon: '🛡', hpMult: 1.4 },
    fast: { id: 'fast', icon: '⚡', speedMult: 1.25 },
    wise: { id: 'wise', icon: '📖', workMult: 1.3 },
    regen: { id: 'regen', icon: '💚', regenRate: 2.2 },
    fireproof: { id: 'fireproof', icon: '🔥', fireImmune: true },
    veteran: { id: 'veteran', icon: '🎖', hpMult: 1.25, dmgMult: 1.25 },
});

export const RANDOM_TRAIT_POOL = Object.freeze(['strong', 'giant', 'fast', 'wise', 'regen', 'fireproof']);

export const WORLD_AGES = Object.freeze([
    { id: 'hope', icon: '☀', tint: null, fireMult: 0.9, growthMult: 1.15, aggMult: 0.85 },
    { id: 'sun', icon: '🌞', tint: 'rgba(255, 190, 90, 0.07)', fireMult: 1.45, growthMult: 0.95, aggMult: 1.05 },
    { id: 'wonder', icon: '✨', tint: 'rgba(130, 210, 255, 0.06)', fireMult: 0.8, growthMult: 1.35, aggMult: 0.75 },
    { id: 'chaos', icon: '🌑', tint: 'rgba(160, 28, 36, 0.12)', fireMult: 1.5, growthMult: 0.9, aggMult: 1.85 },
    { id: 'tears', icon: '🌧', tint: 'rgba(65, 115, 175, 0.11)', fireMult: 0.35, growthMult: 1.1, aggMult: 0.9 },
]);

export const RACES = Object.freeze({
    [RaceId.HUMAN]: {
        id: RaceId.HUMAN,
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
        favoredBiomes: [TileType.GRASS, TileType.SAND],
        bodyColor: '#f4d35e',
        accentColor: '#3a86ff',
        villageColor: '#3a86ff',
        namePrefixes: ['Oak', 'River', 'Bright', 'West', 'Gold', 'Sun'],
        nameSuffixes: ['haven', 'ford', 'wick', 'vale', 'burg', 'crest'],
    },
    [RaceId.ELF]: {
        id: RaceId.ELF,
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
        favoredBiomes: [TileType.FOREST, TileType.GRASS],
        bodyColor: '#b7e4c7',
        accentColor: '#2ec4b6',
        villageColor: '#2ec4b6',
        namePrefixes: ['Syl', 'Loth', 'Aer', 'Elv', 'Moon', 'Leaf'],
        nameSuffixes: ['glade', 'wood', 'spire', 'bloom', 'mere', 'song'],
    },
    [RaceId.DWARF]: {
        id: RaceId.DWARF,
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
        favoredBiomes: [TileType.MOUNTAIN, TileType.GRASS],
        bodyColor: '#e07a5f',
        accentColor: '#f2cc8f',
        villageColor: '#f4a261',
        namePrefixes: ['Iron', 'Stone', 'Deep', 'Khaz', 'Forge', 'Hammer'],
        nameSuffixes: ['hold', 'delve', 'crag', 'hall', 'peak', 'gate'],
    },
    [RaceId.ORC]: {
        id: RaceId.ORC,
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
        favoredBiomes: [TileType.GRASS, TileType.ASH, TileType.SAND],
        bodyColor: '#7cb518',
        accentColor: '#d62828',
        villageColor: '#e63946',
        namePrefixes: ['Grim', 'Rok', 'Skull', 'Ash', 'Blood', 'Krog'],
        nameSuffixes: ['gar', 'mok', 'fang', 'maw', 'pit', 'crag'],
    },
    [RaceId.SHEEP]: {
        id: RaceId.SHEEP,
        label: 'Sheep',
        isCivilized: false,
        isHostile: false,
        maxHp: 35,
        damage: 0,
        speed: 1.35,
        maxAge: 28,
        gatherSpeed: 0,
        aggression: 0,
        fireImmune: false,
        favoredBiomes: [TileType.GRASS],
        bodyColor: '#f8f9fa',
        accentColor: '#495057',
    },
    [RaceId.WOLF]: {
        id: RaceId.WOLF,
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
        fireImmune: false,
        favoredBiomes: [TileType.FOREST, TileType.SNOW, TileType.GRASS],
        bodyColor: '#adb5bd',
        accentColor: '#343a40',
    },
    [RaceId.DEMON]: {
        id: RaceId.DEMON,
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
        fireImmune: true,
        favoredBiomes: [TileType.LAVA, TileType.ASH, TileType.MOUNTAIN],
        bodyColor: '#e63946',
        accentColor: '#ffd166',
    },
    [RaceId.ZOMBIE]: {
        id: RaceId.ZOMBIE,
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
        fireImmune: false,
        favoredBiomes: [TileType.ASH, TileType.GRASS],
        bodyColor: '#6a994e',
        accentColor: '#386641',
    },
});
