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
    { id: 'dragon', label: 'Dragon Isle' },
    { id: 'heart', label: 'Heartland' },
    { id: 'star', label: 'Starlight' },
    { id: 'flag_vn', label: 'Vietnam Flag' },
    { id: 'flag_it', label: 'Italy Tricolor' },
    { id: 'skull', label: 'Skull Reef' },
    { id: 'crown', label: 'Royal Crown' },
    { id: 'crescent', label: 'Crescent Moon' },
    { id: 'butterfly', label: 'Butterfly Isle' },
    { id: 'turtle', label: 'World Turtle' },
    { id: 'sword', label: 'Excalibur Isle' },
    { id: 'cat', label: 'Cat Island' },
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
    // 1. Genesis (World Shaping)
    { id: 'raise', label: 'Raise', swatch: PALETTE[TileType.MOUNTAIN], category: 'genesis' },
    { id: 'lower', label: 'Lower', swatch: PALETTE[TileType.DEEP_WATER], category: 'genesis' },
    { id: TileType.DEEP_WATER, label: 'Ocean', swatch: PALETTE[TileType.DEEP_WATER], category: 'genesis' },
    { id: TileType.SHALLOW_WATER, label: 'Shallows', swatch: PALETTE[TileType.SHALLOW_WATER], category: 'genesis' },
    { id: TileType.SAND, label: 'Sand', swatch: PALETTE[TileType.SAND], category: 'genesis' },
    { id: TileType.GRASS, label: 'Grass', swatch: PALETTE[TileType.GRASS], category: 'genesis' },
    { id: TileType.FOREST, label: 'Forest', swatch: PALETTE[TileType.FOREST], category: 'genesis' },
    { id: TileType.MOUNTAIN, label: 'Mountain', swatch: PALETTE[TileType.MOUNTAIN], category: 'genesis' },
    { id: TileType.SNOW, label: 'Ice/Snow', swatch: PALETTE[TileType.SNOW], category: 'genesis' },
    { id: TileType.LAVA, label: 'Lava', swatch: PALETTE.LAVA_MID, category: 'genesis' },
    { id: TileType.ASH, label: 'Ash', swatch: PALETTE[TileType.ASH], category: 'genesis' },

    // 2. Flora & Riches (Paintable resources & nature blessings)
    { id: 'res:gold', label: 'Gold', swatch: '#ffd166', category: 'flora' },
    { id: 'res:iron', label: 'Iron', swatch: '#adb5bd', category: 'flora' },
    { id: 'res:crystal', label: 'Crystal', swatch: '#48bfe3', category: 'flora' },
    { id: 'res:berry', label: 'Berries', swatch: '#e63946', category: 'flora' },
    { id: 'res:herb', label: 'Herb', swatch: '#80ed99', category: 'flora' },
    { id: 'res:wheat', label: 'Wheat', swatch: '#e9c46a', category: 'flora' },
    { id: 'rain', label: 'Rain', swatch: '#4cc9f0', category: 'flora' },
    { id: 'heal', label: 'Heal', swatch: '#90e0ef', category: 'flora' },

    // 3. Realms & Diplomacy (Kingdom & unit intervention)
    { id: 'inspect', label: 'Inspect', swatch: '#ffd166', category: 'realms', hotkey: 'I' },
    { id: 'peace', label: 'Peace', swatch: '#52d198', category: 'realms' },
    { id: 'war', label: 'War', swatch: '#f25f6a', category: 'realms' },
    { id: 'inspire', label: 'Inspire', swatch: '#72efdd', category: 'realms' },
    { id: 'crown', label: 'Bless', swatch: '#ffd166', category: 'realms' },
    { id: 'eraser', label: 'Eraser', swatch: '#adb5bd', category: 'realms' },

    // 4. Mortals & Fauna (Civilized races + peaceful/wild animals)
    { id: 'spawn:human', label: 'Human', swatch: '#3a86ff', category: 'fauna' },
    { id: 'spawn:elf', label: 'Elf', swatch: '#2ec4b6', category: 'fauna' },
    { id: 'spawn:dwarf', label: 'Dwarf', swatch: '#f4a261', category: 'fauna' },
    { id: 'spawn:orc', label: 'Orc', swatch: '#e63946', category: 'fauna' },
    { id: 'spawn:sheep', label: 'Sheep', swatch: '#f8f9fa', category: 'fauna' },
    { id: 'spawn:chicken', label: 'Chicken', swatch: '#ffffff', category: 'fauna' },
    { id: 'spawn:crab', label: 'Crab', swatch: '#ff595e', category: 'fauna' },
    { id: 'spawn:bear', label: 'Bear', swatch: '#6f4e37', category: 'fauna' },
    { id: 'spawn:wolf', label: 'Wolf', swatch: '#adb5bd', category: 'fauna' },

    // 5. Myths & Terrors (Undead, guardians & apex bosses)
    { id: 'spawn:skeleton', label: 'Skeleton', swatch: '#e9ecef', category: 'myths' },
    { id: 'spawn:zombie', label: 'Zombie', swatch: '#6a994e', category: 'myths' },
    { id: 'spawn:demon', label: 'Demon', swatch: '#d00000', category: 'myths' },
    { id: 'spawn:golem', label: 'Golem', swatch: '#72efdd', category: 'myths' },
    { id: 'spawn:dragon', label: 'Dragon', swatch: '#d00000', category: 'myths' },
    { id: 'spawn:deer', label: 'Deer', swatch: '#b07d4f', category: 'fauna' },
    { id: 'spawn:boar', label: 'Boar', swatch: '#6b4226', category: 'fauna' },
    { id: 'spawn:fox', label: 'Fox', swatch: '#f48c06', category: 'fauna' },
    { id: 'spawn:rabbit', label: 'Rabbit', swatch: '#f8f9fa', category: 'fauna' },
    { id: 'spawn:penguin', label: 'Penguin', swatch: '#1b263b', category: 'fauna' },
    { id: 'spawn:scorpion', label: 'Scorpion', swatch: '#9c6644', category: 'fauna' },
    { id: 'spawn:turtle', label: 'Turtle', swatch: '#2d6a4f', category: 'fauna' },
    { id: 'spawn:slime', label: 'Slime', swatch: '#48bfe3', category: 'fauna' },
    { id: 'spawn:unicorn', label: 'Unicorn', swatch: '#f8f9fa', category: 'myths' },
    { id: 'spawn:ent', label: 'Treant', swatch: '#52b788', category: 'myths' },
    { id: 'spawn:griffin', label: 'Griffin', swatch: '#d4a373', category: 'myths' },
    { id: 'spawn:yeti', label: 'Yeti', swatch: '#e9ecef', category: 'myths' },
    { id: 'spawn:direwolf', label: 'Direwolf', swatch: '#9b5de5', category: 'myths' },
    { id: 'spawn:wisp', label: 'Wisp', swatch: '#72efdd', category: 'myths' },
    { id: 'spawn:phoenix', label: 'Phoenix', swatch: '#ff6d00', category: 'myths' },
    { id: 'spawn:kraken', label: 'Kraken', swatch: '#5a189a', category: 'myths' },
    { id: 'spawn:hydra', label: 'Hydra', swatch: '#80ed99', category: 'myths' },
    { id: 'spawn:frostwyrm', label: 'Frost Wyrm', swatch: '#48bfe3', category: 'myths' },
    { id: 'crabzilla', label: 'Crabzilla', swatch: '#d00000', category: 'myths' },
    { id: 'ufo', label: 'UFO', swatch: '#72efdd', category: 'myths' },

    // 6. Cataclysm (Disasters & cosmic destruction)
    { id: 'fire', label: 'Fire', swatch: PALETTE.FIRE_MID, category: 'cataclysm' },
    { id: 'lightning', label: 'Lightning', swatch: '#ffd166', category: 'cataclysm' },
    { id: 'meteor', label: 'Meteor', swatch: '#ff6b35', category: 'cataclysm' },
    { id: 'earthquake', label: 'Quake', swatch: '#8d6e63', category: 'cataclysm' },
    { id: 'tnt', label: 'TNT', swatch: '#e63946', category: 'cataclysm' },
    { id: 'acid', label: 'Acid Rain', swatch: '#80ed99', category: 'cataclysm' },
    { id: 'plague', label: 'Plague', swatch: '#9b5de5', category: 'cataclysm' },
    { id: 'nuke', label: 'Solar Nova', swatch: '#fff3b0', category: 'cataclysm' },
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
