/**
 * Race-Unique 6-Stage Civilization Progression Trees for RE.Rinascita.
 * Every civilized race evolves along its own distinct identity from
 * Primitive (Tier 1) -> Modern (Tier 5) -> Futuristic (Tier 6).
 */

export const MAX_TECH_TIER = 6;

/** Knowledge cost to leave each tier (index = current techLevel). Single source used by Village.addTech. */
export const TECH_THRESHOLDS = Object.freeze([0, 45, 110, 210, 360, 580]);

export const TECH_TREES = Object.freeze({
    human: [
        {
            tier: 1, id: 'human_1',
            names: { en: 'Tribal Camp', vi: 'Bộ Lạc Nguyên Thủy', it: 'Campo Tribale' },
            gatherMult: 1.0, dmgMult: 1.0, hpMult: 1.0, popBonus: 0, speedMult: 1.0,
        },
        {
            tier: 2, id: 'human_2',
            names: { en: 'Stone Masonry', vi: 'Kỹ Nghệ Đá', it: 'Muratura in Pietra' },
            gatherMult: 1.15, dmgMult: 1.05, hpMult: 1.05, popBonus: 2, speedMult: 1.0,
        },
        {
            tier: 3, id: 'human_3',
            names: { en: 'Feudal Castles', vi: 'Lâu Đài Phong Kiến', it: 'Castelli Feudali' },
            gatherMult: 1.25, dmgMult: 1.18, hpMult: 1.15, popBonus: 4, speedMult: 1.05,
        },
        {
            tier: 4, id: 'human_4',
            names: { en: 'Clockwork Guilds', vi: 'Phục Hưng Cơ Khí', it: 'Gilde dell’Orologio' },
            gatherMult: 1.4, dmgMult: 1.28, hpMult: 1.25, popBonus: 6, speedMult: 1.1,
        },
        {
            tier: 5, id: 'human_5',
            names: { en: 'Industrial Cities', vi: 'Đô Thị Công Nghiệp', it: 'Città Industriali' },
            gatherMult: 1.65, dmgMult: 1.45, hpMult: 1.4, popBonus: 9, speedMult: 1.16,
        },
        {
            tier: 6, id: 'human_6',
            names: { en: 'Cyberopolis', vi: 'Siêu Đô Thị Tương Lai', it: 'Ciberopoli' },
            gatherMult: 1.9, dmgMult: 1.7, hpMult: 1.65, popBonus: 12, speedMult: 1.25,
        },
    ],

    elf: [
        {
            tier: 1, id: 'elf_1',
            names: { en: 'Root Gatherers', vi: 'Tập Lệ Rễ Cây', it: 'Raccoglitori delle Radici' },
            gatherMult: 1.0, dmgMult: 1.0, hpMult: 1.0, popBonus: 0, speedMult: 1.0,
        },
        {
            tier: 2, id: 'elf_2',
            names: { en: 'Whispering Groves', vi: 'Khu Rừng Thì Thầm', it: 'Boschetti Sussurranti' },
            gatherMult: 1.2, dmgMult: 1.05, hpMult: 1.08, popBonus: 2, speedMult: 1.05,
        },
        {
            tier: 3, id: 'elf_3',
            names: { en: 'Silver Bows', vi: 'Cung Bạc Cổ Đại', it: 'Archi d’Argento' },
            gatherMult: 1.32, dmgMult: 1.22, hpMult: 1.14, popBonus: 4, speedMult: 1.12,
        },
        {
            tier: 4, id: 'elf_4',
            names: { en: 'Astral Sanctuaries', vi: 'Thánh Điện Tinh Tú', it: 'Santuari Astrali' },
            gatherMult: 1.48, dmgMult: 1.34, hpMult: 1.24, popBonus: 6, speedMult: 1.18,
        },
        {
            tier: 5, id: 'elf_5',
            names: { en: 'Bioluminescent Canopy', vi: 'Rừng Quang Học Hiện Đại', it: 'Chioma Bioluminescente' },
            gatherMult: 1.72, dmgMult: 1.5, hpMult: 1.38, popBonus: 9, speedMult: 1.24,
        },
        {
            tier: 6, id: 'elf_6',
            names: { en: 'Starlight Harmony', vi: 'Hòa Hợp Tinh Quang', it: 'Armonia Stellare' },
            gatherMult: 2.0, dmgMult: 1.72, hpMult: 1.6, popBonus: 12, speedMult: 1.32,
        },
    ],

    dwarf: [
        {
            tier: 1, id: 'dwarf_1',
            names: { en: 'Cavern Clan', vi: 'Thị Tộc Hang Đá', it: 'Clan delle Caverne' },
            gatherMult: 1.0, dmgMult: 1.0, hpMult: 1.0, popBonus: 0, speedMult: 1.0,
        },
        {
            tier: 2, id: 'dwarf_2',
            names: { en: 'Copper Foundries', vi: 'Lò Đúc Đồng', it: 'Fonderie di Rame' },
            gatherMult: 1.22, dmgMult: 1.08, hpMult: 1.12, popBonus: 2, speedMult: 1.0,
        },
        {
            tier: 3, id: 'dwarf_3',
            names: { en: 'Rune Forges', vi: 'Lò Rèn Cổ Tự', it: 'Fucine Runiche' },
            gatherMult: 1.35, dmgMult: 1.22, hpMult: 1.25, popBonus: 4, speedMult: 1.04,
        },
        {
            tier: 4, id: 'dwarf_4',
            names: { en: 'Steam Citadels', vi: 'Thành Trì Hơi Nước', it: 'Cittadelle a Vapore' },
            gatherMult: 1.52, dmgMult: 1.35, hpMult: 1.38, popBonus: 6, speedMult: 1.09,
        },
        {
            tier: 5, id: 'dwarf_5',
            names: { en: 'Exo-Forges', vi: 'Xưởng Cơ Giáp', it: 'Eso-Fucine' },
            gatherMult: 1.75, dmgMult: 1.55, hpMult: 1.55, popBonus: 9, speedMult: 1.14,
        },
        {
            tier: 6, id: 'dwarf_6',
            names: { en: 'Plasma Bastion', vi: 'Pháo Đài Plasma', it: 'Bastione al Plasma' },
            gatherMult: 2.05, dmgMult: 1.82, hpMult: 1.8, popBonus: 12, speedMult: 1.2,
        },
    ],

    orc: [
        {
            tier: 1, id: 'orc_1',
            names: { en: 'Bone Pack', vi: 'Bầy Đàn Xương Đá', it: 'Branco d’Ossa' },
            gatherMult: 1.0, dmgMult: 1.0, hpMult: 1.0, popBonus: 0, speedMult: 1.0,
        },
        {
            tier: 2, id: 'orc_2',
            names: { en: 'War Drums', vi: 'Trống Chiến Bộ Tộc', it: 'Tamburi di Guerra' },
            gatherMult: 1.1, dmgMult: 1.15, hpMult: 1.1, popBonus: 2, speedMult: 1.04,
        },
        {
            tier: 3, id: 'orc_3',
            names: { en: 'Iron Raider Horde', vi: 'Thiết Kỵ Cướp Bóc', it: 'Orda di Ferro' },
            gatherMult: 1.2, dmgMult: 1.3, hpMult: 1.22, popBonus: 4, speedMult: 1.08,
        },
        {
            tier: 4, id: 'orc_4',
            names: { en: 'Siege Engines', vi: 'Cỗ Máy Công Thành', it: 'Macchine d’Assedio' },
            gatherMult: 1.34, dmgMult: 1.48, hpMult: 1.35, popBonus: 6, speedMult: 1.12,
        },
        {
            tier: 5, id: 'orc_5',
            names: { en: 'Scrap Mechs', vi: 'Cơ Giáp Phế Liệu', it: 'Mech di Rottami' },
            gatherMult: 1.52, dmgMult: 1.68, hpMult: 1.52, popBonus: 9, speedMult: 1.16,
        },
        {
            tier: 6, id: 'orc_6',
            names: { en: 'Void Warlord Empire', vi: 'Đế Chế Chiến Thần Hư Không', it: 'Impero dei Signori del Vuoto' },
            gatherMult: 1.75, dmgMult: 1.95, hpMult: 1.78, popBonus: 12, speedMult: 1.22,
        },
    ],
});

/** Returns the active tech node for a race & tier (1..6). */
export function getTechNode(raceId, tier = 1) {
    const tree = TECH_TREES[raceId] || TECH_TREES.human;
    const idx = Math.min(tree.length - 1, Math.max(0, tier - 1));
    return tree[idx];
}

/** Localized name of a race's tech tier. */
export function getTechName(raceId, tier = 1, lang = 'en') {
    const node = getTechNode(raceId, tier);
    return node.names[lang] ?? node.names.en;
}
