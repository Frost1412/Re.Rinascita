import { nextSimId } from './simContext.js';
/**
 * Village buildings: Town Hall, House, Farm, Watchtower, Mine.
 * Includes build costs, capacities, HP, and production metadata.
 */

export const BuildingType = Object.freeze({
    TOWN_HALL: 'town_hall',
    HOUSE: 'house',
    FARM: 'farm',
    WATCHTOWER: 'watchtower',
    MINE: 'mine',
    TEMPLE: 'temple',
    BARRACKS: 'barracks',
    MARKET: 'market',
    WORKSHOP: 'workshop',
    HARBOR: 'harbor',
    WALL: 'wall',
    ACADEMY: 'academy',
    WONDER: 'wonder',
    CAMPFIRE: 'campfire',
    LIBRARY: 'library',
    MONUMENT: 'monument',
    PORTAL: 'portal',
    CORRAL: 'corral',
    WINDMILL: 'windmill',
    NURSERY: 'nursery',
    TURRET: 'turret',
    // Era-exclusive & progression buildings (36 total!)
    WOOD_HUT: 'wood_hut',
    HUNTER_POST: 'hunter_post',
    TOTEM: 'totem',
    SCOUT_POST: 'scout_post',
    GRANARY: 'granary',
    QUARRY: 'quarry',
    SMITHY: 'smithy',
    GUILD_HALL: 'guild_hall',
    OBSERVATORY: 'observatory',
    FOUNDRY: 'foundry',
    POWER_PLANT: 'power_plant',
    HOSPITAL: 'hospital',
    SOLAR_SPIRE: 'solar_spire',
    QUANTUM_CORE: 'quantum_core',
    SHIELD_DOME: 'shield_dome',
    FISHING_HUT: 'fishing_hut',
    BRIDGE: 'bridge',
    // v17.0 Expansion: 52 additional unique functional buildings (90 total, >=15/tier!)
    WELL: 'well',
    HERB_GARDEN: 'herb_garden',
    STORAGE_PIT: 'storage_pit',
    BAKERY: 'bakery',
    TANNERY: 'tannery',
    KILN: 'kiln',
    BEACON: 'beacon',
    AMPHITHEATER: 'amphitheater',
    DOCKYARD: 'dockyard',
    STONE_CISTERN: 'stone_cistern',
    KEEP: 'keep',
    SHIPYARD: 'shipyard',
    STABLES: 'stables',
    TAVERN: 'tavern',
    APOTHECARY: 'apothecary',
    ARCHERY_RANGE: 'archery_range',
    LIGHTHOUSE: 'lighthouse',
    AQUEDUCT: 'aqueduct',
    BELFRY: 'belfry',
    MINT: 'mint',
    CATHEDRAL: 'cathedral',
    UNIVERSITY: 'university',
    PRINTING_PRESS: 'printing_press',
    BANK: 'bank',
    ARTISAN_PLAZA: 'artisan_plaza',
    CANNON_FOUNDRY: 'cannon_foundry',
    BOTANICAL_GARDEN: 'botanical_garden',
    EMBASSY: 'embassy',
    GRAND_PIER: 'grand_pier',
    CLOCK_TOWER: 'clock_tower',
    TREASURY: 'treasury',
    RAIL_DEPOT: 'rail_depot',
    STEAM_MILL: 'steam_mill',
    ARCANE_SPIRE: 'arcane_spire',
    IRONWORKS: 'ironworks',
    RESEARCH_LAB: 'research_lab',
    AIRSHIP_DOCK: 'airship_dock',
    GRAND_THEATER: 'grand_theater',
    SEA_FORTRESS: 'sea_fortress',
    GREENHOUSE: 'greenhouse',
    VAULT: 'vault',
    ASTRAL_OBSERVATORY: 'astral_observatory',
    AETHER_FORGE: 'aether_forge',
    LEVIATHAN_GATE: 'leviathan_gate',
    SKY_CITADEL: 'sky_citadel',
    WORLD_LIBRARY: 'world_library',
    HEALING_SANCTUARY: 'healing_sanctuary',
    CHRONO_SPIRE: 'chrono_spire',
    PRISM_WALL: 'prism_wall',
    GRAND_COLOSSEUM: 'grand_colosseum',
    MYTHIC_SHIPYARD: 'mythic_shipyard',
    GOLDEN_MONUMENT: 'golden_monument',
});

/** Era metadata table (minTier, maxTier, upgradesTo, obsoletePolicy: 'upgrade'|'heritage'|'retire') */
export const BUILDING_ERA_RULES = Object.freeze({
    [BuildingType.TOWN_HALL]:    { minTier: 1, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'core' },
    [BuildingType.HOUSE]:        { minTier: 1, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'housing' },
    [BuildingType.FARM]:         { minTier: 1, maxTier: 5,    upgradesTo: BuildingType.NURSERY, obsoletePolicy: 'upgrade', roleTag: 'food' },
    [BuildingType.CAMPFIRE]:     { minTier: 1, maxTier: 2,    upgradesTo: BuildingType.LIBRARY, obsoletePolicy: 'upgrade', roleTag: 'knowledge' },
    [BuildingType.WOOD_HUT]:     { minTier: 1, maxTier: 2,    upgradesTo: BuildingType.WORKSHOP, obsoletePolicy: 'upgrade', roleTag: 'resource' },
    [BuildingType.HUNTER_POST]:  { minTier: 1, maxTier: 2,    upgradesTo: BuildingType.CORRAL, obsoletePolicy: 'upgrade', roleTag: 'food' },
    [BuildingType.TOTEM]:        { minTier: 1, maxTier: 2,    upgradesTo: BuildingType.TEMPLE, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.SCOUT_POST]:   { minTier: 1, maxTier: 4,    upgradesTo: BuildingType.OBSERVATORY, obsoletePolicy: 'upgrade', roleTag: 'scout' },
    [BuildingType.CORRAL]:       { minTier: 1, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.WATCHTOWER]:   { minTier: 1, maxTier: 3,    upgradesTo: BuildingType.TURRET, obsoletePolicy: 'upgrade', roleTag: 'military' },
    [BuildingType.GRANARY]:      { minTier: 2, maxTier: 4,    upgradesTo: BuildingType.MARKET, obsoletePolicy: 'upgrade', roleTag: 'food' },
    [BuildingType.QUARRY]:       { minTier: 2, maxTier: 3,    upgradesTo: BuildingType.MINE, obsoletePolicy: 'upgrade', roleTag: 'resource' },
    [BuildingType.MINE]:         { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'resource' },
    [BuildingType.LIBRARY]:      { minTier: 2, maxTier: 3,    upgradesTo: BuildingType.ACADEMY, obsoletePolicy: 'upgrade', roleTag: 'knowledge' },
    [BuildingType.TEMPLE]:       { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.WALL]:         { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.BARRACKS]:     { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.HARBOR]:       { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.WINDMILL]:     { minTier: 3, maxTier: 5,    upgradesTo: BuildingType.POWER_PLANT, obsoletePolicy: 'upgrade', roleTag: 'food' },
    [BuildingType.SMITHY]:       { minTier: 3, maxTier: 4,    upgradesTo: BuildingType.FOUNDRY, obsoletePolicy: 'upgrade', roleTag: 'military' },
    [BuildingType.GUILD_HALL]:   { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.MARKET]:       { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.ACADEMY]:      { minTier: 3, maxTier: 5,    upgradesTo: BuildingType.QUANTUM_CORE, obsoletePolicy: 'upgrade', roleTag: 'knowledge' },
    [BuildingType.OBSERVATORY]:  { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.WORKSHOP]:     { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'resource' },
    [BuildingType.MONUMENT]:     { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.TURRET]:       { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.FOUNDRY]:      { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'resource' },
    [BuildingType.POWER_PLANT]:  { minTier: 5, maxTier: 6,    upgradesTo: BuildingType.SOLAR_SPIRE, obsoletePolicy: 'upgrade', roleTag: 'economy' },
    [BuildingType.HOSPITAL]:     { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.PORTAL]:       { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.NURSERY]:      { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.SOLAR_SPIRE]:  { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.QUANTUM_CORE]: { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.SHIELD_DOME]:  { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.WONDER]:       { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'wonder' },
    [BuildingType.FISHING_HUT]:  { minTier: 1, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.BRIDGE]:       { minTier: 1, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    // T1 expansions (+3)
    [BuildingType.WELL]:               { minTier: 1, maxTier: 4,    upgradesTo: BuildingType.AQUEDUCT, obsoletePolicy: 'upgrade', roleTag: 'food' },
    [BuildingType.HERB_GARDEN]:        { minTier: 1, maxTier: 4,    upgradesTo: BuildingType.APOTHECARY, obsoletePolicy: 'upgrade', roleTag: 'culture' },
    [BuildingType.STORAGE_PIT]:        { minTier: 1, maxTier: 3,    upgradesTo: BuildingType.GRANARY, obsoletePolicy: 'upgrade', roleTag: 'resource' },
    // T2 expansions (+7)
    [BuildingType.BAKERY]:             { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.TANNERY]:            { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.KILN]:               { minTier: 2, maxTier: 4,    upgradesTo: BuildingType.FOUNDRY, obsoletePolicy: 'upgrade', roleTag: 'resource' },
    [BuildingType.BEACON]:             { minTier: 2, maxTier: 3,    upgradesTo: BuildingType.LIGHTHOUSE, obsoletePolicy: 'upgrade', roleTag: 'economy' },
    [BuildingType.AMPHITHEATER]:       { minTier: 2, maxTier: 5,    upgradesTo: BuildingType.GRAND_THEATER, obsoletePolicy: 'upgrade', roleTag: 'culture' },
    [BuildingType.DOCKYARD]:           { minTier: 2, maxTier: 3,    upgradesTo: BuildingType.SHIPYARD, obsoletePolicy: 'upgrade', roleTag: 'economy' },
    [BuildingType.STONE_CISTERN]:      { minTier: 2, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    // T3 expansions (+10)
    [BuildingType.KEEP]:               { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.SHIPYARD]:           { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.STABLES]:            { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.TAVERN]:             { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.APOTHECARY]:         { minTier: 3, maxTier: 5,    upgradesTo: BuildingType.HOSPITAL, obsoletePolicy: 'upgrade', roleTag: 'culture' },
    [BuildingType.ARCHERY_RANGE]:      { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.LIGHTHOUSE]:         { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.AQUEDUCT]:           { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.BELFRY]:             { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.MINT]:               { minTier: 3, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    // T4 expansions (+11)
    [BuildingType.CATHEDRAL]:          { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.UNIVERSITY]:         { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.PRINTING_PRESS]:     { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.BANK]:               { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.ARTISAN_PLAZA]:      { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.CANNON_FOUNDRY]:     { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.BOTANICAL_GARDEN]:   { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.EMBASSY]:            { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.GRAND_PIER]:         { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.CLOCK_TOWER]:        { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.TREASURY]:           { minTier: 4, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    // T5 expansions (+10)
    [BuildingType.RAIL_DEPOT]:         { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.STEAM_MILL]:         { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'resource' },
    [BuildingType.ARCANE_SPIRE]:       { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.IRONWORKS]:          { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'resource' },
    [BuildingType.RESEARCH_LAB]:       { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.AIRSHIP_DOCK]:       { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.GRAND_THEATER]:      { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.SEA_FORTRESS]:       { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.GREENHOUSE]:         { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'food' },
    [BuildingType.VAULT]:              { minTier: 5, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    // T6 expansions (+11)
    [BuildingType.ASTRAL_OBSERVATORY]: { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.AETHER_FORGE]:       { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.LEVIATHAN_GATE]:     { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.SKY_CITADEL]:        { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.WORLD_LIBRARY]:      { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.HEALING_SANCTUARY]:  { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.CHRONO_SPIRE]:       { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'knowledge' },
    [BuildingType.PRISM_WALL]:         { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'military' },
    [BuildingType.GRAND_COLOSSEUM]:    { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'culture' },
    [BuildingType.MYTHIC_SHIPYARD]:    { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'economy' },
    [BuildingType.GOLDEN_MONUMENT]:    { minTier: 6, maxTier: null, upgradesTo: null, obsoletePolicy: 'heritage', roleTag: 'wonder' },
});

export function isBuildingAllowedInTier(type, tier) {
    const rule = BUILDING_ERA_RULES[type];
    if (!rule) return true;
    if (tier < rule.minTier) return false;
    if (rule.maxTier !== null && tier > rule.maxTier) return false;
    return true;
}

export const BUILDING_DEFS = Object.freeze({
    [BuildingType.TOWN_HALL]: {
        type: BuildingType.TOWN_HALL,
        label: 'Town Hall',
        maxHp: 320,
        popBonus: 4,
        cost: { wood: 0, stone: 0 },
        buildWork: 40,
        primaryColor: '#d4a373',
        roofColor: '#9b2226',
    },
    [BuildingType.HOUSE]: {
        type: BuildingType.HOUSE,
        label: 'House',
        maxHp: 120,
        popBonus: 3,
        cost: { wood: 8, stone: 2 },
        buildWork: 28,
        primaryColor: '#e6ccb2',
        roofColor: '#bc6c25',
    },
    [BuildingType.FARM]: {
        type: BuildingType.FARM,
        label: 'Farm',
        maxHp: 80,
        popBonus: 0,
        cost: { wood: 6, stone: 0 },
        buildWork: 24,
        primaryColor: '#e9c46a',
        roofColor: '#7f5539',
    },
    [BuildingType.WATCHTOWER]: {
        type: BuildingType.WATCHTOWER,
        label: 'Watchtower',
        maxHp: 180,
        popBonus: 0,
        cost: { wood: 10, stone: 10 },
        buildWork: 38,
        attackRange: 5.8,
        attackDamage: 10,
        primaryColor: '#adb5bd',
        roofColor: '#495057',
    },
    [BuildingType.MINE]: {
        type: BuildingType.MINE,
        label: 'Mine',
        maxHp: 170,
        popBonus: 0,
        cost: { wood: 10, stone: 4 },
        buildWork: 35,
        primaryColor: '#6c757d',
        roofColor: '#343a40',
    },
    [BuildingType.TEMPLE]: {
        type: BuildingType.TEMPLE,
        label: 'Temple',
        maxHp: 210,
        popBonus: 1,
        cost: { wood: 10, stone: 12 },
        buildWork: 42,
        primaryColor: '#f8f9fa',
        roofColor: '#ffd166',
    },
    [BuildingType.BARRACKS]: {
        type: BuildingType.BARRACKS,
        label: 'Barracks',
        maxHp: 240,
        popBonus: 2,
        cost: { wood: 14, stone: 8 },
        buildWork: 40,
        primaryColor: '#8d99ae',
        roofColor: '#9b2226',
    },
    [BuildingType.MARKET]: {
        type: BuildingType.MARKET,
        label: 'Market',
        maxHp: 130,
        popBonus: 1,
        cost: { wood: 12, stone: 4 },
        buildWork: 30,
        primaryColor: '#e9c46a',
        roofColor: '#e63946',
    },
    [BuildingType.WORKSHOP]: {
        type: BuildingType.WORKSHOP,
        label: 'Workshop',
        maxHp: 185,
        popBonus: 1,
        cost: { wood: 14, stone: 10 },
        buildWork: 38,
        primaryColor: '#8d99ae',
        roofColor: '#cd7f32',
    },
    [BuildingType.HARBOR]: {
        type: BuildingType.HARBOR,
        label: 'Harbor',
        maxHp: 165,
        popBonus: 1,
        cost: { wood: 16, stone: 4 },
        buildWork: 36,
        primaryColor: '#8d5524',
        roofColor: '#3a86ff',
    },
    [BuildingType.WALL]: {
        type: BuildingType.WALL,
        label: 'Wall',
        maxHp: 290,
        popBonus: 0,
        cost: { wood: 4, stone: 10 },
        buildWork: 26,
        primaryColor: '#6c757d',
        roofColor: '#343a40',
    },
    [BuildingType.ACADEMY]: {
        type: BuildingType.ACADEMY,
        label: 'Academy',
        maxHp: 200,
        popBonus: 1,
        cost: { wood: 14, stone: 16 },
        buildWork: 46,
        primaryColor: '#f8f9fa',
        roofColor: '#48bfe3',
    },
    [BuildingType.WONDER]: {
        type: BuildingType.WONDER,
        label: 'Wonder',
        maxHp: 520,
        popBonus: 4,
        cost: { wood: 28, stone: 32 },
        buildWork: 75,
        primaryColor: '#ffd166',
        roofColor: '#72efdd',
    },
    [BuildingType.CAMPFIRE]: {
        type: BuildingType.CAMPFIRE,
        label: 'Learning Campfire',
        maxHp: 95,
        popBonus: 0,
        cost: { wood: 6, stone: 2 },
        buildWork: 18,
        primaryColor: '#ff9f1c',
        roofColor: '#e63946',
    },
    [BuildingType.LIBRARY]: {
        type: BuildingType.LIBRARY,
        label: 'Library',
        maxHp: 165,
        popBonus: 1,
        cost: { wood: 12, stone: 8 },
        buildWork: 34,
        primaryColor: '#e6ccb2',
        roofColor: '#3a86ff',
    },
    [BuildingType.MONUMENT]: {
        type: BuildingType.MONUMENT,
        label: 'Monument',
        maxHp: 260,
        popBonus: 1,
        cost: { wood: 6, stone: 14 },
        buildWork: 38,
        primaryColor: '#ced4da',
        roofColor: '#ffd166',
    },
    [BuildingType.PORTAL]: {
        type: BuildingType.PORTAL,
        label: 'Arcane Portal',
        maxHp: 380,
        popBonus: 2,
        cost: { wood: 18, stone: 22 },
        buildWork: 58,
        primaryColor: '#48bfe3',
        roofColor: '#72efdd',
    },
    [BuildingType.CORRAL]: {
        type: BuildingType.CORRAL,
        label: 'Animal Corral',
        maxHp: 145,
        popBonus: 1,
        cost: { wood: 12, stone: 2 },
        buildWork: 26,
        primaryColor: '#8d5524',
        roofColor: '#5c3d28',
    },
    [BuildingType.WINDMILL]: {
        type: BuildingType.WINDMILL,
        label: 'Windmill',
        maxHp: 175,
        popBonus: 1,
        cost: { wood: 14, stone: 6 },
        buildWork: 34,
        primaryColor: '#e6ccb2',
        roofColor: '#b5372e',
    },
    [BuildingType.NURSERY]: {
        type: BuildingType.NURSERY,
        label: 'Grove Nursery',
        maxHp: 165,
        popBonus: 1,
        cost: { wood: 8, stone: 8 },
        buildWork: 30,
        primaryColor: '#f4f1de',
        roofColor: '#2d9b72',
    },
    [BuildingType.TURRET]: {
        type: BuildingType.TURRET,
        label: 'Defense Turret',
        maxHp: 250,
        popBonus: 0,
        cost: { wood: 10, stone: 16 },
        buildWork: 40,
        attackRange: 6.8,
        attackDamage: 16,
        primaryColor: '#6c757d',
        roofColor: '#ffd166',
    },
    [BuildingType.WOOD_HUT]: {
        type: BuildingType.WOOD_HUT, label: 'Woodcutter Hut', maxHp: 95, popBonus: 1,
        cost: { wood: 6, stone: 0 }, buildWork: 22, primaryColor: '#8d6e63', roofColor: '#5c4033',
    },
    [BuildingType.HUNTER_POST]: {
        type: BuildingType.HUNTER_POST, label: 'Hunter Post', maxHp: 90, popBonus: 1,
        cost: { wood: 6, stone: 1 }, buildWork: 24, primaryColor: '#a47148', roofColor: '#6f4518',
    },
    [BuildingType.TOTEM]: {
        type: BuildingType.TOTEM, label: 'Tribal Totem', maxHp: 110, popBonus: 0,
        cost: { wood: 5, stone: 2 }, buildWork: 20, primaryColor: '#7f4f24', roofColor: '#ffd166',
    },
    [BuildingType.SCOUT_POST]: {
        type: BuildingType.SCOUT_POST, label: 'Scout Post', maxHp: 120, popBonus: 1,
        cost: { wood: 7, stone: 2 }, buildWork: 24, primaryColor: '#588157', roofColor: '#dad7cd',
    },
    [BuildingType.GRANARY]: {
        type: BuildingType.GRANARY, label: 'Granary', maxHp: 145, popBonus: 1,
        cost: { wood: 8, stone: 5 }, buildWork: 28, primaryColor: '#ddb892', roofColor: '#b08968',
    },
    [BuildingType.QUARRY]: {
        type: BuildingType.QUARRY, label: 'Quarry', maxHp: 160, popBonus: 0,
        cost: { wood: 8, stone: 3 }, buildWork: 30, primaryColor: '#6c757d', roofColor: '#adb5bd',
    },
    [BuildingType.SMITHY]: {
        type: BuildingType.SMITHY, label: 'Smithy', maxHp: 185, popBonus: 0,
        cost: { wood: 8, stone: 10 }, buildWork: 34, primaryColor: '#495057', roofColor: '#e85d04',
    },
    [BuildingType.GUILD_HALL]: {
        type: BuildingType.GUILD_HALL, label: 'Guild Hall', maxHp: 210, popBonus: 2,
        cost: { wood: 12, stone: 12 }, buildWork: 40, primaryColor: '#f4f1de', roofColor: '#c9a227',
    },
    [BuildingType.OBSERVATORY]: {
        type: BuildingType.OBSERVATORY, label: 'Observatory', maxHp: 220, popBonus: 1,
        cost: { wood: 10, stone: 14 }, buildWork: 44, primaryColor: '#e9ecef', roofColor: '#3a86ff',
    },
    [BuildingType.FOUNDRY]: {
        type: BuildingType.FOUNDRY, label: 'Steam Foundry', maxHp: 260, popBonus: 1,
        cost: { wood: 12, stone: 18 }, buildWork: 46, primaryColor: '#343a40', roofColor: '#f77f00',
    },
    [BuildingType.POWER_PLANT]: {
        type: BuildingType.POWER_PLANT, label: 'Power Plant', maxHp: 270, popBonus: 0,
        cost: { wood: 10, stone: 20 }, buildWork: 48, primaryColor: '#4a5759', roofColor: '#72efdd',
    },
    [BuildingType.HOSPITAL]: {
        type: BuildingType.HOSPITAL, label: 'Hospital', maxHp: 230, popBonus: 2,
        cost: { wood: 12, stone: 14 }, buildWork: 42, primaryColor: '#f8f9fa', roofColor: '#e63946',
    },
    [BuildingType.SOLAR_SPIRE]: {
        type: BuildingType.SOLAR_SPIRE, label: 'Solar Spire', maxHp: 300, popBonus: 1,
        cost: { wood: 8, stone: 22 }, buildWork: 52, primaryColor: '#f8f9fa', roofColor: '#ffd166',
    },
    [BuildingType.QUANTUM_CORE]: {
        type: BuildingType.QUANTUM_CORE, label: 'Quantum Core', maxHp: 340, popBonus: 2,
        cost: { wood: 10, stone: 24 }, buildWork: 56, primaryColor: '#1d3557', roofColor: '#48bfe3',
    },
    [BuildingType.SHIELD_DOME]: {
        type: BuildingType.SHIELD_DOME, label: 'Shield Dome', maxHp: 380, popBonus: 0,
        cost: { wood: 12, stone: 26 }, buildWork: 58, primaryColor: '#264653', roofColor: '#72efdd',
    },
    [BuildingType.FISHING_HUT]: {
        type: BuildingType.FISHING_HUT, label: 'Fishing Hut', maxHp: 115, popBonus: 1,
        cost: { wood: 8, stone: 2 }, buildWork: 24, primaryColor: '#b07d4f', roofColor: '#2a6f97',
    },
    [BuildingType.BRIDGE]: {
        type: BuildingType.BRIDGE, label: 'Bridge', maxHp: 150, popBonus: 0,
        cost: { wood: 5, stone: 3 }, buildWork: 18, primaryColor: '#a47148', roofColor: '#6c757d',
    },
    // v17.0 Expansion definitions (90 unique buildings total!)
    [BuildingType.WELL]:               { type: BuildingType.WELL, label: 'Well', maxHp: 95, popBonus: 0, cost: { wood: 4, stone: 4 }, buildWork: 18, primaryColor: '#adb5bd', roofColor: '#48bfe3' },
    [BuildingType.HERB_GARDEN]:        { type: BuildingType.HERB_GARDEN, label: 'Herb Garden', maxHp: 85, popBonus: 0, cost: { wood: 5, stone: 1 }, buildWork: 18, primaryColor: '#52b788', roofColor: '#95d5b2' },
    [BuildingType.STORAGE_PIT]:        { type: BuildingType.STORAGE_PIT, label: 'Storage Pit', maxHp: 110, popBonus: 0, cost: { wood: 6, stone: 2 }, buildWork: 20, primaryColor: '#8d5524', roofColor: '#6c584c' },
    [BuildingType.BAKERY]:             { type: BuildingType.BAKERY, label: 'Bakery', maxHp: 130, popBonus: 1, cost: { wood: 8, stone: 5 }, buildWork: 26, primaryColor: '#e6ccb2', roofColor: '#c8553d' },
    [BuildingType.TANNERY]:            { type: BuildingType.TANNERY, label: 'Tannery', maxHp: 120, popBonus: 0, cost: { wood: 8, stone: 4 }, buildWork: 24, primaryColor: '#7f5539', roofColor: '#9c6644' },
    [BuildingType.KILN]:               { type: BuildingType.KILN, label: 'Kiln', maxHp: 140, popBonus: 0, cost: { wood: 7, stone: 7 }, buildWork: 26, primaryColor: '#a44a3f', roofColor: '#5c2c26' },
    [BuildingType.BEACON]:             { type: BuildingType.BEACON, label: 'Beacon', maxHp: 110, popBonus: 0, cost: { wood: 6, stone: 6 }, buildWork: 22, primaryColor: '#ced4da', roofColor: '#ff9f1c' },
    [BuildingType.AMPHITHEATER]:       { type: BuildingType.AMPHITHEATER, label: 'Amphitheater', maxHp: 180, popBonus: 1, cost: { wood: 10, stone: 12 }, buildWork: 34, primaryColor: '#e9ecef', roofColor: '#c9ada7' },
    [BuildingType.DOCKYARD]:           { type: BuildingType.DOCKYARD, label: 'Dockyard', maxHp: 145, popBonus: 0, cost: { wood: 12, stone: 4 }, buildWork: 28, primaryColor: '#a47148', roofColor: '#2a6f97' },
    [BuildingType.STONE_CISTERN]:      { type: BuildingType.STONE_CISTERN, label: 'Stone Cistern', maxHp: 160, popBonus: 0, cost: { wood: 4, stone: 10 }, buildWork: 26, primaryColor: '#8d99ae', roofColor: '#48bfe3' },
    [BuildingType.KEEP]:               { type: BuildingType.KEEP, label: 'Keep', maxHp: 280, popBonus: 2, cost: { wood: 10, stone: 18 }, buildWork: 46, primaryColor: '#6c757d', roofColor: '#9b2226' },
    [BuildingType.SHIPYARD]:           { type: BuildingType.SHIPYARD, label: 'Shipyard', maxHp: 200, popBonus: 1, cost: { wood: 18, stone: 10 }, buildWork: 38, primaryColor: '#8d5524', roofColor: '#1d3557' },
    [BuildingType.STABLES]:            { type: BuildingType.STABLES, label: 'Stables', maxHp: 140, popBonus: 1, cost: { wood: 12, stone: 4 }, buildWork: 28, primaryColor: '#b07d4f', roofColor: '#bc6c25' },
    [BuildingType.TAVERN]:             { type: BuildingType.TAVERN, label: 'Tavern', maxHp: 150, popBonus: 2, cost: { wood: 12, stone: 6 }, buildWork: 30, primaryColor: '#dda15e', roofColor: '#8c2f39' },
    [BuildingType.APOTHECARY]:         { type: BuildingType.APOTHECARY, label: 'Apothecary', maxHp: 135, popBonus: 0, cost: { wood: 10, stone: 6 }, buildWork: 28, primaryColor: '#edf2f4', roofColor: '#52b788' },
    [BuildingType.ARCHERY_RANGE]:      { type: BuildingType.ARCHERY_RANGE, label: 'Archery Range', maxHp: 150, popBonus: 0, cost: { wood: 14, stone: 6 }, buildWork: 30, primaryColor: '#9c6644', roofColor: '#3a5a40' },
    [BuildingType.LIGHTHOUSE]:         { type: BuildingType.LIGHTHOUSE, label: 'Lighthouse', maxHp: 190, popBonus: 0, cost: { wood: 8, stone: 14 }, buildWork: 34, primaryColor: '#f8f9fa', roofColor: '#e63946' },
    [BuildingType.AQUEDUCT]:           { type: BuildingType.AQUEDUCT, label: 'Aqueduct', maxHp: 210, popBonus: 1, cost: { wood: 6, stone: 16 }, buildWork: 36, primaryColor: '#ced4da', roofColor: '#48cae4' },
    [BuildingType.BELFRY]:             { type: BuildingType.BELFRY, label: 'Belfry', maxHp: 170, popBonus: 0, cost: { wood: 8, stone: 12 }, buildWork: 32, primaryColor: '#adb5bd', roofColor: '#ffd166' },
    [BuildingType.MINT]:               { type: BuildingType.MINT, label: 'Mint', maxHp: 185, popBonus: 0, cost: { wood: 8, stone: 14 }, buildWork: 34, primaryColor: '#e9c46a', roofColor: '#b08968' },
    [BuildingType.CATHEDRAL]:          { type: BuildingType.CATHEDRAL, label: 'Cathedral', maxHp: 300, popBonus: 2, cost: { wood: 12, stone: 22 }, buildWork: 52, primaryColor: '#f4f1de', roofColor: '#9b2226' },
    [BuildingType.UNIVERSITY]:         { type: BuildingType.UNIVERSITY, label: 'University', maxHp: 240, popBonus: 1, cost: { wood: 14, stone: 18 }, buildWork: 44, primaryColor: '#ede0d4', roofColor: '#264653' },
    [BuildingType.PRINTING_PRESS]:     { type: BuildingType.PRINTING_PRESS, label: 'Printing Press', maxHp: 175, popBonus: 0, cost: { wood: 14, stone: 12 }, buildWork: 36, primaryColor: '#dda15e', roofColor: '#4a4e69' },
    [BuildingType.BANK]:               { type: BuildingType.BANK, label: 'Bank', maxHp: 220, popBonus: 0, cost: { wood: 10, stone: 18 }, buildWork: 40, primaryColor: '#e9ecef', roofColor: '#ffd166' },
    [BuildingType.ARTISAN_PLAZA]:      { type: BuildingType.ARTISAN_PLAZA, label: 'Artisan Plaza', maxHp: 200, popBonus: 1, cost: { wood: 12, stone: 16 }, buildWork: 38, primaryColor: '#f2cc8f', roofColor: '#e07a5f' },
    [BuildingType.CANNON_FOUNDRY]:     { type: BuildingType.CANNON_FOUNDRY, label: 'Cannon Foundry', maxHp: 230, popBonus: 0, cost: { wood: 12, stone: 20 }, buildWork: 42, primaryColor: '#495057', roofColor: '#d62828' },
    [BuildingType.BOTANICAL_GARDEN]:   { type: BuildingType.BOTANICAL_GARDEN, label: 'Botanical Garden', maxHp: 160, popBonus: 1, cost: { wood: 14, stone: 8 }, buildWork: 32, primaryColor: '#74c69d', roofColor: '#2d6a4f' },
    [BuildingType.EMBASSY]:            { type: BuildingType.EMBASSY, label: 'Embassy', maxHp: 200, popBonus: 1, cost: { wood: 12, stone: 14 }, buildWork: 36, primaryColor: '#f8f9fa', roofColor: '#457b9d' },
    [BuildingType.GRAND_PIER]:         { type: BuildingType.GRAND_PIER, label: 'Grand Pier', maxHp: 210, popBonus: 0, cost: { wood: 18, stone: 12 }, buildWork: 38, primaryColor: '#a47148', roofColor: '#1d3557' },
    [BuildingType.CLOCK_TOWER]:        { type: BuildingType.CLOCK_TOWER, label: 'Clock Tower', maxHp: 220, popBonus: 0, cost: { wood: 10, stone: 18 }, buildWork: 42, primaryColor: '#ced4da', roofColor: '#e9c46a' },
    [BuildingType.TREASURY]:           { type: BuildingType.TREASURY, label: 'Treasury', maxHp: 260, popBonus: 0, cost: { wood: 8, stone: 22 }, buildWork: 44, primaryColor: '#adb5bd', roofColor: '#f4a261' },
    [BuildingType.RAIL_DEPOT]:         { type: BuildingType.RAIL_DEPOT, label: 'Rail Depot', maxHp: 220, popBonus: 0, cost: { wood: 14, stone: 18 }, buildWork: 42, primaryColor: '#6c757d', roofColor: '#343a40' },
    [BuildingType.STEAM_MILL]:         { type: BuildingType.STEAM_MILL, label: 'Steam Mill', maxHp: 230, popBonus: 0, cost: { wood: 12, stone: 20 }, buildWork: 44, primaryColor: '#8d99ae', roofColor: '#e76f51' },
    [BuildingType.ARCANE_SPIRE]:       { type: BuildingType.ARCANE_SPIRE, label: 'Arcane Spire', maxHp: 250, popBonus: 0, cost: { wood: 10, stone: 20 }, buildWork: 46, primaryColor: '#3c096c', roofColor: '#c77dff' },
    [BuildingType.IRONWORKS]:          { type: BuildingType.IRONWORKS, label: 'Ironworks', maxHp: 260, popBonus: 0, cost: { wood: 10, stone: 22 }, buildWork: 46, primaryColor: '#495057', roofColor: '#ff6d00' },
    [BuildingType.RESEARCH_LAB]:       { type: BuildingType.RESEARCH_LAB, label: 'Research Lab', maxHp: 230, popBonus: 1, cost: { wood: 12, stone: 20 }, buildWork: 46, primaryColor: '#e9ecef', roofColor: '#48cae4' },
    [BuildingType.AIRSHIP_DOCK]:       { type: BuildingType.AIRSHIP_DOCK, label: 'Airship Dock', maxHp: 240, popBonus: 1, cost: { wood: 18, stone: 16 }, buildWork: 46, primaryColor: '#b08968', roofColor: '#457b9d' },
    [BuildingType.GRAND_THEATER]:      { type: BuildingType.GRAND_THEATER, label: 'Grand Theater', maxHp: 260, popBonus: 2, cost: { wood: 16, stone: 20 }, buildWork: 48, primaryColor: '#f4f1de', roofColor: '#c1121f' },
    [BuildingType.SEA_FORTRESS]:       { type: BuildingType.SEA_FORTRESS, label: 'Sea Fortress', maxHp: 320, popBonus: 0, cost: { wood: 12, stone: 26 }, buildWork: 52, primaryColor: '#495057', roofColor: '#1d3557' },
    [BuildingType.GREENHOUSE]:         { type: BuildingType.GREENHOUSE, label: 'Greenhouse', maxHp: 180, popBonus: 1, cost: { wood: 12, stone: 12 }, buildWork: 36, primaryColor: '#caf0f8', roofColor: '#52b788' },
    [BuildingType.VAULT]:              { type: BuildingType.VAULT, label: 'Vault', maxHp: 340, popBonus: 0, cost: { wood: 8, stone: 26 }, buildWork: 52, primaryColor: '#343a40', roofColor: '#ffd166' },
    [BuildingType.ASTRAL_OBSERVATORY]: { type: BuildingType.ASTRAL_OBSERVATORY, label: 'Astral Observatory', maxHp: 320, popBonus: 1, cost: { wood: 10, stone: 28 }, buildWork: 58, primaryColor: '#1d3557', roofColor: '#72efdd' },
    [BuildingType.AETHER_FORGE]:       { type: BuildingType.AETHER_FORGE, label: 'Aether Forge', maxHp: 340, popBonus: 0, cost: { wood: 12, stone: 28 }, buildWork: 60, primaryColor: '#2b2d42', roofColor: '#ff9f1c' },
    [BuildingType.LEVIATHAN_GATE]:     { type: BuildingType.LEVIATHAN_GATE, label: 'Leviathan Gate', maxHp: 360, popBonus: 0, cost: { wood: 14, stone: 30 }, buildWork: 62, primaryColor: '#023e8a', roofColor: '#48cae4' },
    [BuildingType.SKY_CITADEL]:        { type: BuildingType.SKY_CITADEL, label: 'Sky Citadel', maxHp: 420, popBonus: 3, cost: { wood: 14, stone: 32 }, buildWork: 64, primaryColor: '#f8f9fa', roofColor: '#ffd166' },
    [BuildingType.WORLD_LIBRARY]:      { type: BuildingType.WORLD_LIBRARY, label: 'World Library', maxHp: 350, popBonus: 2, cost: { wood: 16, stone: 28 }, buildWork: 60, primaryColor: '#f4f1de', roofColor: '#457b9d' },
    [BuildingType.HEALING_SANCTUARY]:  { type: BuildingType.HEALING_SANCTUARY, label: 'Healing Sanctuary', maxHp: 340, popBonus: 2, cost: { wood: 12, stone: 26 }, buildWork: 58, primaryColor: '#e9ecef', roofColor: '#52b788' },
    [BuildingType.CHRONO_SPIRE]:       { type: BuildingType.CHRONO_SPIRE, label: 'Chrono Spire', maxHp: 360, popBonus: 0, cost: { wood: 10, stone: 30 }, buildWork: 64, primaryColor: '#3c096c', roofColor: '#ffd166' },
    [BuildingType.PRISM_WALL]:         { type: BuildingType.PRISM_WALL, label: 'Prism Wall', maxHp: 400, popBonus: 0, cost: { wood: 8, stone: 28 }, buildWork: 56, primaryColor: '#48bfe3', roofColor: '#caf0f8' },
    [BuildingType.GRAND_COLOSSEUM]:    { type: BuildingType.GRAND_COLOSSEUM, label: 'Grand Colosseum', maxHp: 380, popBonus: 3, cost: { wood: 14, stone: 32 }, buildWork: 62, primaryColor: '#e6ccb2', roofColor: '#e63946' },
    [BuildingType.MYTHIC_SHIPYARD]:    { type: BuildingType.MYTHIC_SHIPYARD, label: 'Mythic Shipyard', maxHp: 350, popBonus: 1, cost: { wood: 22, stone: 26 }, buildWork: 60, primaryColor: '#264653', roofColor: '#ffd166' },
    [BuildingType.GOLDEN_MONUMENT]:    { type: BuildingType.GOLDEN_MONUMENT, label: 'Golden Monument', maxHp: 450, popBonus: 2, cost: { wood: 12, stone: 34 }, buildWork: 68, primaryColor: '#ffd166', roofColor: '#fff3b0' },
});

// =====================================================================================
// Multi-tile footprints (visual-overhaul phase 5)
//
// Anchor convention: a building's (x, y) is the TOP-LEFT tile of its footprint. It covers tiles
// x .. x+w-1 by y .. y+h-1. The door is one tile on the bottom (front) row, centre-ish:
// (x + door.dx, y + h - 1). Every footprint tile carries the building id (tile.buildingId); all of
// them except the door block pathing (tile.blocked). A 1x1 building is its own door, so props,
// towers, walls and bridges stay walkable exactly as before.
// Distances that mean "how far from the building" use the footprint rectangle (distToBuilding),
// and points meaning "the building" use its centre (buildingCenter) or door (buildingDoorPoint).
// =====================================================================================

/** Footprint size classes (spec "Công trình và tỉ lệ thực tế"). [w, h] in tiles. */
const FOOTPRINT_CLASSES = Object.freeze({
    // Props 1x1 (campfire, well, totem, auto-joined walls, cistern, bridge spans)
    prop: { size: [1, 1], types: ['campfire', 'well', 'totem', 'wall', 'stone_cistern', 'bridge', 'prism_wall'] },
    // Towers 1x1 (tall, thin)
    tower: { size: [1, 1], types: ['watchtower', 'turret', 'beacon', 'belfry', 'lighthouse', 'clock_tower', 'arcane_spire', 'chrono_spire'] },
    // Small houses 2x2
    small: { size: [2, 2], types: ['house', 'wood_hut', 'hunter_post', 'scout_post', 'fishing_hut', 'storage_pit', 'herb_garden', 'bakery', 'tannery', 'kiln', 'apothecary'] },
    // Workshops 3x2 (wide) ...
    workshopWide: { size: [3, 2], types: ['workshop', 'smithy', 'granary', 'corral', 'stables', 'foundry', 'tavern', 'mint', 'steam_mill', 'ironworks', 'cannon_foundry'] },
    // ... and 2x3 (deep)
    workshopDeep: { size: [2, 3], types: ['windmill', 'quarry', 'printing_press'] },
    // Farmland 3x3
    farmland: { size: [3, 3], types: ['farm', 'nursery', 'archery_range', 'greenhouse', 'botanical_garden'] },
    // Public 3x3
    public: { size: [3, 3], types: ['market', 'barracks', 'temple', 'library', 'academy', 'guild_hall', 'hospital', 'observatory', 'harbor', 'dockyard', 'shipyard', 'mine', 'bank', 'treasury', 'vault', 'embassy', 'artisan_plaza', 'rail_depot', 'research_lab', 'healing_sanctuary', 'airship_dock'] },
    // Centres 3x3 (spec: grow to 4x4 on upgrade — not simulated yet)
    centre: { size: [3, 3], types: ['town_hall', 'keep', 'university'] },
    // Great works 4x4 and 5x5
    great4: { size: [4, 4], types: ['cathedral', 'amphitheater', 'grand_theater', 'monument', 'golden_monument', 'portal', 'astral_observatory', 'sea_fortress', 'leviathan_gate'] },
    great5: { size: [5, 5], types: ['wonder', 'grand_colosseum', 'world_library', 'sky_citadel', 'mythic_shipyard'] },
    // Line infrastructure: one 3-tile segment per building (1 x N)
    line: { size: [3, 1], types: ['aqueduct', 'grand_pier'] },
    // High tech 3x3 .. 4x4
    hightech3: { size: [3, 3], types: ['power_plant', 'solar_spire', 'aether_forge'] },
    hightech4: { size: [4, 4], types: ['quantum_core', 'shield_dome'] },
});

/** type -> footprint class id */
export const BUILDING_FOOTPRINT_CLASS = Object.freeze((() => {
    const out = {};
    for (const [cls, { types }] of Object.entries(FOOTPRINT_CLASSES)) {
        for (const t of types) out[t] = cls;
    }
    return out;
})());

// Attach footprint {w,h} and door {dx,dy} (offsets from the anchor) to every definition.
for (const def of Object.values(BUILDING_DEFS)) {
    const cls = BUILDING_FOOTPRINT_CLASS[def.type];
    const [w, h] = cls ? FOOTPRINT_CLASSES[cls].size : [1, 1];
    def.footprint = Object.freeze({ w, h });
    def.door = Object.freeze({ dx: Math.floor((w - 1) / 2), dy: h - 1 });
}

const ONE_BY_ONE = Object.freeze({ w: 1, h: 1 });
const DOOR_00 = Object.freeze({ dx: 0, dy: 0 });

/** Footprint of a building (or plain {type, legacy1x1} record). Legacy buildings keep 1x1. */
export function getFootprint(b) {
    if (!b || b.legacy1x1) return ONE_BY_ONE;
    return BUILDING_DEFS[b.type]?.footprint || ONE_BY_ONE;
}

/** Footprint of a type (ignores legacy flags). */
export function footprintOfType(type) {
    return BUILDING_DEFS[type]?.footprint || ONE_BY_ONE;
}

/** Door tile offset from the anchor. */
export function getDoorOffset(b) {
    if (!b || b.legacy1x1) return DOOR_00;
    return BUILDING_DEFS[b.type]?.door || DOOR_00;
}

/** Integer door tile of a building. */
export function buildingDoorTile(b) {
    const d = getDoorOffset(b);
    return { x: b.x + d.dx, y: b.y + d.dy };
}

/** Continuous centre of the door tile (where people go "to" a building). */
export function buildingDoorPoint(b) {
    const d = getDoorOffset(b);
    return { x: b.x + d.dx + 0.5, y: b.y + d.dy + 0.5 };
}

/** Continuous centre of the whole footprint (for distances, VFX, projectiles). */
export function buildingCenter(b) {
    const f = getFootprint(b);
    return { x: b.x + f.w * 0.5, y: b.y + f.h * 0.5 };
}

/** True if tile (tx, ty) lies inside the building's footprint. */
export function footprintContains(b, tx, ty) {
    const f = getFootprint(b);
    return tx >= b.x && ty >= b.y && tx < b.x + f.w && ty < b.y + f.h;
}

/**
 * Distance from a point to the building, measured to the footprint rectangle plus 0.5 so that for a
 * 1x1 building it matches the old "distance to tile centre" for orthogonal neighbours (keeps every
 * pre-existing arrival threshold meaningful). 0.5 when standing on the footprint (e.g. the door).
 */
export function distToBuilding(x, y, b) {
    const f = getFootprint(b);
    const dx = x < b.x ? b.x - x : (x > b.x + f.w ? x - (b.x + f.w) : 0);
    const dy = y < b.y ? b.y - y : (y > b.y + f.h ? y - (b.y + f.h) : 0);
    return Math.hypot(dx, dy) + 0.5;
}

/**
 * A point just outside the footprint (half a tile off its edge) on the side facing (fromX, fromY):
 * the natural place to stand when working at / attacking / visiting a building. Falls back to the
 * door when the facing side is blocked or the caller is inside. 1x1 buildings return their centre.
 * `isFree(tx, ty)` (optional) tells whether a tile can be stood on.
 */
export function buildingApproachPoint(b, fromX, fromY, isFree = null) {
    const f = getFootprint(b);
    if (f.w === 1 && f.h === 1) return { x: b.x + 0.5, y: b.y + 0.5 };
    const inside = fromX >= b.x && fromX < b.x + f.w && fromY >= b.y && fromY < b.y + f.h;
    if (inside) return buildingDoorPoint(b);
    const px = Math.max(b.x - 0.5, Math.min(b.x + f.w + 0.5, fromX));
    const py = Math.max(b.y - 0.5, Math.min(b.y + f.h + 0.5, fromY));
    if (isFree && !isFree(Math.floor(px), Math.floor(py))) return buildingDoorPoint(b);
    return { x: px, y: py };
}

/** Point on a ring around the footprint at angle `ang`, `extra` tiles outside its half-extent. */
export function buildingRingPoint(b, ang, extra) {
    const f = getFootprint(b);
    const c = buildingCenter(b);
    return { x: c.x + Math.cos(ang) * (f.w * 0.5 + extra), y: c.y + Math.sin(ang) * (f.h * 0.5 + extra) };
}

/** Calls fn(tx, ty, isDoor) for every footprint tile. */
export function forEachFootprintTile(b, fn) {
    const f = getFootprint(b);
    const d = getDoorOffset(b);
    for (let dy = 0; dy < f.h; dy++) {
        for (let dx = 0; dx < f.w; dx++) {
            fn(b.x + dx, b.y + dy, dx === d.dx && dy === d.dy);
        }
    }
}

/** Writes buildingId / blocked onto every footprint tile of `b` (skips tiles out of bounds). */
export function occupyFootprint(world, b) {
    if (!world?.tiles || !b) return;
    const list = world.buildingTiles || (world.buildingTiles = []);
    forEachFootprintTile(b, (tx, ty, isDoor) => {
        const t = world.tiles[ty]?.[tx];
        if (!t) return;
        if (t.buildingId == null) list.push(t);
        t.buildingId = b.id;
        t.blocked = !isDoor;
    });
    (world.buildingIndex || (world.buildingIndex = new Map())).set(b.id, b);
}

/** Clears buildingId / blocked from every footprint tile still owned by `b`. */
export function releaseFootprint(world, b) {
    if (!world?.tiles || !b) return;
    forEachFootprintTile(b, (tx, ty) => {
        const t = world.tiles[ty]?.[tx];
        if (t && t.buildingId === b.id) {
            t.buildingId = null;
            t.blocked = false;
        }
    });
    world.buildingIndex?.delete(b.id);
}

/**
 * Rebuilds the per-tile building index from the villages' building lists (cheap: only footprint
 * tiles are touched). Run once per sim tick so any add/remove path (ruin, god power, capture,
 * village collapse, save load) can never leave stale blockers behind.
 */
export function syncBuildingTiles(world, villages, full = false) {
    if (!world?.tiles) return;
    if (full) {
        for (let y = 0; y < world.height; y++) {
            const row = world.tiles[y];
            for (let x = 0; x < world.width; x++) {
                row[x].buildingId = null;
                row[x].blocked = false;
            }
        }
    } else if (world.buildingTiles) {
        const list = world.buildingTiles;
        for (let i = 0; i < list.length; i++) {
            list[i].buildingId = null;
            list[i].blocked = false;
        }
    }
    if (world.buildingTiles) world.buildingTiles.length = 0;
    else world.buildingTiles = [];
    const index = world.buildingIndex || (world.buildingIndex = new Map());
    index.clear();
    for (let i = 0; i < villages.length; i++) {
        const bs = villages[i].buildings;
        for (let j = 0; j < bs.length; j++) occupyFootprint(world, bs[j]);
    }
}

/**
 * A legacy (1x1) building that is being rebuilt regains its full footprint if every tile is free.
 * Returns true when the footprint was restored.
 */
export function restoreLegacyFootprint(world, b) {
    if (!b?.legacy1x1 || !world?.tiles) return false;
    if (!footprintTilesFree(world, b.type, b.x, b.y, { ignoreId: b.id })) return false;
    b.legacy1x1 = false;
    occupyFootprint(world, b);
    return true;
}

/** Building occupying tile (tx, ty) according to the world tile index, or null. */
export function buildingAtTile(world, tx, ty) {
    const t = world?.tiles?.[ty]?.[tx];
    if (!t || t.buildingId == null) return null;
    return world.buildingIndex?.get(t.buildingId) || null;
}

/** Fits a building of `type` with its anchor at (ax, ay)? Terrain/occupancy only; callers add zoning rules. */
export function footprintTilesFree(world, type, ax, ay, opts = {}) {
    const f = footprintOfType(type);
    const allowWater = type === BuildingType.BRIDGE;
    for (let dy = 0; dy < f.h; dy++) {
        for (let dx = 0; dx < f.w; dx++) {
            const t = world.getTile(ax + dx, ay + dy);
            if (!t) return false;
            if (!allowWater && t.isWater()) return false;
            if (t.type === 'lava') return false;
            if (t.buildingId != null && t.buildingId !== opts.ignoreId) return false;
            if (opts.isOccupied && opts.isOccupied(ax + dx, ay + dy)) return false;
        }
    }
    return true;
}


export class Building {
    /**
     * @param {string} type - One of BuildingType
     * @param {number} x - Grid X
     * @param {number} y - Grid Y
     * @param {number} villageId
     * @param {boolean} [constructed=true]
     */
    constructor(type, x, y, villageId, constructed = true) {
        const def = BUILDING_DEFS[type];
        if (!def) throw new Error(`Unknown building type: ${type}`);
        this.id = nextSimId('building');
        this.type = type;
        this.x = x;
        this.y = y;
        this.villageId = villageId;
        this.maxHp = def.maxHp;
        this.hp = constructed ? def.maxHp : Math.floor(def.maxHp * 0.25);
        this.progress = constructed ? def.buildWork : 0;
        this.buildWork = def.buildWork;
        this.constructed = constructed;
        this.ruined = false;
        this.attackCooldown = 0;
        /** Old (pre-footprint) save building that did not fit its new footprint: keeps 1 tile until rebuilt. */
        this.legacy1x1 = false;
        /** Optional racial architecture override (e.g. conquered territory keeping heritage or shifting to captor race). */
        this.styleRace = null;
    }

    /** Advances construction progress; returns true once completed. */
    addWork(amount = 1) {
        if (this.constructed) return true;
        this.progress = Math.min(this.buildWork, this.progress + amount);
        this.hp = Math.floor(this.maxHp * (0.25 + 0.75 * (this.progress / this.buildWork)));
        if (this.progress >= this.buildWork) {
            this.constructed = true;
            this.hp = this.maxHp;
            return true;
        }
        return false;
    }

    /** Applies damage and marks ruined (no longer constructed) when HP reaches 0; returns true if destroyed. */
    takeDamage(amount) {
        this.hp = Math.max(0, this.hp - amount);
        if (this.hp <= 0) {
            this.ruined = true;
            this.constructed = false;
            return true;
        }
        return false;
    }

    /** Repairs a damaged (non-ruined) defensive structure during or after siege. */
    repair(amount) {
        if (this.ruined || !this.constructed) return false;
        this.hp = Math.min(this.maxHp, this.hp + amount);
        return this.hp >= this.maxHp;
    }

    /** Clears a ruin back into an empty construction site so builders raise it through the normal build flow. */
    resetForRebuild() {
        this.ruined = false;
        this.constructed = false;
        this.progress = 0;
        this.hp = 1;
    }
}
