/**
 * Bespoke hand-crafted 16x16 pixel-art SVG icon library for RE.Rinascita.
 * Replaces generic system emojis with crisp, cohesive, dark-outlined pixel icons
 * designed specifically for our sunlit fantasy god simulator palette.
 */

import { compileIcon } from './art/sprites/icons.js';
import { toCanvas } from './art/spriteCompiler.js';

const svg = (body) =>
    `<svg class="px-icon" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${body}</svg>`;

export const ICONS = Object.freeze({
    // UI Tabs (3-layer sel-out shaded pixel art)
    tab_terrain: svg(`
        <path d="M1 12h14v3H1z" fill="#173828"/>
        <path d="M2 12h12v2H2z" fill="#40916c"/>
        <path d="M2 12h7v1H2z" fill="#74c69d"/>
        <path d="M3 12l4-8h2l4 8z" fill="#2d3748"/>
        <path d="M4 12l3.5-7L11 12z" fill="#718096"/>
        <path d="M4 12l3.5-7H8L6 12z" fill="#a0aec0"/>
        <path d="M6.5 5h3L10 7.5H6z" fill="#f8fafc"/>
        <path d="M7 4h2v2H7z" fill="#ffffff"/>
    `),
    tab_life: svg(`
        <rect x="4" y="1" width="8" height="7" rx="1" fill="#3b2416"/>
        <rect x="5" y="2" width="6" height="5" fill="#f6d5a4"/>
        <rect x="5" y="1" width="6" height="2" fill="#8d5524"/>
        <rect x="6" y="4" width="1" height="1" fill="#1f2421"/>
        <rect x="9" y="4" width="1" height="1" fill="#1f2421"/>
        <rect x="3" y="8" width="10" height="7" rx="1" fill="#152b4f"/>
        <rect x="4" y="9" width="8" height="5" fill="#3a86ff"/>
        <rect x="4" y="9" width="4" height="5" fill="#60a5fa"/>
        <rect x="4" y="11" width="8" height="1" fill="#f0c96c"/>
        <rect x="7" y="10" width="2" height="3" fill="#ffe8a3"/>
    `),
    tab_disasters: svg(`
        <path d="M8 1h6v5L9 9H6z" fill="#b45309"/>
        <path d="M9 2h4v3l-4 2z" fill="#fb923c"/>
        <path d="M10 2h2v2h-2z" fill="#fef08a"/>
        <rect x="3" y="6" width="8" height="8" rx="1" fill="#450a0a"/>
        <rect x="4" y="7" width="6" height="6" fill="#dc2626"/>
        <rect x="4" y="7" width="4" height="4" fill="#fb923c"/>
        <rect x="5" y="8" width="2" height="2" fill="#fef9c3"/>
        <rect x="1" y="11" width="3" height="2" fill="#f97316"/>
        <rect x="11" y="12" width="2" height="2" fill="#fde047"/>
    `),
    tab_blessings: svg(`
        <rect x="6" y="1" width="4" height="14" fill="#92600e"/>
        <rect x="1" y="6" width="14" height="4" fill="#92600e"/>
        <rect x="7" y="2" width="2" height="12" fill="#facc15"/>
        <rect x="2" y="7" width="12" height="2" fill="#facc15"/>
        <rect x="6" y="6" width="4" height="4" fill="#fef9c3"/>
        <rect x="3" y="3" width="2" height="2" fill="#7dd3fc"/>
        <rect x="11" y="3" width="2" height="2" fill="#fde047"/>
        <rect x="3" y="11" width="2" height="2" fill="#fde047"/>
        <rect x="11" y="11" width="2" height="2" fill="#7dd3fc"/>
    `),

    // Top Bar Utilities (refined gold/slate palette)
    save: svg(`
        <rect x="1" y="1" width="14" height="14" rx="1" fill="#172554"/>
        <rect x="2" y="2" width="12" height="12" fill="#2563eb"/>
        <rect x="2" y="2" width="12" height="2" fill="#60a5fa"/>
        <rect x="4" y="2" width="8" height="5" fill="#f1f5f9"/>
        <rect x="9" y="3" width="2" height="3" fill="#1e293b"/>
        <rect x="3" y="9" width="10" height="5" fill="#e2e8f0"/>
        <rect x="4" y="11" width="8" height="1" fill="#94a3b8"/>
    `),
    load: svg(`
        <rect x="1" y="3" width="6" height="2" fill="#92600e"/>
        <rect x="2" y="4" width="4" height="1" fill="#facc15"/>
        <rect x="1" y="5" width="14" height="10" rx="1" fill="#5c3a0e"/>
        <rect x="2" y="6" width="12" height="8" fill="#eab308"/>
        <rect x="2" y="6" width="12" height="2" fill="#fde68a"/>
        <rect x="2" y="10" width="12" height="4" fill="#ca8a04"/>
    `),
    export: svg(`
        <rect x="6" y="1" width="4" height="7" fill="#0d9488"/>
        <rect x="7" y="2" width="2" height="6" fill="#5eead4"/>
        <rect x="4" y="6" width="8" height="2" fill="#2dd4bf"/>
        <rect x="6" y="8" width="4" height="2" fill="#99f6e4"/>
        <rect x="2" y="12" width="12" height="3" fill="#334155"/>
        <rect x="3" y="13" width="10" height="1" fill="#e2e8f0"/>
    `),
    import: svg(`
        <rect x="6" y="5" width="4" height="6" fill="#b45309"/>
        <rect x="7" y="5" width="2" height="5" fill="#fde047"/>
        <rect x="4" y="4" width="8" height="2" fill="#facc15"/>
        <rect x="6" y="2" width="4" height="2" fill="#fef9c3"/>
        <rect x="2" y="12" width="12" height="3" fill="#334155"/>
        <rect x="3" y="13" width="10" height="1" fill="#e2e8f0"/>
    `),
    history: svg(`
        <rect x="2" y="1" width="12" height="14" rx="1" fill="#4a2c14"/>
        <rect x="3" y="2" width="10" height="12" fill="#f5e6c4"/>
        <rect x="3" y="2" width="10" height="2" fill="#fff8e7"/>
        <rect x="5" y="5" width="6" height="1" fill="#8b5a2b"/>
        <rect x="5" y="8" width="6" height="1" fill="#8b5a2b"/>
        <rect x="5" y="11" width="4" height="1" fill="#b45309"/>
    `),
    codex: svg(`
        <rect x="1" y="2" width="14" height="12" rx="1" fill="#451a03"/>
        <rect x="2" y="3" width="5" height="10" fill="#fef3c7"/>
        <rect x="9" y="3" width="5" height="10" fill="#fde68a"/>
        <rect x="7" y="2" width="2" height="12" fill="#92400e"/>
        <rect x="3" y="5" width="3" height="1" fill="#b45309"/>
        <rect x="3" y="8" width="3" height="1" fill="#b45309"/>
        <rect x="10" y="5" width="3" height="1" fill="#b45309"/>
        <rect x="10" y="8" width="3" height="1" fill="#d97706"/>
    `),
    map_terrain: svg(`
        <rect x="1" y="2" width="14" height="12" fill="#1e3a5f"/>
        <rect x="2" y="3" width="12" height="10" fill="#38bdf8"/>
        <path d="M3 7h5v4H3z" fill="#4ade80"/>
        <path d="M8 5h4v3H8z" fill="#facc15"/>
        <path d="M9 8h3v3H9z" fill="#94a3b8"/>
    `),
    map_realms: svg(`
        <rect x="2" y="10" width="12" height="3" fill="#92400e"/>
        <rect x="2" y="6" width="3" height="4" fill="#facc15"/>
        <rect x="6" y="4" width="4" height="6" fill="#fde047"/>
        <rect x="11" y="6" width="3" height="4" fill="#facc15"/>
        <rect x="7" y="6" width="2" height="2" fill="#ef4444"/>
        <rect x="3" y="11" width="10" height="1" fill="#fef08a"/>
    `),
    map_seasons: svg(`
        <rect x="2" y="2" width="6" height="6" fill="#f9a8d4"/>
        <rect x="8" y="2" width="6" height="6" fill="#fde047"/>
        <rect x="2" y="8" width="6" height="6" fill="#fb923c"/>
        <rect x="8" y="8" width="6" height="6" fill="#bae6fd"/>
        <rect x="7" y="7" width="2" height="2" fill="#fef9c3"/>
    `),
    laws: svg(`
        <rect x="6" y="1" width="4" height="14" fill="#475569"/>
        <rect x="1" y="6" width="14" height="4" fill="#475569"/>
        <rect x="3" y="3" width="10" height="10" rx="1" fill="#cbd5e1"/>
        <rect x="4" y="4" width="6" height="3" fill="#f8fafc"/>
        <rect x="6" y="6" width="4" height="4" fill="#0f172a"/>
        <rect x="7" y="7" width="2" height="2" fill="#facc15"/>
    `),
    sfx_on: svg(`
        <rect x="2" y="6" width="3" height="4" fill="#e9ecef"/>
        <rect x="5" y="4" width="3" height="8" fill="#e9ecef"/>
        <rect x="10" y="5" width="2" height="6" fill="#72efdd"/>
        <rect x="13" y="3" width="1" height="10" fill="#72efdd"/>
    `),
    sfx_off: svg(`
        <rect x="2" y="6" width="3" height="4" fill="#9aa5b4"/>
        <rect x="5" y="4" width="3" height="8" fill="#9aa5b4"/>
        <rect x="10" y="5" width="4" height="1" fill="#e63946"/>
        <rect x="11" y="7" width="2" height="2" fill="#e63946"/>
        <rect x="10" y="10" width="4" height="1" fill="#e63946"/>
    `),
    bgm_on: svg(`
        <rect x="5" y="2" width="8" height="2" fill="#f0c96c"/>
        <rect x="5" y="2" width="2" height="9" fill="#f0c96c"/>
        <rect x="11" y="2" width="2" height="9" fill="#f0c96c"/>
        <rect x="3" y="10" width="4" height="3" fill="#ffd166"/>
        <rect x="9" y="10" width="4" height="3" fill="#ffd166"/>
    `),
    bgm_off: svg(`
        <rect x="5" y="2" width="8" height="2" fill="#6c757d"/>
        <rect x="5" y="2" width="2" height="9" fill="#6c757d"/>
        <rect x="3" y="10" width="4" height="3" fill="#6c757d"/>
        <rect x="2" y="3" width="12" height="2" fill="#e63946"/>
    `),
    pause: svg(`<rect x="4" y="3" width="3" height="10" fill="#f3f5f7"/><rect x="9" y="3" width="3" height="10" fill="#f3f5f7"/>`),
    pop: svg(`<rect x="6" y="3" width="4" height="4" fill="#f2cc8f"/><rect x="4" y="7" width="8" height="6" fill="#3a86ff"/>`),
    village: svg(`<rect x="3" y="7" width="10" height="7" fill="#d4a373"/><rect x="2" y="4" width="12" height="4" fill="#e63946"/><rect x="6" y="10" width="4" height="4" fill="#2b1d12"/>`),
    fire_stat: svg(`<rect x="6" y="2" width="4" height="12" fill="#ff7b00"/><rect x="4" y="6" width="8" height="8" fill="#e63946"/><rect x="6" y="8" width="4" height="5" fill="#fff3b0"/>`),

    // Artisan Full-Bleed Genesis & Terrain Pixel-Art Icons (layered sel-out shading)
    raise: svg(`
        <rect x="1" y="10" width="14" height="5" rx="1" fill="#1e293b"/>
        <rect x="2" y="11" width="12" height="3" fill="#475569"/>
        <rect x="4" y="8" width="8" height="4" fill="#64748b"/>
        <rect x="5" y="9" width="4" height="2" fill="#94a3b8"/>
        <path d="M8 1l5 6h-3v4H6V7H3z" fill="#92600e"/>
        <path d="M8 2.4L11.2 6H9v4H7V6H4.8z" fill="#facc15"/>
        <path d="M8 2.4L11.2 6H8z" fill="#fef08a"/>
    `),
    lower: svg(`
        <rect x="1" y="10" width="14" height="5" rx="1" fill="#0c2d48"/>
        <rect x="2" y="11" width="12" height="3" fill="#1e6091"/>
        <rect x="3" y="12" width="10" height="1" fill="#56cfe1"/>
        <path d="M6 1h4v4h3l-5 6-5-6h3z" fill="#0e3a5c"/>
        <path d="M7 2h2v4h2.2L8 9.6 4.8 6H7z" fill="#4cc9f0"/>
        <path d="M7 2h1v7.6L4.8 6H7z" fill="#caf0f8"/>
    `),
    deep_water: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#071a26"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#0f344d"/>
        <rect x="2" y="3" width="12" height="4" fill="#184e77"/>
        <path d="M2 6h3v1H2zm5-1h4v1H7zm5 2h2v1h-2z" fill="#4ea8de"/>
        <path d="M3 10h4v1H3zm6 1h3v1H9z" fill="#34a0a4"/>
        <rect x="4" y="4" width="2" height="1" fill="#90e0ef"/>
    `),
    shallow_water: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#0b3954"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#168aad"/>
        <rect x="2" y="3" width="12" height="5" fill="#34a0a4"/>
        <path d="M2 5h4v1H2zm6 1h5v1H8z" fill="#ade8f4"/>
        <path d="M4 9h4v1H4zm5 2h4v1H9z" fill="#90e0ef"/>
        <rect x="3" y="4" width="2" height="1" fill="#ffffff"/>
        <rect x="10" y="9" width="2" height="1" fill="#ffffff"/>
    `),
    sand: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#5c3e12"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#d9a441"/>
        <path d="M2 6c3-2 7-2 12 1v6H2z" fill="#e9c46a"/>
        <path d="M2 8c4-1 8 0 12 2v3H2z" fill="#f4df9e"/>
        <rect x="4" y="9" width="2" height="1" fill="#c48a2c"/>
        <rect x="9" y="10" width="2" height="2" fill="#b97f26"/>
        <rect x="5" y="4" width="3" height="2" fill="#2a9d8f"/>
        <rect x="11" y="5" width="2" height="2" fill="#ff6b6b"/>
    `),
    grass: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#143a24"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#2d6a4f"/>
        <rect x="2" y="5" width="12" height="8" rx="1" fill="#40916c"/>
        <rect x="2" y="6" width="12" height="3" fill="#52b788"/>
        <path d="M4 5V3h1v2zm3 1V2h1v4zm3 0V3h1v3zm2 1V4h1v3z" fill="#95d5b2"/>
        <rect x="4" y="10" width="2" height="2" fill="#ffd166"/>
        <rect x="5" y="10" width="1" height="1" fill="#ffffff"/>
        <rect x="10" y="9" width="2" height="2" fill="#ff99ac"/>
    `),
    forest: svg(`
        <rect x="1" y="12" width="14" height="3" rx="1" fill="#102a1d"/>
        <rect x="2" y="12" width="12" height="2" fill="#2d6a4f"/>
        <rect x="7" y="9" width="2" height="4" fill="#5c3d28"/>
        <path d="M2 10l6-5 6 5z" fill="#113624"/>
        <path d="M3 10l5-4 5 4z" fill="#1f6f4a"/>
        <path d="M3 7l5-4 5 4z" fill="#16422c"/>
        <path d="M4 7l4-3.5L12 7z" fill="#2d9b65"/>
        <path d="M5 4l3-3 3 3z" fill="#52b788"/>
        <rect x="6" y="2" width="2" height="2" fill="#95d5b2"/>
    `),
    mountain: svg(`
        <path d="M1 14L6 4l3 4 2-3 4 9z" fill="#1e293b"/>
        <path d="M2 13L6 5l4 8z" fill="#64748b"/>
        <path d="M2 13L6 5v8z" fill="#94a3b8"/>
        <path d="M8 13l3-7 3 7z" fill="#475569"/>
        <path d="M8 13l3-7v7z" fill="#718096"/>
        <path d="M4.6 7.8L6 5l1.4 2.8-1.4-.6z" fill="#f8fafc"/>
        <path d="M9.9 8.2L11 6l1.1 2.2-1.1-.5z" fill="#e2e8f0"/>
    `),
    snow: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#1e3a5f"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#dbeafe"/>
        <rect x="2" y="3" width="12" height="4" fill="#f8fafc"/>
        <path d="M7 2h2v12H7zM2 7h12v2H2z" fill="#60a5fa"/>
        <path d="M7.5 3h1v10h-1zM3 7.5h10v1H3z" fill="#ffffff"/>
        <rect x="4" y="4" width="2" height="2" fill="#93c5fd"/>
        <rect x="10" y="4" width="2" height="2" fill="#93c5fd"/>
        <rect x="4" y="10" width="2" height="2" fill="#93c5fd"/>
        <rect x="10" y="10" width="2" height="2" fill="#93c5fd"/>
    `),
    lava: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#3a0a04"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#9d1709"/>
        <path d="M2 5h12v8H2z" fill="#d9480f"/>
        <path d="M3 6c3-1 6 2 10-1v6H3z" fill="#ff7b00"/>
        <rect x="4" y="7" width="4" height="3" rx="1" fill="#ffd166"/>
        <rect x="9" y="8" width="3" height="2" fill="#ffaa00"/>
        <rect x="5" y="7" width="2" height="1" fill="#fff9db"/>
        <rect x="10" y="3" width="2" height="2" fill="#ffb703"/>
    `),
    ash: svg(`
        <rect x="1" y="2" width="14" height="12" rx="2" fill="#181414"/>
        <rect x="2" y="3" width="12" height="10" rx="1" fill="#3f3a3a"/>
        <rect x="2" y="3" width="12" height="4" fill="#524c4c"/>
        <path d="M3 9l3-2 2 3 3-2 2 2" stroke="#1c1917" stroke-width="1.2" fill="none"/>
        <rect x="4" y="6" width="2" height="2" fill="#f97316"/>
        <rect x="10" y="10" width="2" height="2" fill="#ea580c"/>
        <rect x="10" y="10" width="1" height="1" fill="#fde047"/>
        <rect x="7" y="4" width="2" height="1" fill="#a8a29e"/>
    `),
    fire: svg(`<rect x="4" y="6" width="8" height="8" fill="#e63946"/><rect x="5" y="3" width="6" height="10" fill="#ff7b00"/><rect x="6" y="7" width="4" height="5" fill="#fff3b0"/>`),
    rain: svg(`<rect x="2" y="3" width="12" height="5" fill="#cbd5e1"/><rect x="4" y="2" width="8" height="2" fill="#f1f5f9"/><rect x="4" y="10" width="2" height="4" fill="#4cc9f0"/><rect x="8" y="11" width="2" height="3" fill="#4cc9f0"/><rect x="11" y="9" width="2" height="4" fill="#4cc9f0"/>`),
    lightning: svg(`<rect x="7" y="1" width="4" height="5" fill="#ffd166"/><rect x="5" y="5" width="6" height="3" fill="#fff3b0"/><rect x="6" y="8" width="4" height="3" fill="#ffd166"/><rect x="5" y="11" width="3" height="4" fill="#fff3b0"/>`),
    meteor: svg(`<rect x="8" y="2" width="5" height="4" fill="#ff7b00"/><rect x="5" y="5" width="6" height="5" fill="#d9480f"/><rect x="2" y="8" width="7" height="6" fill="#ff7b00"/><rect x="4" y="10" width="3" height="3" fill="#fff3b0"/>`),
    earthquake: svg(`<rect x="1" y="6" width="6" height="8" fill="#737d88"/><rect x="9" y="6" width="6" height="8" fill="#636c77"/><rect x="6" y="4" width="2" height="5" fill="#18120e"/><rect x="8" y="8" width="2" height="6" fill="#18120e"/><rect x="7" y="2" width="2" height="2" fill="#e9c46a"/>`),
    tnt: svg(`<rect x="3" y="5" width="10" height="9" fill="#18120e"/><rect x="4" y="6" width="8" height="7" fill="#d62828"/><rect x="4" y="9" width="8" height="2" fill="#f8f9fa"/><rect x="7" y="2" width="2" height="3" fill="#6f4e37"/><rect x="9" y="1" width="2" height="2" fill="#ffd166"/>`),
    acid: svg(`<rect x="2" y="3" width="12" height="5" fill="#4f772d"/><rect x="4" y="2" width="8" height="2" fill="#90a955"/><rect x="4" y="10" width="2" height="4" fill="#80ed99"/><rect x="8" y="11" width="2" height="3" fill="#80ed99"/><rect x="11" y="9" width="2" height="4" fill="#80ed99"/>`),
    plague: svg(`<rect x="4" y="4" width="8" height="8" fill="#9b5de5"/><rect x="6" y="2" width="4" height="12" fill="#b5179e"/><rect x="2" y="6" width="12" height="4" fill="#9b5de5"/><rect x="6" y="6" width="2" height="2" fill="#80ed99"/><rect x="9" y="9" width="2" height="2" fill="#80ed99"/>`),
    heal: svg(`<rect x="6" y="2" width="4" height="12" fill="#90e0ef"/><rect x="2" y="6" width="12" height="4" fill="#90e0ef"/><rect x="7" y="4" width="2" height="8" fill="#ffffff"/><rect x="4" y="7" width="8" height="2" fill="#ffffff"/>`),
    eraser: svg(`<rect x="3" y="7" width="10" height="6" fill="#18120e"/><rect x="4" y="8" width="8" height="4" fill="#e9ecef"/><rect x="4" y="8" width="4" height="4" fill="#ffadad"/><rect x="2" y="13" width="12" height="1" fill="#adb5bd"/>`),
    inspect: svg(`<rect x="3" y="2" width="7" height="7" fill="#18120e"/><rect x="4" y="3" width="5" height="5" fill="#90e0ef"/><rect x="5" y="4" width="2" height="2" fill="#ffffff"/><rect x="9" y="8" width="2" height="2" fill="#d4a34a"/><rect x="11" y="10" width="2" height="3" fill="#8d5524"/>`),

    // Races
    'spawn:human': svg(`<rect x="5" y="2" width="6" height="5" fill="#f2cc8f"/><rect x="5" y="2" width="6" height="2" fill="#6f4e37"/><rect x="4" y="7" width="8" height="7" fill="#3a86ff"/><rect x="6" y="9" width="4" height="1" fill="#ffd166"/>`),
    'spawn:elf': svg(`<rect x="5" y="2" width="6" height="5" fill="#f7e1c4"/><rect x="4" y="1" width="8" height="2" fill="#ffd166"/><rect x="4" y="7" width="8" height="7" fill="#2ec4b6"/><rect x="12" y="5" width="1" height="6" fill="#b08968"/>`),
    'spawn:dwarf': svg(`<rect x="4" y="3" width="8" height="3" fill="#adb5bd"/><rect x="3" y="6" width="10" height="4" fill="#8d5524"/><rect x="3" y="9" width="10" height="5" fill="#c86d51"/>`),
    'spawn:orc': svg(`<rect x="4" y="2" width="8" height="5" fill="#7cb518"/><rect x="5" y="6" width="1" height="2" fill="#ffffff"/><rect x="10" y="6" width="1" height="2" fill="#ffffff"/><rect x="3" y="7" width="10" height="7" fill="#d62828"/>`),
    'spawn:sheep': svg(`<rect x="2" y="6" width="10" height="6" fill="#f8f9fa"/><rect x="10" y="5" width="4" height="4" fill="#495057"/><rect x="4" y="12" width="2" height="2" fill="#343a40"/><rect x="8" y="12" width="2" height="2" fill="#343a40"/>`),
    'spawn:wolf': svg(`<rect x="2" y="7" width="10" height="4" fill="#adb5bd"/><rect x="10" y="5" width="4" height="4" fill="#495057"/><rect x="12" y="6" width="1" height="1" fill="#ffd166"/><rect x="3" y="11" width="2" height="3" fill="#343a40"/><rect x="9" y="11" width="2" height="3" fill="#343a40"/>`),
    'spawn:demon': svg(`<rect x="3" y="1" width="2" height="3" fill="#ffd166"/><rect x="11" y="1" width="2" height="3" fill="#ffd166"/><rect x="4" y="4" width="8" height="10" fill="#e63946"/><rect x="5" y="6" width="2" height="2" fill="#fff3b0"/><rect x="9" y="6" width="2" height="2" fill="#fff3b0"/>`),
    'spawn:zombie': svg(`<rect x="5" y="2" width="6" height="5" fill="#6a994e"/><rect x="4" y="7" width="8" height="7" fill="#386641"/><rect x="11" y="7" width="3" height="2" fill="#6a994e"/>`),
    'spawn:chicken': svg(`<rect x="5" y="6" width="6" height="5" fill="#f8f9fa"/><rect x="8" y="3" width="4" height="4" fill="#f8f9fa"/><rect x="9" y="2" width="2" height="2" fill="#e63946"/><rect x="12" y="4" width="2" height="2" fill="#ffd166"/><rect x="6" y="11" width="1" height="2" fill="#f4a261"/><rect x="9" y="11" width="1" height="2" fill="#f4a261"/>`),
    'spawn:bear': svg(`<rect x="3" y="2" width="3" height="3" fill="#6f4e37"/><rect x="10" y="2" width="3" height="3" fill="#6f4e37"/><rect x="4" y="4" width="8" height="9" fill="#6f4e37"/><rect x="6" y="7" width="4" height="3" fill="#b08968"/><rect x="7" y="8" width="2" height="1" fill="#18120e"/>`),
    'spawn:crab': svg(`<rect x="2" y="4" width="3" height="3" fill="#ff595e"/><rect x="11" y="4" width="3" height="3" fill="#ff595e"/><rect x="4" y="6" width="8" height="5" fill="#ff595e"/><rect x="5" y="7" width="1" height="1" fill="#18120e"/><rect x="10" y="7" width="1" height="1" fill="#18120e"/><rect x="3" y="11" width="2" height="2" fill="#b5171e"/><rect x="11" y="11" width="2" height="2" fill="#b5171e"/>`),
    'spawn:skeleton': svg(`<rect x="5" y="2" width="6" height="5" fill="#e9ecef"/><rect x="6" y="4" width="1" height="2" fill="#18120e"/><rect x="9" y="4" width="1" height="2" fill="#18120e"/><rect x="7" y="7" width="2" height="6" fill="#ced4da"/><rect x="5" y="8" width="6" height="1" fill="#e9ecef"/><rect x="5" y="10" width="6" height="1" fill="#e9ecef"/>`),
    'spawn:dragon': svg(`<rect x="1" y="4" width="4" height="5" fill="#9b2226"/><rect x="11" y="4" width="4" height="5" fill="#9b2226"/><rect x="4" y="5" width="8" height="7" fill="#d00000"/><rect x="6" y="2" width="4" height="4" fill="#d00000"/><rect x="5" y="1" width="2" height="2" fill="#ffd166"/><rect x="9" y="1" width="2" height="2" fill="#ffd166"/><rect x="6" y="7" width="4" height="4" fill="#ff9f1c"/>`),
    'spawn:golem': svg(`<rect x="3" y="2" width="10" height="12" fill="#6c757d"/><rect x="5" y="4" width="6" height="3" fill="#495057"/><rect x="6" y="5" width="4" height="2" fill="#72efdd"/><rect x="6" y="9" width="4" height="3" fill="#72efdd"/><rect x="2" y="6" width="2" height="6" fill="#52b788"/>`),
    'spawn:deer': svg(`<rect x="4" y="6" width="8" height="5" fill="#b07d4f"/><rect x="9" y="3" width="3" height="4" fill="#b07d4f"/><rect x="9" y="1" width="1" height="2" fill="#e9c46a"/><rect x="11" y="1" width="1" height="2" fill="#e9c46a"/><rect x="5" y="11" width="2" height="3" fill="#6f4e37"/><rect x="9" y="11" width="2" height="3" fill="#6f4e37"/>`),
    'spawn:boar': svg(`<rect x="2" y="6" width="11" height="6" fill="#6b4226"/><rect x="12" y="8" width="2" height="2" fill="#f8f9fa"/><rect x="4" y="12" width="2" height="2" fill="#3b2416"/><rect x="9" y="12" width="2" height="2" fill="#3b2416"/>`),
    'spawn:fox': svg(`<rect x="2" y="8" width="3" height="3" fill="#ffffff"/><rect x="4" y="6" width="8" height="5" fill="#f48c06"/><rect x="9" y="4" width="4" height="4" fill="#f48c06"/><rect x="12" y="5" width="1" height="1" fill="#18120e"/>`),
    'spawn:rabbit': svg(`<rect x="4" y="8" width="8" height="5" fill="#f8f9fa"/><rect x="6" y="3" width="2" height="5" fill="#f8f9fa"/><rect x="9" y="3" width="2" height="5" fill="#f8f9fa"/><rect x="10" y="9" width="1" height="1" fill="#ff8fab"/>`),
    'spawn:penguin': svg(`<rect x="5" y="3" width="6" height="10" fill="#1b263b"/><rect x="6" y="6" width="4" height="6" fill="#f8f9fa"/><rect x="10" y="5" width="2" height="2" fill="#ff9f1c"/>`),
    'spawn:scorpion': svg(`<rect x="3" y="8" width="10" height="4" fill="#9c6644"/><rect x="2" y="3" width="2" height="5" fill="#ffd166"/><rect x="4" y="2" width="3" height="2" fill="#ffd166"/>`),
    'spawn:turtle': svg(`<rect x="3" y="6" width="9" height="5" fill="#2d6a4f"/><rect x="4" y="7" width="7" height="3" fill="#52b788"/><rect x="12" y="7" width="2" height="3" fill="#74c69d"/>`),
    'spawn:slime': svg(`<rect x="3" y="6" width="10" height="7" fill="#48bfe3"/><rect x="5" y="4" width="6" height="2" fill="#90e0ef"/><rect x="5" y="9" width="2" height="2" fill="#18120e"/><rect x="9" y="9" width="2" height="2" fill="#18120e"/>`),
    'spawn:unicorn': svg(`<rect x="3" y="7" width="9" height="5" fill="#f8f9fa"/><rect x="9" y="3" width="4" height="5" fill="#f8f9fa"/><rect x="11" y="1" width="2" height="3" fill="#ffd166"/><rect x="7" y="4" width="2" height="3" fill="#ff8fab"/>`),
    'spawn:ent': svg(`<rect x="4" y="6" width="8" height="8" fill="#5c4033"/><rect x="2" y="2" width="12" height="5" fill="#2d9b72"/><rect x="5" y="8" width="2" height="2" fill="#72efdd"/><rect x="9" y="8" width="2" height="2" fill="#72efdd"/>`),
    'spawn:griffin': svg(`<rect x="1" y="5" width="4" height="4" fill="#6f4e37"/><rect x="11" y="5" width="4" height="4" fill="#6f4e37"/><rect x="4" y="6" width="8" height="6" fill="#d4a373"/><rect x="6" y="3" width="4" height="4" fill="#f8f9fa"/>`),
    'spawn:yeti': svg(`<rect x="3" y="3" width="10" height="11" fill="#e9ecef"/><rect x="5" y="6" width="2" height="2" fill="#48bfe3"/><rect x="9" y="6" width="2" height="2" fill="#48bfe3"/>`),
    'spawn:direwolf': svg(`<rect x="2" y="6" width="11" height="6" fill="#2b2d42"/><rect x="10" y="4" width="4" height="4" fill="#161722"/><rect x="12" y="5" width="2" height="1" fill="#9b5de5"/>`),
    'spawn:wisp': svg(`<rect x="4" y="4" width="8" height="8" fill="#72efdd"/><rect x="6" y="6" width="4" height="4" fill="#fff3b0"/>`),
    'spawn:phoenix': svg(`<rect x="1" y="5" width="5" height="4" fill="#e63946"/><rect x="10" y="5" width="5" height="4" fill="#e63946"/><rect x="5" y="4" width="6" height="7" fill="#ff9f1c"/><rect x="6" y="2" width="4" height="3" fill="#ffd166"/>`),
    'spawn:kraken': svg(`<rect x="3" y="2" width="10" height="9" fill="#5a189a"/><rect x="2" y="11" width="3" height="3" fill="#3c096c"/><rect x="11" y="11" width="3" height="3" fill="#3c096c"/><rect x="5" y="6" width="2" height="2" fill="#ffd166"/><rect x="9" y="6" width="2" height="2" fill="#ffd166"/>`),
    'spawn:hydra': svg(`<rect x="2" y="7" width="12" height="6" fill="#1b5139"/><rect x="2" y="2" width="3" height="6" fill="#2d6a4f"/><rect x="6" y="1" width="4" height="7" fill="#2d6a4f"/><rect x="11" y="2" width="3" height="6" fill="#2d6a4f"/><rect x="7" y="2" width="2" height="2" fill="#80ed99"/>`),
    'spawn:frostwyrm': svg(`<rect x="1" y="4" width="4" height="5" fill="#0077b6"/><rect x="11" y="4" width="4" height="5" fill="#0077b6"/><rect x="4" y="5" width="8" height="7" fill="#48bfe3"/><rect x="6" y="7" width="4" height="4" fill="#caf0f8"/>`),
    crabzilla: svg(`<rect x="1" y="2" width="4" height="5" fill="#d00000"/><rect x="11" y="2" width="4" height="5" fill="#d00000"/><rect x="3" y="5" width="10" height="7" fill="#9b2226"/><rect x="4" y="6" width="8" height="5" fill="#ff595e"/><rect x="5" y="7" width="2" height="2" fill="#ffe066"/><rect x="9" y="7" width="2" height="2" fill="#ffe066"/><rect x="2" y="12" width="3" height="2" fill="#6a040f"/><rect x="11" y="12" width="3" height="2" fill="#6a040f"/>`),
    ufo: svg(`<rect x="5" y="3" width="6" height="3" fill="#72efdd"/><rect x="2" y="6" width="12" height="4" fill="#adb5bd"/><rect x="4" y="5" width="8" height="1" fill="#e9ecef"/><rect x="4" y="8" width="2" height="1" fill="#ffd166"/><rect x="7" y="8" width="2" height="1" fill="#ffd166"/><rect x="10" y="8" width="2" height="1" fill="#ffd166"/><rect x="6" y="10" width="4" height="5" fill="rgba(114,239,221,0.55)"/>`),
    event_war: svg(`<rect x="3" y="3" width="2" height="2" fill="#e9ecef"/><rect x="5" y="5" width="2" height="2" fill="#e9ecef"/><rect x="7" y="7" width="2" height="2" fill="#ffd166"/><rect x="9" y="5" width="2" height="2" fill="#e9ecef"/><rect x="11" y="3" width="2" height="2" fill="#e9ecef"/><rect x="5" y="9" width="2" height="2" fill="#8d5524"/><rect x="9" y="9" width="2" height="2" fill="#8d5524"/>`),
    event_peace: svg(`<rect x="4" y="5" width="8" height="6" fill="#52d198"/><rect x="6" y="3" width="4" height="10" fill="#b7e4c7"/>`),
    // New 6-Tab Icons (refined 3-layer sel-out)
    tab_flora: svg(`<rect x="7" y="9" width="2" height="6" fill="#143a24"/><rect x="3" y="5" width="10" height="5" rx="1" fill="#2d6a4f"/><rect x="4" y="5" width="8" height="3" fill="#52b788"/><rect x="5" y="2" width="6" height="4" rx="1" fill="#ca8a04"/><rect x="6" y="2" width="4" height="3" fill="#facc15"/><rect x="7" y="3" width="2" height="1" fill="#fef9c3"/>`),
    tab_realms: svg(`<rect x="2" y="10" width="12" height="4" rx="1" fill="#92600e"/><rect x="2" y="5" width="3" height="5" fill="#eab308"/><rect x="6" y="3" width="4" height="7" fill="#facc15"/><rect x="11" y="5" width="3" height="5" fill="#eab308"/><rect x="7" y="5" width="2" height="2" fill="#fef08a"/><rect x="6" y="10" width="4" height="2" fill="#ef4444"/>`),
    tab_myths: svg(`<rect x="1" y="5" width="4" height="5" fill="#7f1d1d"/><rect x="11" y="5" width="4" height="5" fill="#7f1d1d"/><rect x="4" y="4" width="8" height="8" rx="1" fill="#dc2626"/><rect x="5" y="1" width="2" height="3" fill="#facc15"/><rect x="9" y="1" width="2" height="3" fill="#facc15"/><rect x="5" y="6" width="2" height="2" fill="#fef9c3"/><rect x="9" y="6" width="2" height="2" fill="#fef9c3"/>`),
    // Paintable Resource Icons
    'res:gold': svg(`<rect x="3" y="6" width="10" height="7" fill="#5a3d10"/><rect x="4" y="5" width="8" height="6" fill="#ffd166"/><rect x="5" y="6" width="3" height="2" fill="#fff3b0"/>`),
    'res:iron': svg(`<rect x="3" y="6" width="10" height="7" fill="#252a30"/><rect x="4" y="5" width="8" height="6" fill="#adb5bd"/><rect x="5" y="6" width="3" height="2" fill="#e9ecef"/>`),
    'res:crystal': svg(`<rect x="5" y="2" width="6" height="12" fill="#134e5e"/><rect x="6" y="3" width="4" height="10" fill="#48bfe3"/><rect x="7" y="4" width="2" height="4" fill="#caf0f8"/>`),
    'res:berry': svg(`<rect x="2" y="6" width="12" height="7" fill="#1e5c35"/><rect x="4" y="7" width="3" height="3" fill="#e63946"/><rect x="9" y="8" width="3" height="3" fill="#e63946"/><rect x="7" y="5" width="2" height="2" fill="#ff7b7b"/>`),
    'res:herb': svg(`<rect x="7" y="8" width="2" height="6" fill="#1b4332"/><rect x="4" y="5" width="8" height="4" fill="#52b788"/><rect x="6" y="3" width="4" height="6" fill="#80ed99"/>`),
    'res:wheat': svg(`<rect x="3" y="9" width="10" height="5" fill="#7f5539"/><rect x="4" y="4" width="2" height="7" fill="#ffd166"/><rect x="7" y="3" width="2" height="8" fill="#ffd166"/><rect x="10" y="4" width="2" height="7" fill="#ffd166"/>`),
    // Diplomacy & Realm Powers
    peace: svg(`<rect x="3" y="5" width="10" height="6" fill="#e9ecef"/><rect x="5" y="3" width="6" height="10" fill="#52d198"/><rect x="7" y="6" width="2" height="4" fill="#b7e4c7"/>`),
    war: svg(`<rect x="3" y="3" width="2" height="2" fill="#f25f6a"/><rect x="5" y="5" width="2" height="2" fill="#e9ecef"/><rect x="7" y="7" width="2" height="2" fill="#ffd166"/><rect x="9" y="5" width="2" height="2" fill="#e9ecef"/><rect x="11" y="3" width="2" height="2" fill="#f25f6a"/><rect x="5" y="9" width="2" height="2" fill="#8d5524"/><rect x="9" y="9" width="2" height="2" fill="#8d5524"/>`),
    inspire: svg(`<rect x="5" y="2" width="6" height="6" fill="#72efdd"/><rect x="6" y="3" width="4" height="4" fill="#ffffff"/><rect x="6" y="8" width="4" height="4" fill="#ffd166"/><rect x="7" y="12" width="2" height="2" fill="#adb5bd"/>`),
    crown: svg(`<rect x="2" y="9" width="12" height="4" fill="#c5963e"/><rect x="3" y="5" width="2" height="4" fill="#ffd166"/><rect x="7" y="3" width="2" height="6" fill="#ffd166"/><rect x="11" y="5" width="2" height="4" fill="#ffd166"/><rect x="7" y="10" width="2" height="2" fill="#e63946"/>`),
    nuke: svg(`<rect x="4" y="2" width="8" height="4" fill="#fff3b0"/><rect x="2" y="4" width="12" height="4" fill="#ffd166"/><rect x="6" y="8" width="4" height="5" fill="#ff7b00"/><rect x="3" y="12" width="10" height="2" fill="#d9480f"/>`),
    trophy: svg(`<rect x="4" y="2" width="8" height="6" fill="#ffd166"/><rect x="2" y="3" width="2" height="3" fill="#e9c46a"/><rect x="12" y="3" width="2" height="3" fill="#e9c46a"/><rect x="6" y="8" width="4" height="3" fill="#c5963e"/><rect x="4" y="11" width="8" height="2" fill="#ffd166"/>`),
    hand: svg(`<rect x="6" y="2" width="2" height="6" fill="#f2cc8f"/><rect x="9" y="2" width="2" height="6" fill="#f2cc8f"/><rect x="3" y="5" width="2" height="5" fill="#f2cc8f"/><rect x="12" y="4" width="2" height="5" fill="#f2cc8f"/><rect x="4" y="7" width="9" height="6" fill="#f2cc8f"/><rect x="5" y="12" width="7" height="2" fill="#d4a373"/>`),
    target: svg(`<rect x="4" y="3" width="8" height="2" fill="#ffd166"/><rect x="4" y="11" width="8" height="2" fill="#ffd166"/><rect x="3" y="4" width="2" height="8" fill="#ffd166"/><rect x="11" y="4" width="2" height="8" fill="#ffd166"/><rect x="7" y="1" width="2" height="3" fill="#f25f6a"/><rect x="7" y="12" width="2" height="3" fill="#f25f6a"/><rect x="1" y="7" width="3" height="2" fill="#f25f6a"/><rect x="12" y="7" width="3" height="2" fill="#f25f6a"/><rect x="7" y="7" width="2" height="2" fill="#ffffff"/>`),
});

const urls = new Map();

/** Data URL of the 32px icon (browser only), cached per id; null without a DOM or a compiled icon. */
export function iconDataUrl(id) {
    if (typeof document === 'undefined') return null;
    if (urls.has(id)) return urls.get(id);
    const px = compileIcon(id);
    const url = px ? toCanvas(px).toDataURL() : null;
    urls.set(id, url);
    return url;
}

export function getIcon(name) {
    const url = iconDataUrl(name);
    if (url) return `<img class="px-icon" src="${url}" alt="" draggable="false">`;
    return ICONS[name] || ICONS.inspect;
}

/**
 * Event feed: every 'event.*' i18n key -> the icon id shown beside its popup. Twelve event_* groups
 * are authored for the feed; the rest reuse the matching tool / HUD / spawn icon.
 */
export const EVENT_ICON_GROUPS = Object.freeze({
    // conflict
    'event.war': 'event_war',
    'event.coup': 'event_war',
    'event.conquest': 'event_war',
    'event.peaceRejected': 'event_war',
    'event.mobilize': 'war',
    'event.warForLand': 'war',
    'event.warForGold': 'war',
    'event.warForOre': 'war',
    'event.warForHarbour': 'war',
    'event.warRevenge': 'event_war',
    'event.warOpportunity': 'war',
    'event.tributeDefault': 'event_war',
    'event.tacticLaunch': 'war',
    'event.defenseDoctrine': 'laws',
    'event.rebellion': 'event_raid',
    'event.uprising': 'event_raid',
    'event.callToArms': 'war',
    'event.betrayal': 'event_war',
    'event.independenceWar': 'event_war',
    'event.raidLaunch': 'event_raid',
    'event.raidHome': 'event_raid',
    'event.navalAssault': 'event_naval',
    'event.monsterDefense': 'event_monster',
    'event.annexed': 'map_realms',
    'event.governor': 'map_realms',
    // peace & diplomacy
    'event.peace': 'event_peace',
    'event.peaceWhite': 'event_peace',
    'event.peaceTribute': 'event_peace',
    'event.peaceTributeYearly': 'event_peace',
    'event.peaceCession': 'map_realms',
    'event.capitulation': 'event_peace',
    'event.feudEnded': 'event_diplomacy',
    'event.crisisPact': 'event_diplomacy',
    'event.confederation': 'event_diplomacy',
    'event.royalMarriage': 'event_diplomacy',
    'event.treatyNap': 'event_peace',
    'event.treatyAlliance': 'event_diplomacy',
    'event.vassalOath': 'crown',
    'event.treatyRefused': 'event_diplomacy',
    'event.treatyExpired': 'event_diplomacy',
    'event.allianceLapsed': 'event_diplomacy',
    'event.dynasticClaim': 'crown',
    'event.aidShipment': 'event_diplomacy',
    // rulers
    'event.blessed': 'tab_blessings',
    'event.succession': 'crown',
    'event.goldenRuler': 'crown',
    'event.weakRuler': 'crown',
    'event.government': 'crown',
    'event.reform': 'crown',
    'event.rulerDied': 'event_death',
    'event.stateFuneral': 'event_death',
    // trade & economy
    'event.trade': 'event_trade',
    'event.caravan': 'event_trade',
    'event.marketDay': 'event_trade',
    'event.tribute': 'event_trade',
    'event.tributePaid': 'event_trade',
    'event.oreVein': 'res:iron',
    'event.ranchHarvest': 'res:wheat',
    'event.huntSuccess': 'spawn:deer',
    'event.breeding': 'spawn:sheep',
    // people & settlements
    'event.birth': 'event_birth',
    'event.marriage': 'event_festival',
    'event.festival': 'event_festival',
    'event.village': 'village',
    'event.colonize': 'village',
    'event.homeland': 'village',
    'event.alliedBuild': 'village',
    'event.exodus': 'event_disaster',
    // civ-intel T6: citizens' minds
    'event.emigration': 'village',
    'event.protest': 'laws',
    'event.goalMaster': 'event_tech',
    'event.goalRelic': 'event_relic',
    'event.goalColony': 'village',
    'event.goalNoble': 'event_diplomacy',
    'event.goalThrone': 'event_diplomacy',
    'event.goalAvenged': 'event_war',
    'event.goalExplorer': 'target',
    'event.ruin': 'event_disaster',
    // sea
    'event.boats': 'event_naval',
    'event.expedition': 'event_naval',
    'event.shipwreck': 'event_naval',
    'event.canal': 'event_naval',
    // knowledge & relics
    'event.tech': 'event_tech',
    'event.age': 'event_tech',
    'event.relic': 'event_relic',
    'event.relicInherit': 'event_relic',
    // world & nature
    'event.seasonCycle': 'map_seasons',
    'event.groveSinging': 'event_nature',
    'event.replant': 'event_nature',
    'event.mountainPass': 'mountain',
    'event.scoutReport': 'target',
    // cataclysms & visitors
    'event.nuke': 'nuke',
    'event.phoenixRebirth': 'spawn:phoenix',
    'event.crabzilla': 'crabzilla',
    'event.ufo': 'ufo',
});

/** Icon markup for an event-feed entry (unknown keys get the blessings star). */
export function eventIcon(textKey) {
    return getIcon(EVENT_ICON_GROUPS[textKey] ?? 'tab_blessings');
}
