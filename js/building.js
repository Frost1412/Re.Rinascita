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
    [BuildingType.CORRAL]:       { minTier: 1, maxTier: 4,    upgradesTo: BuildingType.FARM, obsoletePolicy: 'heritage', roleTag: 'food' },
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
        maxHp: 190,
        popBonus: 0,
        cost: { wood: 10, stone: 10 },
        buildWork: 38,
        attackRange: 6,
        attackDamage: 12,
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
        maxHp: 260,
        popBonus: 0,
        cost: { wood: 10, stone: 16 },
        buildWork: 40,
        attackRange: 7.5,
        attackDamage: 20,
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
});

let nextBuildingId = 1;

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
        this.id = nextBuildingId++;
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

    /** Applies damage and returns true if destroyed. */
    takeDamage(amount) {
        this.hp = Math.max(0, this.hp - amount);
        return this.hp <= 0;
    }
}
