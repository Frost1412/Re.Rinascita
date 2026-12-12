/**
 * Core configuration, constants, tile definitions, world presets,
 * brush definitions, and WorldBox-inspired pixel-art palette.
 */

export const CONFIG = Object.freeze({
    WORLD_WIDTH: 120,
    WORLD_HEIGHT: 120,
    TILE_SIZE: 16,
    TICK_RATE: 20, // Fixed simulation ticks per second
    MAX_FRAME_DT: 0.1,
    MAX_TICKS_PER_FRAME: 10,
    SPEED_PRESETS: Object.freeze({
        PAUSED: 0,
        NORMAL: 1,
        FAST: 2,
        ULTRA: 5,
    }),
    CAMERA: Object.freeze({
        MIN_ZOOM: 0.35,
        MAX_ZOOM: 6.0,
        ZOOM_STEP: 1.15,
        PAN_SPEED: 520,
    }),
    // Exact round brush diameters: 1x1, 3x3, 5x5, 7x7
    BRUSH_SIZES: Object.freeze([1, 3, 5, 7]),
});

/**
 * Tile type identifiers covering full sandbox physics.
 */
export const TileType = Object.freeze({
    DEEP_WATER: 'deep_water',
    SHALLOW_WATER: 'shallow_water',
    SAND: 'sand',
    GRASS: 'grass',
    FOREST: 'forest',
    MOUNTAIN: 'mountain',
    SNOW: 'snow',
    LAVA: 'lava',
    ASH: 'ash',
});

/**
 * World generation preset options.
 */
export const WORLD_PRESETS = Object.freeze([
    { id: 'continents', label: 'Continents' },
    { id: 'archipelago', label: 'Archipelago' },
    { id: 'pangaea', label: 'Pangaea' },
    { id: 'desert', label: 'Desert World' },
]);

/**
 * WorldBox-inspired color palette plus micro-detail accents for
 * Lava, Ash / Wasteland, Ice glints, and flames.
 */
export const PALETTE = Object.freeze({
    [TileType.DEEP_WATER]: '#1b3a4b',
    [TileType.SHALLOW_WATER]: '#2a6f97',
    [TileType.SAND]: '#e9c46a',
    [TileType.GRASS]: '#40916c',
    [TileType.FOREST]: '#2d6a4f',
    [TileType.MOUNTAIN]: '#6c757d',
    [TileType.SNOW]: '#e9ecef',
    [TileType.LAVA]: '#d9480f',
    [TileType.ASH]: '#4a4647',
    // Micro-texture accents
    DEEP_WATER_ALT: '#163140',
    SHALLOW_WATER_ALT: '#2f7ca8',
    SHALLOW_WATER_FOAM: '#90c8e8',
    SAND_ALT: '#dfc060',
    SAND_SPECK: '#cfa94e',
    GRASS_ALT: '#37825f',
    GRASS_LIGHT: '#52b788',
    FOREST_ALT: '#23563f',
    FOREST_CANOPY: '#1b4332',
    FOREST_TRUNK: '#6f4e37',
    MOUNTAIN_DARK: '#535a61',
    MOUNTAIN_LIGHT: '#8a939c',
    SNOW_ALT: '#d0e2ee',
    SNOW_ICE_GLINT: '#f8fcff',
    LAVA_CORE: '#ffd43b',
    LAVA_MID: '#ff7b00',
    LAVA_CRUST: '#6e1d0a',
    ASH_DARK: '#322f30',
    ASH_SPECK: '#6b6566',
    ASH_EMBER: '#c94a24',
    FIRE_CORE: '#fff3b0',
    FIRE_MID: '#ff9f1c',
    FIRE_OUTER: '#e63946',
    SCORCHED: '#3a322e',
});

/**
 * Interactive tools shown in the bottom dock.
 */
export const TOOLS = Object.freeze([
    { id: 'inspect', label: 'Inspect', icon: '🔍', category: 'utility', hotkey: 'I' },
    { id: 'raise', label: 'Raise', icon: '⬆️', swatch: PALETTE[TileType.MOUNTAIN], category: 'sculpt' },
    { id: 'lower', label: 'Lower', icon: '⬇️', swatch: PALETTE[TileType.DEEP_WATER], category: 'sculpt' },
    { id: TileType.SAND, label: 'Sand', icon: '🏖️', swatch: PALETTE[TileType.SAND], category: 'terrain' },
    { id: TileType.GRASS, label: 'Grass', icon: '🌿', swatch: PALETTE[TileType.GRASS], category: 'terrain' },
    { id: TileType.FOREST, label: 'Forest', icon: '🌲', swatch: PALETTE[TileType.FOREST], category: 'terrain' },
    { id: TileType.MOUNTAIN, label: 'Mountain', icon: '⛰️', swatch: PALETTE[TileType.MOUNTAIN], category: 'terrain' },
    { id: TileType.SNOW, label: 'Ice/Snow', icon: '❄️', swatch: PALETTE[TileType.SNOW], category: 'terrain' },
    { id: TileType.LAVA, label: 'Lava', icon: '🌋', swatch: PALETTE.LAVA_MID, category: 'power' },
    { id: 'fire', label: 'Fire', icon: '🔥', swatch: PALETTE.FIRE_MID, category: 'power' },
    { id: 'rain', label: 'Rain', icon: '🌧️', swatch: '#4cc9f0', category: 'nature' },
    { id: 'lightning', label: 'Lightning', icon: '⚡', swatch: '#ffd166', category: 'nature' },
    { id: 'meteor', label: 'Meteor', icon: '☄️', swatch: '#ff6b35', category: 'nature' },
    { id: 'earthquake', label: 'Quake', icon: '🌍', swatch: '#8d6e63', category: 'nature' },
    { id: 'tnt', label: 'TNT', icon: '💣', swatch: '#e63946', category: 'destroy' },
    { id: 'acid', label: 'Acid Rain', icon: '☣️', swatch: '#80ed99', category: 'destroy' },
    { id: 'plague', label: 'Plague', icon: '🦠', swatch: '#9b5de5', category: 'destroy' },
    { id: 'crabzilla', label: 'Crabzilla', icon: '🦀', swatch: '#d00000', category: 'destroy' },
    { id: 'ufo', label: 'UFO', icon: '🛸', swatch: '#72efdd', category: 'destroy' },
    { id: 'heal', label: 'Heal', icon: '✨', swatch: '#90e0ef', category: 'divine' },
    { id: 'eraser', label: 'Eraser', icon: '🧹', swatch: '#adb5bd', category: 'utility' },
    { id: 'spawn:human', label: 'Human', icon: '🧑', swatch: '#3a86ff', category: 'entity' },
    { id: 'spawn:elf', label: 'Elf', icon: '🧝', swatch: '#2ec4b6', category: 'entity' },
    { id: 'spawn:dwarf', label: 'Dwarf', icon: '🧔', swatch: '#f4a261', category: 'entity' },
    { id: 'spawn:orc', label: 'Orc', icon: '👹', swatch: '#e63946', category: 'entity' },
    { id: 'spawn:sheep', label: 'Sheep', icon: '🐑', swatch: '#f8f9fa', category: 'entity' },
    { id: 'spawn:wolf', label: 'Wolf', icon: '🐺', swatch: '#adb5bd', category: 'entity' },
    { id: 'spawn:demon', label: 'Demon', icon: '😈', swatch: '#d00000', category: 'entity' },
    { id: 'spawn:zombie', label: 'Zombie', icon: '🧟', swatch: '#6a994e', category: 'entity' },
    { id: 'spawn:chicken', label: 'Chicken', icon: '🐔', swatch: '#ffffff', category: 'entity' },
    { id: 'spawn:bear', label: 'Bear', icon: '🐻', swatch: '#6f4e37', category: 'entity' },
    { id: 'spawn:crab', label: 'Crab', icon: '🦀', swatch: '#ff595e', category: 'entity' },
    { id: 'spawn:skeleton', label: 'Skeleton', icon: '💀', swatch: '#e9ecef', category: 'entity' },
    { id: 'spawn:dragon', label: 'Dragon', icon: '🐉', swatch: '#d00000', category: 'entity' },
    { id: 'spawn:golem', label: 'Golem', icon: '🗿', swatch: '#72efdd', category: 'entity' },
]);

/**
 * Deterministic color palette for village zone overlays (zoneOwner > 0).
 */
export const ZONE_COLORS = Object.freeze([
    'rgba(230, 57, 70, 0.28)',
    'rgba(69, 123, 157, 0.28)',
    'rgba(244, 162, 97, 0.28)',
    'rgba(155, 93, 229, 0.28)',
    'rgba(42, 157, 143, 0.28)',
    'rgba(233, 196, 106, 0.28)',
]);
