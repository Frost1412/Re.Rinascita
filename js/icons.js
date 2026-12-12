/**
 * Bespoke hand-crafted 16x16 pixel-art SVG icon library for RE.Rinascita.
 * Replaces generic system emojis with crisp, cohesive, dark-outlined pixel icons
 * designed specifically for our sunlit fantasy god simulator palette.
 */

const svg = (body) =>
    `<svg class="px-icon" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${body}</svg>`;

export const ICONS = Object.freeze({
    // UI Tabs
    tab_terrain: svg(`
        <rect x="1" y="10" width="14" height="5" fill="#18120e"/>
        <rect x="2" y="11" width="12" height="3" fill="#49a16f"/>
        <rect x="4" y="6" width="8" height="5" fill="#18120e"/>
        <rect x="5" y="7" width="6" height="4" fill="#737d88"/>
        <rect x="6" y="4" width="4" height="3" fill="#18120e"/>
        <rect x="7" y="5" width="2" height="2" fill="#edf3f8"/>
    `),
    tab_life: svg(`
        <rect x="5" y="2" width="6" height="6" fill="#18120e"/>
        <rect x="6" y="3" width="4" height="4" fill="#f2cc8f"/>
        <rect x="6" y="2" width="4" height="2" fill="#6f4e37"/>
        <rect x="4" y="8" width="8" height="6" fill="#18120e"/>
        <rect x="5" y="9" width="6" height="4" fill="#3a86ff"/>
        <rect x="6" y="10" width="4" height="1" fill="#ffd166"/>
    `),
    tab_disasters: svg(`
        <rect x="7" y="1" width="6" height="4" fill="#ff7b00"/>
        <rect x="9" y="2" width="3" height="2" fill="#ffd43b"/>
        <rect x="4" y="4" width="6" height="6" fill="#18120e"/>
        <rect x="5" y="5" width="4" height="4" fill="#d9480f"/>
        <rect x="2" y="9" width="6" height="6" fill="#18120e"/>
        <rect x="3" y="10" width="4" height="4" fill="#ff7b00"/>
        <rect x="4" y="11" width="2" height="2" fill="#fff3b0"/>
    `),
    tab_blessings: svg(`
        <rect x="7" y="1" width="2" height="14" fill="#ffd166"/>
        <rect x="1" y="7" width="14" height="2" fill="#ffd166"/>
        <rect x="6" y="6" width="4" height="4" fill="#fff3b0"/>
        <rect x="3" y="3" width="2" height="2" fill="#90e0ef"/>
        <rect x="11" y="11" width="2" height="2" fill="#90e0ef"/>
    `),

    // Top Bar Utilities
    save: svg(`
        <rect x="2" y="2" width="12" height="12" fill="#18120e"/>
        <rect x="3" y="3" width="10" height="10" fill="#3a86ff"/>
        <rect x="4" y="3" width="7" height="4" fill="#e9ecef"/>
        <rect x="8" y="4" width="2" height="2" fill="#18120e"/>
        <rect x="4" y="9" width="8" height="4" fill="#1d3557"/>
    `),
    load: svg(`
        <rect x="1" y="4" width="6" height="2" fill="#c5963e"/>
        <rect x="1" y="5" width="14" height="9" fill="#18120e"/>
        <rect x="2" y="6" width="12" height="7" fill="#e9c46a"/>
        <rect x="2" y="8" width="12" height="5" fill="#d4a34a"/>
    `),
    export: svg(`
        <rect x="6" y="2" width="4" height="6" fill="#72efdd"/>
        <rect x="4" y="7" width="8" height="2" fill="#72efdd"/>
        <rect x="6" y="9" width="4" height="2" fill="#72efdd"/>
        <rect x="2" y="12" width="12" height="2" fill="#e9ecef"/>
    `),
    import: svg(`
        <rect x="6" y="6" width="4" height="6" fill="#ffd166"/>
        <rect x="4" y="5" width="8" height="2" fill="#ffd166"/>
        <rect x="6" y="3" width="4" height="2" fill="#ffd166"/>
        <rect x="2" y="12" width="12" height="2" fill="#e9ecef"/>
    `),
    history: svg(`
        <rect x="3" y="2" width="10" height="12" fill="#18120e"/>
        <rect x="4" y="3" width="8" height="10" fill="#f4ead2"/>
        <rect x="5" y="5" width="6" height="1" fill="#8d5524"/>
        <rect x="5" y="8" width="6" height="1" fill="#8d5524"/>
        <rect x="5" y="11" width="4" height="1" fill="#8d5524"/>
    `),
    laws: svg(`
        <rect x="6" y="1" width="4" height="14" fill="#c5ccd3"/>
        <rect x="1" y="6" width="14" height="4" fill="#c5ccd3"/>
        <rect x="3" y="3" width="10" height="10" fill="#9aa3ad"/>
        <rect x="6" y="6" width="4" height="4" fill="#18120e"/>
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

    // Tools
    raise: svg(`<rect x="7" y="2" width="2" height="10" fill="#e9ecef"/><rect x="5" y="4" width="6" height="2" fill="#e9ecef"/><rect x="3" y="6" width="10" height="2" fill="#e9ecef"/><rect x="2" y="12" width="12" height="2" fill="#737d88"/>`),
    lower: svg(`<rect x="2" y="2" width="12" height="2" fill="#2a8ab5"/><rect x="7" y="4" width="2" height="9" fill="#e9ecef"/><rect x="5" y="9" width="6" height="2" fill="#e9ecef"/><rect x="3" y="7" width="10" height="2" fill="#e9ecef"/>`),
    sand: svg(`<rect x="1" y="6" width="14" height="8" fill="#18120e"/><rect x="2" y="7" width="12" height="6" fill="#e6c467"/><rect x="4" y="8" width="6" height="2" fill="#f5dfa0"/><rect x="9" y="10" width="2" height="2" fill="#c49642"/>`),
    grass: svg(`<rect x="1" y="7" width="14" height="7" fill="#18120e"/><rect x="2" y="8" width="12" height="5" fill="#449e63"/><rect x="4" y="5" width="2" height="4" fill="#62bd71"/><rect x="8" y="4" width="2" height="5" fill="#7cd98e"/><rect x="11" y="6" width="2" height="3" fill="#62bd71"/>`),
    forest: svg(`<rect x="7" y="10" width="2" height="4" fill="#5c3d28"/><rect x="2" y="7" width="12" height="4" fill="#1b5139"/><rect x="4" y="4" width="8" height="4" fill="#2d7352"/><rect x="6" y="1" width="4" height="4" fill="#58c283"/>`),
    mountain: svg(`<rect x="1" y="9" width="14" height="5" fill="#474f58"/><rect x="3" y="6" width="10" height="5" fill="#737d88"/><rect x="5" y="3" width="6" height="4" fill="#a0a9b2"/><rect x="6" y="2" width="4" height="2" fill="#f4f8fc"/>`),
    snow: svg(`<rect x="7" y="1" width="2" height="14" fill="#b4cfe3"/><rect x="1" y="7" width="14" height="2" fill="#b4cfe3"/><rect x="3" y="3" width="10" height="10" fill="none"/><rect x="4" y="4" width="2" height="2" fill="#ffffff"/><rect x="10" y="4" width="2" height="2" fill="#ffffff"/><rect x="4" y="10" width="2" height="2" fill="#ffffff"/><rect x="10" y="10" width="2" height="2" fill="#ffffff"/>`),
    lava: svg(`<rect x="1" y="5" width="14" height="9" fill="#541205"/><rect x="2" y="6" width="12" height="7" fill="#d9480f"/><rect x="4" y="7" width="8" height="4" fill="#ff7b00"/><rect x="6" y="8" width="4" height="2" fill="#ffe066"/>`),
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
    // New 6-Tab Icons
    tab_flora: svg(`<rect x="7" y="9" width="2" height="6" fill="#2d6a4f"/><rect x="3" y="5" width="10" height="5" fill="#40916c"/><rect x="5" y="2" width="6" height="4" fill="#ffd166"/><rect x="7" y="3" width="2" height="2" fill="#fff3b0"/>`),
    tab_realms: svg(`<rect x="2" y="9" width="12" height="4" fill="#d4a34a"/><rect x="3" y="5" width="2" height="4" fill="#ffd166"/><rect x="7" y="3" width="2" height="6" fill="#ffd166"/><rect x="11" y="5" width="2" height="4" fill="#ffd166"/><rect x="6" y="10" width="4" height="2" fill="#e63946"/>`),
    tab_myths: svg(`<rect x="1" y="5" width="4" height="4" fill="#9b2226"/><rect x="11" y="5" width="4" height="4" fill="#9b2226"/><rect x="4" y="4" width="8" height="8" fill="#d00000"/><rect x="5" y="2" width="2" height="2" fill="#ffd166"/><rect x="9" y="2" width="2" height="2" fill="#ffd166"/><rect x="6" y="6" width="4" height="2" fill="#fff3b0"/>`),
    // New Terrain Tiles
    deep_water: svg(`<rect x="1" y="3" width="14" height="11" fill="#0f2838"/><rect x="2" y="5" width="12" height="2" fill="#1b4259"/><rect x="4" y="9" width="8" height="2" fill="#24668c"/>`),
    shallow_water: svg(`<rect x="1" y="3" width="14" height="11" fill="#206c94"/><rect x="2" y="5" width="12" height="2" fill="#4cc9f0"/><rect x="5" y="9" width="6" height="2" fill="#b4e4f7"/>`),
    ash: svg(`<rect x="1" y="5" width="14" height="9" fill="#3d3738"/><rect x="3" y="7" width="6" height="2" fill="#241f20"/><rect x="9" y="9" width="2" height="2" fill="#f45b20"/>`),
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

export function getIcon(name) {
    return ICONS[name] || ICONS.inspect;
}
