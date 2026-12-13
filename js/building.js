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
});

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
