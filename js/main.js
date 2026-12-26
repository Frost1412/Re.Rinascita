/**
 * Application entry point for RE.Rinascita:
 * Wires clean WorldBox-inspired floating HUD, World Laws modal, History Chronicle,
 * Entity/Village/Tile Inspector (with Traits, Roles & Leveling), trilingual i18n
 * (VI / EN / IT), visual dot brush selector, Lo-Fi BGM & SFX, and Save/Load/Export.
 */

import { CONFIG, PALETTE, TOOLS, WORLD_PRESETS } from './config.js';
import { Engine } from './engine.js?v=36.1';
import { SaveManager } from './saveManager.js?v=33.0';
import { I18n } from './i18n.js?v=34.0';
import { TRAIT_DEFS, ALL_EDITABLE_TRAITS, PERSONALITY_DEFS } from './race.js';
import { getIcon, eventIcon } from './icons.js?v=11.0';
import { mountTitleScreen } from './title/titleScreen.js?v=34.0';
import { MAX_TECH_TIER, getTechName } from './techTree.js';
import { rlBadgeFor, rlTelemetry } from './rlBrain.js';
import { councilFavours, CTX_WAR } from './council.js';
import { TICKS_PER_YEAR } from './world.js?v=34.0';

/** A stock as shown in the inspector: whole units (tribute and plunder move fractions). */
const whole = (n) => Math.floor((n || 0) + 1e-6);

const TAB_CATEGORIES = Object.freeze({
    genesis: ['genesis'],
    flora: ['flora'],
    realms: ['realms'],
    fauna: ['fauna'],
    myths: ['myths'],
    cataclysm: ['cataclysm'],
});

function toolBelongsToTab(tool, tabId) {
    return TAB_CATEGORIES[tabId]?.includes(tool.category) ?? false;
}

/**
 * Visual groups inside each dock tab (separators are drawn between groups).
 * Tools keep their config order inside a group; unlisted tools fall into the last group.
 */
const TOOL_GROUPS = Object.freeze({
    genesis: [['raise', 'lower'], ['deep_water', 'shallow_water', 'sand', 'grass', 'forest', 'mountain', 'snow'], ['lava', 'ash']],
    flora: [['res:gold', 'res:iron', 'res:crystal'], ['res:berry', 'res:herb', 'res:wheat'], ['rain', 'heal']],
    realms: [['inspect'], ['peace', 'war', 'inspire', 'crown'], ['eraser']],
    fauna: [
        ['spawn:human', 'spawn:elf', 'spawn:dwarf', 'spawn:orc'],
        ['spawn:sheep', 'spawn:chicken', 'spawn:deer', 'spawn:rabbit', 'spawn:turtle', 'spawn:penguin'],
        ['spawn:crab', 'spawn:bear', 'spawn:wolf', 'spawn:boar', 'spawn:fox', 'spawn:scorpion', 'spawn:slime'],
    ],
    myths: [
        ['spawn:skeleton', 'spawn:zombie', 'spawn:demon'],
        ['spawn:golem', 'spawn:unicorn', 'spawn:ent', 'spawn:griffin', 'spawn:wisp', 'spawn:phoenix'],
        ['spawn:dragon', 'spawn:yeti', 'spawn:direwolf', 'spawn:kraken', 'spawn:hydra', 'spawn:frostwyrm', 'crabzilla', 'ufo'],
    ],
    cataclysm: [['fire', 'lightning', 'meteor', 'earthquake', 'tnt'], ['acid', 'plague'], ['nuke']],
});

/** Tools of a tab as ordered groups: [[tool, ...], ...]. */
function groupedToolsForTab(tabId) {
    const tools = TOOLS.filter((tool) => toolBelongsToTab(tool, tabId));
    const groups = TOOL_GROUPS[tabId] ?? [];
    const groupOf = (id) => {
        const i = groups.findIndex((g) => g.includes(id));
        return i === -1 ? groups.length : i;
    };
    const buckets = [];
    tools.forEach((tool) => {
        const g = groupOf(tool.id);
        (buckets[g] ??= []).push(tool);
    });
    return buckets.filter((b) => b && b.length);
}

const LAW_KEYS = ['diplomacy', 'hunger', 'aging', 'fireSpread', 'expansion', 'plagueSpread', 'bloodEffects', 'fastEvolution'];

function init() {
    const i18n = new I18n();
    const t = (key) => i18n.t(key);

    const canvas = document.getElementById('worldCanvas');
    const elFps = document.getElementById('statFps');
    const elYear = document.getElementById('statYear');
    const elZoom = document.getElementById('statZoom');
    const elCoords = document.getElementById('statCoords');
    const elBiome = document.getElementById('statBiome');
    const elSeed = document.getElementById('statSeed');
    const elPop = document.getElementById('statPop');
    const elVillages = document.getElementById('statVillages');
    const elFires = document.getElementById('statFires');
    const elFiresWrap = document.getElementById('statFiresWrap');
    const elAgeIcon = document.getElementById('statAgeIcon');
    const elAgeName = document.getElementById('statAgeName');
    const elAgeBadge = document.getElementById('statAgeBadge');
    const elPopHuman = document.getElementById('popHuman');
    const elPopElf = document.getElementById('popElf');
    const elPopDwarf = document.getElementById('popDwarf');
    const elPopOrc = document.getElementById('popOrc');
    const elToast = document.getElementById('hudToast');
    const eventFeed = document.getElementById('eventFeed');

    // Hydrate all static [data-icon] placeholders with bespoke 16x16 pixel-art SVGs
    document.querySelectorAll('[data-icon]').forEach((el) => {
        el.innerHTML = getIcon(el.dataset.icon);
    });

    // Live Right-Side Event Feed Popup queue
    let lastEventCount = 0;
    let lastEventTopKey = '';
    const eventVariantFor = (textKey) => {
        if (
            textKey === 'event.war' ||
            textKey.startsWith('event.warFor') || textKey === 'event.warRevenge' || textKey === 'event.warOpportunity' ||
            textKey === 'event.coup' ||
            textKey === 'event.rebellion' ||
            textKey === 'event.uprising' ||
            textKey === 'event.betrayal' ||
            textKey === 'event.independenceWar' ||
            textKey === 'event.conquest' ||
            textKey === 'event.rulerDied' ||
            textKey === 'event.weakRuler' ||
            textKey === 'event.crabzilla' ||
            textKey === 'event.nuke'
        ) return 'war';
        if (
            textKey === 'event.peace' ||
            textKey.startsWith('event.peace') && textKey !== 'event.peaceRejected' ||
            textKey === 'event.feudEnded' ||
            textKey === 'event.blessed' ||
            textKey === 'event.goldenRuler' ||
            textKey === 'event.succession' ||
            textKey === 'event.festival' ||
            textKey === 'event.groveSinging' ||
            textKey === 'event.replant' ||
            textKey === 'event.breeding' ||
            textKey === 'event.trade' ||
            textKey === 'event.phoenixRebirth'
        ) return 'peace';
        if (textKey === 'event.ufo' || textKey === 'event.tech' || textKey === 'event.boats' || textKey === 'event.age' || textKey === 'event.oreVein' || textKey === 'event.scoutReport') return 'ufo';
        return '';
    };

    const pushEventPopup = (iconHtml, year, title, detail, variant = '') => {
        const card = document.createElement('div');
        card.className = `event-toast${variant ? ` is-${variant}` : ''}`;
        card.innerHTML = `
            <span class="event-toast-icon">${iconHtml}</span>
            <span class="event-toast-copy">
                <span class="event-toast-head"><span class="event-toast-year">Y${year}</span> ${title}</span>
                ${detail ? `<span class="event-toast-detail">${detail}</span>` : ''}
            </span>
            <span class="event-toast-bar"></span>
        `;
        eventFeed.prepend(card);
        while (eventFeed.children.length > 5) {
            eventFeed.lastElementChild.remove();
        }
        setTimeout(() => card.classList.add('is-fading'), 5200);
        setTimeout(() => card.remove(), 5700);
    };

    const lblYear = document.getElementById('lblYear');
    const lblBrush = document.getElementById('lblBrush');
    const lblInspectorTitle = document.getElementById('lblInspectorTitle');
    const lblLawsTitle = document.getElementById('lblLawsTitle');
    const lblHistoryTitle = document.getElementById('lblHistoryTitle');
    const lblRankingTitle = document.getElementById('lblRankingTitle');

    const speedButtons = document.querySelectorAll('[data-speed]');
    const tabButtons = document.querySelectorAll('.dock-tab');
    const langButtons = document.querySelectorAll('[data-lang]');

    const btnGrid = document.getElementById('btnGrid');
    const btnZones = document.getElementById('btnZones');
    const btnFit = document.getElementById('btnFit');
    const btnSound = document.getElementById('btnSound');
    const btnMusic = document.getElementById('btnMusic');
    const btnLaws = document.getElementById('btnLaws');
    const btnHistory = document.getElementById('btnHistory');
    const btnRanking = document.getElementById('btnRanking');
    const btnPan = document.getElementById('btnPan');
    const btnTarget = document.getElementById('btnTarget');
    const btnFollow = document.getElementById('btnFollow');
    const btnCloseLaws = document.getElementById('btnCloseLaws');
    const btnCloseHistory = document.getElementById('btnCloseHistory');
    const btnCloseRanking = document.getElementById('btnCloseRanking');
    const lawsModal = document.getElementById('lawsModal');
    const historyModal = document.getElementById('historyModal');
    const rankingModal = document.getElementById('rankingModal');
    const lawsGrid = document.getElementById('lawsGrid');
    const historyList = document.getElementById('historyList');
    const rankingList = document.getElementById('rankingList');

    const btnNewWorld = document.getElementById('btnNewWorld');
    const btnClearAll = document.getElementById('btnClearAll');
    const btnSave = document.getElementById('btnSave');
    const btnLoad = document.getElementById('btnLoad');
    const btnExport = document.getElementById('btnExport');
    const btnImport = document.getElementById('btnImport');
    const fileImport = document.getElementById('fileImport');
    const presetSelect = document.getElementById('presetSelect');
    const toolDock = document.getElementById('toolDock');
    const toolScroll = document.getElementById('toolScroll');
    const brushRow = document.getElementById('brushRow');
    const dockModes = document.getElementById('dockModes');
    const lblMenu = document.getElementById('lblMenu');
    const lblMenuSave = document.getElementById('lblMenuSave');
    const lblMenuLoad = document.getElementById('lblMenuLoad');
    const lblMenuExport = document.getElementById('lblMenuExport');
    const lblMenuImport = document.getElementById('lblMenuImport');
    const lblMenuLaws = document.getElementById('lblMenuLaws');
    const lblMenuCodex = document.getElementById('lblMenuCodex');
    const lblMenuSfx = document.getElementById('lblMenuSfx');
    const lblMenuBgm = document.getElementById('lblMenuBgm');
    const btnFlashMode = document.getElementById('btnFlashMode');
    const lblMenuFlashes = document.getElementById('lblMenuFlashes');
    const lblMenuLang = document.getElementById('lblMenuLang');
    const lblHelpTitle = document.getElementById('lblHelpTitle');
    const btnCloseHelp = document.getElementById('btnCloseHelp');
    const helpBody = document.getElementById('helpBody');
    /** Every hotkey wired in js/input.js and below, grouped for the ? sheet. */
    const HOTKEY_SHEET = [
        ['hud.help.groupWorld', [
            [['hud.mouse.lmb'], 'hud.key.useTool'],
            [['hud.mouse.rmb'], 'hud.key.pan'],
            [['hud.mouse.wheel'], 'hud.key.zoom'],
            [['W A S D', '← ↑ ↓ →'], 'hud.key.move'],
            [['R'], 'hud.key.reset'],
            [['G'], 'hud.key.grid'],
            [['P'], 'hud.key.pause'],
            [['1', '2', '3'], 'hud.key.speed'],
        ]],
        ['hud.help.groupTools', [
            [['H'], 'hud.key.panMode'],
            [['I'], 'hud.key.inspect'],
            [['[', ']'], 'hud.key.brush'],
        ]],
        ['hud.help.groupApp', [
            [['M'], 'hud.key.sfx'],
            [['B'], 'hud.key.bgm'],
            [['F'], 'hud.key.photo'],
            [['?'], 'hud.key.help'],
            [['Esc'], 'hud.key.esc'],
        ]],
    ];
    const escHtml = (str) => String(str).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const renderHelpSheet = () => {
        helpBody.innerHTML = HOTKEY_SHEET.map(([groupKey, rows]) => `
            <section class="help-group">
                <h3 class="help-group-title">${escHtml(t(groupKey))}</h3>
                <dl class="help-list">${rows.map(([keys, descKey]) => `
                    <div class="help-row"><dt>${keys.map((k) => `<kbd>${escHtml(k.startsWith('hud.') ? t(k) : k)}</kbd>`).join('')}</dt><dd>${escHtml(t(descKey))}</dd></div>`).join('')}
                </dl>
            </section>`).join('');
    };
    const brushGroup = document.getElementById('brushGroup');
    const inspectorCard = document.getElementById('inspectorCard');
    const inspectorBody = document.getElementById('inspectorBody');
    const btnCloseInspector = document.getElementById('btnCloseInspector');
    const minimapCanvas = document.getElementById('minimapCanvas');
    const minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d', { alpha: false }) : null;
    if (minimapCtx) minimapCtx.imageSmoothingEnabled = false;
    const minimapLayerBtns = document.querySelectorAll('.mini-layer');
    let minimapLayer = 'terrain';
    const techModal = document.getElementById('techModal');
    const techBody = document.getElementById('techBody');
    const lblTechTitle = document.getElementById('lblTechTitle');
    const btnCloseTech = document.getElementById('btnCloseTech');
    if (btnCloseTech) {
        btnCloseTech.addEventListener('click', () => techModal.classList.add('is-hidden'));
    }
    const btnCodex = document.getElementById('btnCodex');
    const codexModal = document.getElementById('codexModal');
    const codexBody = document.getElementById('codexBody');
    const lblCodexTitle = document.getElementById('lblCodexTitle');
    const btnCloseCodex = document.getElementById('btnCloseCodex');
    const renderCodex = () => {
        if (!codexBody) return;
        lblCodexTitle.textContent = `📖 ${t('codex.title')}`;
        const lang = i18n.lang;
        const lore = lang === 'vi'
            ? [
                ['🧑 Human — Solis', 'Quân chủ lập hiến & thương hội. Dễ ký hiệp ước với Dwarf/Elf. Tái tạo rừng bằng lâm nghiệp.'],
                ['🧝 Elf — Seluna', 'Nghị viện trưởng lão. Tôn trọng thiên nhiên, cấm kỵ chặt trụi rừng, dùng Khúc Ca Rừng Xanh hồi sinh đất cháy.'],
                ['⚒ Dwarf — Kragor', 'Liên minh lò rèn cổ ngữ. Giữ chữ tín, kết tinh lại mạch sắt/vàng và trồng nấm hang động.'],
                ['👹 Orc — Gorgath', 'Luật lưỡi rìu: mạnh nhất làm vua, dễ đảo chính nếu vua yếu. Phối giống đàn thú khi thiếu thịt.'],
                ['✨ 16 Tính Cách', 'Mỗi cư dân có 1 tính cách riêng (Chăm chỉ, Hiếu học, Dũng cảm, Nhút nhát, Tham quyền, Lôi cuốn, Cuồng chiến, Huyền bí...) tác động trực tiếp đến AI, sát thương và chính trị.'],
            ]
            : lang === 'it'
            ? [
                ['🧑 Umani — Solis', 'Monarchia costituzionale e gilde mercantili. Alleati naturali dei Nani.'],
                ['🧝 Elfi — Seluna', 'Consiglio degli anziani. Proteggono le foreste con il Canto del Bosco.'],
                ['⚒ Nani — Kragor', 'Alleanza delle fucine runiche. Forgiano nuove vene di ferro e oro.'],
                ['👹 Orchi — Gorgath', 'Legge dell’ascia: il più forte governa; facili colpi di stato se il capo è debole.'],
                ['✨ 16 Personalità', 'Ogni cittadino ha una personalità unica che influenza IA, combattimento e politica.'],
            ]
            : [
                ['🧑 Human — Solis', 'Constitutional monarchy & trade guilds. Natural allies of Dwarves; replant forests via forestry.'],
                ['🧝 Elf — Seluna', 'Elder council. Protect forests via Grove Singing and never clear-cut living roots.'],
                ['⚒ Dwarf — Kragor', 'Rune-forge alliance. Crystallize new ore veins on mountains and farm cave mushrooms.'],
                ['👹 Orc — Gorgath', 'Law of the axe: strongest rules, high coup risk under weak leaders, breed livestock for meat.'],
                ['✨ 16 Personalities', 'Every citizen carries a distinct personality affecting AI behavior, combat, research, and politics.'],
            ];
        codexBody.innerHTML = lore.map(([title, desc]) =>
            `<div class="insp-section"><div class="insp-section-title">${title}</div><div style="font-size:11px;line-height:1.45;color:var(--text)">${desc}</div></div>`
        ).join('');
    };
    if (btnCodex && codexModal) {
        btnCodex.addEventListener('click', () => {
            engine.audio.playClick();
            const closed = codexModal.classList.toggle('is-hidden');
            btnCodex.classList.toggle('is-active', !closed);
            if (!closed) renderCodex();
        });
    }
    if (btnCloseCodex && codexModal) {
        btnCloseCodex.addEventListener('click', () => {
            codexModal.classList.add('is-hidden');
            btnCodex?.classList.remove('is-active');
        });
    }
    const openTechModal = (v) => {
        if (!v || !techModal) return;
        lblTechTitle.textContent = `📜 ${t('tech.title')} — ${v.name}`;
        techBody.innerHTML = Array.from({ length: MAX_TECH_TIER }, (_, i) => {
            const tier = i + 1;
            const done = tier <= v.techLevel;
            const cur = tier === v.techLevel;
            return `<div class="tech-tier-row${done ? ' is-done' : ''}${cur ? ' is-current' : ''}">
                <strong>T${tier}</strong>
                <span style="flex:1">${getTechName(v.race, tier, i18n.lang)}</span>
                <span style="opacity:.75">${done ? '✓' : '🔒'}</span>
            </div>`;
        }).join('');
        techModal.classList.remove('is-hidden');
    };
    let minimapImg = null;
    const _hexToRgb = (hex) => {
        const clean = (hex || '#132a38').replace('#', '');
        const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
        return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
    };
    const renderMinimap = () => {
        if (!minimapCtx || !minimapCanvas) return;
        const w = engine.world;
        const mw = minimapCanvas.width;
        const mh = minimapCanvas.height;
        if (!minimapImg || minimapImg.width !== mw || minimapImg.height !== mh) {
            minimapImg = minimapCtx.createImageData(mw, mh);
        }
        const data = minimapImg.data;
        const seasonCols = { spring: '#f2b8c6', summer: '#e9d87b', autumn: '#e08e45', winter: '#dcebf5' };
        let p = 0;
        for (let y = 0; y < mh; y++) {
            const ty = Math.min(w.height - 1, Math.floor((y / mh) * w.height));
            const row = w.tiles[ty];
            for (let x = 0; x < mw; x++) {
                const tx = Math.min(w.width - 1, Math.floor((x / mw) * w.width));
                const tile = row[tx];
                let hex = PALETTE[tile.type] || '#132a38';
                if (minimapLayer === 'realms' && tile.zoneOwner !== null) {
                    const v = engine.ai.villageMap.get(tile.zoneOwner);
                    if (v) hex = v.color;
                } else if (minimapLayer === 'seasons' && tile.isLand()) {
                    hex = seasonCols[w.getEffectiveSeason(tile)] || '#40916c';
                }
                const rgb = _hexToRgb(hex);
                data[p++] = rgb[0];
                data[p++] = rgb[1];
                data[p++] = rgb[2];
                data[p++] = 255;
            }
        }
        minimapCtx.putImageData(minimapImg, 0, 0);
        // Camera viewport rectangle
        const b = engine.camera.getVisibleBounds();
        const rx = (b.left / w.pixelWidth) * mw;
        const ry = (b.top / w.pixelHeight) * mh;
        const rw = ((b.right - b.left) / w.pixelWidth) * mw;
        const rh = ((b.bottom - b.top) / w.pixelHeight) * mh;
        minimapCtx.strokeStyle = '#ffd166';
        minimapCtx.lineWidth = 1.5;
        minimapCtx.strokeRect(rx, ry, Math.max(4, rw), Math.max(4, rh));
    };
    if (minimapCanvas) {
        const jumpMinimap = (ev) => {
            const rect = minimapCanvas.getBoundingClientRect();
            const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
            const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
            engine.followTarget = false;
            engine.camera.x = nx * engine.world.pixelWidth;
            engine.camera.y = ny * engine.world.pixelHeight;
            engine.camera.clamp();
            renderMinimap();
        };
        minimapCanvas.addEventListener('mousedown', (ev) => { jumpMinimap(ev); });
    }
    minimapLayerBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            minimapLayer = btn.dataset.layer;
            minimapLayerBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
            renderMinimap();
        });
    });

    const titleRoot = document.getElementById('titleScreen');
    /** Multi-act title screen (js/title/titleScreen.js); mounted near the end of init(). */
    let titleScreen = null;
    let toastTimer = null;
    const showToast = (msg) => {
        elToast.textContent = msg;
        elToast.classList.remove('is-hidden');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => elToast.classList.add('is-hidden'), 2200);
    };

    const updateSpeedUI = (speed) => {
        speedButtons.forEach((btn) => {
            btn.classList.toggle('is-active', Number(btn.dataset.speed) === speed);
        });
    };

    const renderLaws = () => {
        lawsGrid.innerHTML = '';
        for (const key of LAW_KEYS) {
            const on = Boolean(engine.world.laws[key]);
            const row = document.createElement('button');
            row.type = 'button';
            row.className = `law-toggle${on ? ' is-on' : ''}`;
            row.innerHTML = `<span>${t(`laws.${key}`)}</span><span class="law-switch"></span>`;
            row.addEventListener('click', () => {
                engine.world.laws[key] = !engine.world.laws[key];
                engine.audio.playClick();
                renderLaws();
            });
            lawsGrid.appendChild(row);
        }
    };

    const focusWorldTile = (tx, ty) => {
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
        if (engine.followTarget) {
            engine.followTarget = false;
            engine.onFollowChange?.(false);
        }
        engine.camera.zoom = Math.max(engine.camera.zoom, 1.8);
        engine.camera.x = (tx + 0.5) * engine.world.tileSize;
        engine.camera.y = (ty + 0.5) * engine.world.tileSize;
        engine.camera.clamp();
    };

    const formatEventPayload = (ev) => {
        const raw = ev?.payload;
        if (!raw) return '';
        if (ev.textKey === 'event.age') return t(`age.${raw}`);
        if (ev.textKey === 'event.seasonCycle' && typeof raw === 'string' && raw.startsWith('#')) {
            const idx = (parseInt(raw.slice(1), 10) - 1) & 3;
            return t(`season.${SEASON_IDS[idx] || 'spring'}`);
        }
        if (typeof raw === 'string' && (ev.textKey === 'event.defenseDoctrine' || ev.textKey === 'event.monsterDefense')) {
            const m = /^(.*:\s*)([a-z_]+)$/.exec(raw);
            if (m) {
                const tr = t(`defense.${m[2]}`);
                if (tr && tr !== `defense.${m[2]}`) return `${m[1]}${tr}`;
            }
        }
        if (typeof raw === 'string' && (ev.textKey === 'event.government' || ev.textKey === 'event.reform')) {
            const m = /^(.*:\s*)([a-z_]+)$/.exec(raw);
            if (m) {
                const tr = t(`gov.${m[2]}`);
                if (tr && tr !== `gov.${m[2]}`) return `${m[1]}${tr}`;
            }
        }
        return raw;
    };

    let lastRankingSig = '';
    const renderRanking = () => {
        const list = [...engine.ai.villages].sort(
            (a, b) => (b.techLevel - a.techLevel) || (b.techPoints - a.techPoints) || (b.population - a.population)
        );
        const sig = list.map((v) => `${v.id}:${v.techLevel}:${v.population}:${v.isAtWar() ? 1 : 0}:${v.isCapital ? 1 : 0}:${i18n.lang}`).join('|');
        if (sig === lastRankingSig) return;
        lastRankingSig = sig;
        if (list.length === 0) {
            rankingList.innerHTML = `<div class="history-empty">${t('ranking.empty')}</div>`;
            return;
        }
        rankingList.innerHTML = list
            .map((v, i) => {
                const status = v.isAtWar() ? t('status.war') : t('status.peace');
                return `<div class="history-item" data-rank-x="${v.centerX}" data-rank-y="${v.centerY}" style="gap:6px;align-items:center;cursor:pointer" title="${t('history.jumpHint')}">
                    <span class="history-year">#${i + 1}</span>
                    <span>${getIcon(`spawn:${v.race}`)}</span>
                    <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        <strong style="color:${v.color}">${v.isCapital ? '★ ' : ''}${v.name}</strong>
                    </span>
                    <span style="font-size:10px;opacity:.92;white-space:nowrap">T${v.techLevel} · ${v.population}</span>
                    <span style="font-size:10px;opacity:.82;white-space:nowrap">${status.split(' ')[0]}</span>
                </div>`;
            })
            .join('');
        rankingList.querySelectorAll('[data-rank-x]').forEach((row) => {
            row.addEventListener('click', () => {
                focusWorldTile(Number(row.dataset.rankX), Number(row.dataset.rankY));
            });
        });
    };

    const HISTORY_ICON_MAP = {
        village: '🏰',
        crown: '👑',
        skull: '☠',
        war: '⚔',
        season: '🍃',
        tech: '📜',
        disaster: '☄',
        peace: '☮',
        scout: '🧭',
        festival: '🎉',
        trade: '⚖',
    };

    const SEASON_IDS = ['spring', 'summer', 'autumn', 'winter'];
    const renderHistory = (events = engine.world.events) => {
        if (!events || events.length === 0) {
            historyList.innerHTML = `<div class="history-empty">${t('history.empty')}</div>`;
            return;
        }
        historyList.innerHTML = events
            .map((ev) => {
                const detail = formatEventPayload(ev);
                const icon = HISTORY_ICON_MAP[ev.icon] || ev.icon || '📜';
                const hasPos = typeof ev.x === 'number' && typeof ev.y === 'number';
                const attrs = hasPos ? ` data-ev-x="${ev.x}" data-ev-y="${ev.y}" style="cursor:pointer;gap:6px;display:flex;align-items:center"` : ` style="gap:6px;display:flex;align-items:center"`;
                return `<div class="history-item"${attrs} title="${hasPos ? t('history.jumpHint') : ''}"><span>${icon}</span><span class="history-year">Y${ev.year}</span><span style="flex:1;min-width:0">${t(ev.textKey)}${detail ? `: ${detail}` : ''}${hasPos ? ' 📍' : ''}</span></div>`;
            })
            .join('');
        historyList.querySelectorAll('[data-ev-x]').forEach((row) => {
            row.addEventListener('click', () => {
                focusWorldTile(Number(row.dataset.evX), Number(row.dataset.evY));
            });
        });
    };

    /** revo_v29 Cognitive Telemetry: the citizen's era mind, current macro-choice and its village's culture. */
    const renderRlTelemetry = (entity, village) => {
        const tm = rlTelemetry(entity, village);
        if (!tm) return '';
        const pct = (x) => `${Math.round(x * 100)}%`;
        const badge = rlBadgeFor(entity);
        const badgeRow = badge
            ? `<div class="insp-row"><span>${badge === 'lesson' ? '💡' : '✦'}</span><strong style="color:${badge === 'lesson' ? '#ffd166' : '#c77dff'}">${t(`rl.insight.${badge}`)}</strong></div>`
            : '';
        const box = (icon, label, value) => `<div class="char-stat-box" title="${label}"><span>${icon}</span><strong>${value}</strong></div>`;
        return `
            <div class="insp-section rl-telemetry">
                <div class="insp-section-title">🧠 ${t('rl.title')}</div>
                <div class="char-grid">
                    ${box('⏳', t('rl.mind'), `T${tm.era}`)}
                    ${box('🎲', 'ε', pct(tm.epsilon))}
                    ${box('👁', t('rl.vision'), tm.vision)}
                    ${box('🧬', t('rl.share'), pct(tm.share))}
                </div>
                <div class="insp-row"><span>${t('rl.action')}</span><strong>${tm.actionId ? t(`rl.act.${tm.actionId}`) : t('rl.none')}</strong></div>
                ${tm.actionId ? `<div class="insp-row"><span>${t('rl.source')}</span><strong title="${t('rl.decisions')}">${t(`rl.src.${tm.source}`)} · ${tm.decisions}</strong></div>` : ''}
                ${village ? `<div class="char-grid">
                    ${box('💀', t('rl.lessons'), tm.lessons)}
                    ${box('✊', t('rl.defiance'), tm.defiance)}
                    ${box('📚', t('rl.mastery'), `${(tm.mastery * 100).toFixed(1)}%`)}
                </div>` : ''}
                ${badgeRow}
            </div>`;
    };

    const renderInspector = (tile, entity = engine.inspectedEntity) => {
        if (!tile) {
            inspectorCard.classList.add('is-hidden');
            return;
        }
        const village = tile.zoneOwner !== null ? engine.ai.getVillage(tile.zoneOwner) : null;
        const building = engine.ai.getBuildingAt(tile.x, tile.y);
        const sections = [];

        let avatarEntity = null;
        if (entity && entity.isAlive()) {
            avatarEntity = entity;
            const entVillage = entity.villageId !== null ? engine.ai.getVillage(entity.villageId) : null;
            const stateLabel = t(`state.${entity.state}`);
            const status = entity.infected ? `${stateLabel} (${t('status.infected')})` : stateLabel;
            const traitHtml = entity.traits.length
                ? `<div class="trait-pills">${entity.traits.map((id) => `<span class="trait-pill">${TRAIT_DEFS[id]?.icon ?? ''} ${t(`trait.${id}`)}</span>`).join('')}</div>`
                : '';

            const hpPct = Math.max(0, Math.min(100, (entity.hp / Math.max(1, entity.maxHp)) * 100));
            const xpNeed = Math.max(1, entity.level * 25);
            const xpPct = Math.max(0, Math.min(100, (entity.xp / xpNeed) * 100));
            const hungerVal = Math.max(0, Math.min(100, Math.round(entity.hunger ?? 100)));
            const dmgVal = typeof entity.getDamage === 'function' ? entity.getDamage(engine.ai) : 0;
            const spdVal = typeof entity.getSpeed === 'function' ? entity.getSpeed(engine.ai).toFixed(2) : '0.00';

            sections.push(`
                <div class="char-sheet">
                    <div class="char-sheet-head">
                        <div class="char-avatar-wrap${entity.role === 'leader' ? ' is-leader' : ''}">
                            <canvas id="inspAvatar" width="48" height="48" class="char-avatar"></canvas>
                        </div>
                        <div class="char-identity">
                            <div class="char-name" style="display:flex;align-items:center;gap:6px">
                                <span>${entity.isFavorite ? '★ ' : ''}${entity.name}</span>
                                <button type="button" id="btnFavEntity" title="${t('insp.favorite')}" style="background:none;border:1px solid rgba(255,209,102,0.4);color:${entity.isFavorite ? '#ffd166' : '#aaa'};border-radius:4px;padding:0 4px;cursor:pointer;font-size:11px">★</button>
                                <button type="button" id="btnRenameEntity" title="${t('insp.rename')}" style="background:none;border:1px solid rgba(255,255,255,0.22);color:#ddd;border-radius:4px;padding:0 4px;cursor:pointer;font-size:10px">✎</button>
                            </div>
                            <div class="char-sub">${t(`race.${entity.race}`)}${entVillage ? ` · ${entVillage.name}` : ` · ${t('insp.wild')}`}</div>
                            <div class="char-badge-row">
                                <span class="char-lv-badge">Lv.${entity.level}</span>
                                <span class="char-role-badge">${entity.role === 'leader' ? '👑 ' : ''}${entity.isMilitia ? t('role.militia') : t(`role.${entity.role}`)}</span>
                                ${entity.unitClass && (entity.role === 'soldier' || entity.role === 'leader') ? `<span class="char-lv-badge">${t(`uclass.${entity.unitClass}`)}</span>` : ''}
                                ${entity.profession && entity.profession !== 'wild' ? `<span class="char-lv-badge">${t(`prof.${entity.profession}`)} Lv.${entity.skillLevel ?? 1}</span>` : ''}
                                ${entity.personality ? `<span class="char-lv-badge">${PERSONALITY_DEFS[entity.personality]?.icon ?? ''} ${t(`personality.${entity.personality}`)}</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="char-bars">
                        <div class="stat-bar-row">
                            <span class="stat-bar-label">HP</span>
                            <div class="stat-bar-track"><div class="stat-bar-fill stat-bar-hp" style="width:${hpPct.toFixed(1)}%"></div></div>
                            <span class="stat-bar-val">${Math.ceil(entity.hp)}/${entity.maxHp}</span>
                        </div>
                        <div class="stat-bar-row">
                            <span class="stat-bar-label">XP</span>
                            <div class="stat-bar-track"><div class="stat-bar-fill stat-bar-xp" style="width:${xpPct.toFixed(1)}%"></div></div>
                            <span class="stat-bar-val">${entity.xp}/${xpNeed}</span>
                        </div>
                        <div class="stat-bar-row">
                            <span class="stat-bar-label">FD</span>
                            <div class="stat-bar-track"><div class="stat-bar-fill stat-bar-hunger" style="width:${hungerVal}%"></div></div>
                            <span class="stat-bar-val">${hungerVal}%</span>
                        </div>
                    </div>
                    <div class="char-grid">
                        <div class="char-stat-box"><span>${t('insp.age')}</span><strong>${Math.floor(entity.age)}</strong></div>
                        <div class="char-stat-box"><span>DMG</span><strong>${dmgVal}</strong></div>
                        <div class="char-stat-box"><span>SPD</span><strong>${spdVal}</strong></div>
                        <div class="char-stat-box"><span>${t('insp.kills')}</span><strong>${entity.kills}</strong></div>
                    </div>
                    ${entity.leaderStats ? `<div class="char-grid">
                        <div class="char-stat-box" title="Stewardship"><span>👑</span><strong>${entity.leaderStats.stewardship}</strong></div>
                        <div class="char-stat-box" title="Wisdom"><span>📖</span><strong>${entity.leaderStats.wisdom}</strong></div>
                        <div class="char-stat-box" title="Warfare"><span>⚔</span><strong>${entity.leaderStats.warfare}</strong></div>
                        <div class="char-stat-box" title="Diplomacy"><span>🕊</span><strong>${entity.leaderStats.diplomacy}</strong></div>
                    </div>` : ''}
                    <div class="insp-row"><span>${t('insp.status')}</span><strong>${status} (${t(`caste.${entity.caste || 'worker'}`)})</strong></div>
                    ${entity.memory?.intentReason ? `<div class="insp-row"><span>${t('insp.intent')}</span><strong>${entity.memory.intentReason}</strong></div>` : ''}
                    ${entity.memory ? `<div class="insp-row"><span>${t('insp.fatigueMorale')}</span><strong>${Math.round(entity.memory.fatigue ?? 0)}% / ${Math.round(entity.memory.morale ?? 70)}%</strong></div>` : ''}
                    ${entity.raceDef?.isCivilized ? `<div class="insp-row"><span>${t('insp.family')}</span><strong>${entity.spouseName ? `♥ ${entity.spouseName}` : (entity.isChild?.() ? t('insp.child') : t('insp.single'))}${entity.childrenCount > 0 ? ` · ${entity.childrenCount} ${t('insp.children')}` : ''}</strong></div>` : ''}
                    ${entity.rl ? `<div class="insp-row"><span>${t('insp.loyalty')}</span><strong>${Math.round(entity.loyalty ?? 65)}%</strong></div>` : ''}
                    ${entity.goal ? `<div class="insp-row"><span>${t('insp.goal')}</span><strong>${t(`goal.${entity.goal.kind}`)} · ${Math.round((entity.goal.progress ?? 0) * 100)}%</strong></div>` : ''}
                    ${entity.guild ? `<div class="insp-row"><span>${t('insp.guild')}</span><strong>${t(`guild.${entity.guild}`)}${entity.clanName ? ` · ${entity.clanName}` : ''}</strong></div>` : ''}
                    ${entity.relic ? `<div class="insp-row"><span>${t('insp.relic')}</span><strong style="color:#ffd166">⚔ ${entity.relic.name} (+${entity.relic.atkBonus} · ${entity.relic.villageName} Y${entity.relic.year})</strong></div>` : ''}
                    <div class="insp-row"><span>${t('insp.gear')}</span><strong>${t(`gear.${entity.getGearTier?.(engine.ai) || 'wood'}`)}</strong></div>
                    <div class="insp-row"><span>${t('insp.inv')}</span><strong>${entity.inventory.wood}/${entity.inventory.stone}/${entity.inventory.food}</strong></div>
                    ${renderRlTelemetry(entity, entVillage)}
                    <div class="trait-editor-grid">${ALL_EDITABLE_TRAITS.map((id) => `<button type="button" class="trait-toggle${entity.traits.includes(id) ? ' is-on' : ''}" data-trait-id="${id}" title="${t(`trait.${id}`)}">${TRAIT_DEFS[id]?.icon ?? ''} ${t(`trait.${id}`)}</button>`).join('')}</div>
                </div>
            `);
        }

        if (village) {
            const status = village.isAtWar() ? t('status.war') : t('status.peace');
            const eraLabel = getTechName(village.race, village.techLevel, i18n.lang);
            const techProgress = village.nextTechCost > 0 ? ` (${Math.floor(village.techPoints)}/${village.nextTechCost})` : ' (MAX)';
            const trackHtml = Array.from({ length: MAX_TECH_TIER }, (_, idx) => {
                const lvl = idx + 1;
                const done = lvl <= village.techLevel;
                const cur = lvl === village.techLevel;
                return `<span class="era-dot${done ? ' is-done' : ''}${cur ? ' is-current' : ''}" title="${lvl}. ${getTechName(village.race, lvl, i18n.lang)}">${lvl}</span>`;
            }).join('');
            sections.push(`
                <div class="insp-section">
                    <div class="insp-section-title">${t('insp.village')}: ${village.name} ${village.isCapital ? '★' : ''}</div>
                    <div class="insp-row"><span>${t('insp.kingdom')}</span><strong>${village.kingdomName || village.name} (${t(`race.${village.race}`)})</strong></div>
                    <div class="insp-row"><span>${t('insp.era')}</span><button type="button" class="era-btn-link" id="btnOpenTechTree">${eraLabel}${techProgress}</button></div>
                    <div class="era-track">${trackHtml}</div>
                    <div class="insp-row"><span>${t('insp.pop')}</span><strong>${village.population} / ${village.maxPop}</strong></div>
                    <div class="insp-row"><span>${t('insp.resources')}</span><strong>${whole(village.resources.wood)} / ${whole(village.resources.stone)}</strong></div>
                    <div class="insp-row"><span>${t('insp.rare')}</span><strong>${whole(village.resources.iron)}/${whole(village.resources.gold)}/${whole(village.resources.crystal)}</strong></div>
                    <div class="insp-row"><span>${t('insp.food')}</span><strong>${whole(village.resources.food)}</strong></div>
                    <div class="insp-row"><span>${t('insp.meat')}</span><strong>${whole(village.resources.meat)}</strong></div>
                    <div class="insp-row"><span>${t('insp.status')}</span><strong>${status}</strong></div>
                    <div class="insp-row"><span>${t('insp.ruler')}</span><strong>${village.leaderName || '--'} · ${village.dynastyName || ''} (${t(`ruler.${village.rulerStatus || 'stable'}`)})</strong></div>
                    <div class="insp-row"><span>${t('insp.government')}</span><strong>${t(`gov.${village.government || 'tribal_chiefdom'}`)}</strong></div>
                    <div class="insp-row"><span>${t('insp.stability')}</span><strong>${Math.round(village.stability ?? 75)}% · #${village.successionCount ?? 1}</strong></div>
                    <div class="insp-row"><span>${t('insp.treasury')}</span><strong${village.unpaidArmy ? ' style="color:#ff595e"' : ''}>💰 ${Math.floor(village.treasury ?? 0)}${village.unpaidArmy ? ` · ${t('insp.unpaid')}` : ''}</strong></div>
                    ${(village.unrest ?? 0) > 0.5 ? (() => {
                        // Occupation unrest: the kingdom the province was taken from and the captor's governor.
                        const former = village.formerKingdomId != null ? engine.ai._kingdomLead(village.formerKingdomId) : null;
                        const governor = village.governorId != null ? engine.ai.entityMap.get(village.governorId) : null;
                        return `<div class="insp-row"><span>${t('insp.unrest')}</span><strong style="color:#ff9f1c">${Math.round(village.unrest)}%${former ? ` · ${former.kingdomName}` : ''}${governor ? ` · ${t('insp.governor')}: ${governor.name}` : ''}</strong></div>`;
                    })() : ''}
                    <div class="insp-row"><span>${t('insp.decree')}</span><strong>${t(`decree.${village.activeDecree || 'expand_realm'}`)} · ${t('insp.tax')}: ${t(`tax.${village.taxRate || 'normal'}`)}</strong></div>
                    ${(() => {
                        // Kingdom council (fifth era on): the decree it learned to favour in the realm's
                        // present state and when at war (else the decree in force), and its lessons.
                        const c = engine.ai._councilOf?.(village.kingdomId);
                        if (!c) return '';
                        const now = councilFavours(c, c.ctx) ?? c.arm;
                        const war = (c.ctx & CTX_WAR) ? null : councilFavours(c, c.ctx | CTX_WAR);
                        if (!now) return '';
                        return `<div class="insp-row"><span>${t('insp.council')}</span><strong>${t(`decree.${now}`)}${war ? ` · ${t('insp.councilAtWar')}: ${t(`decree.${war}`)}` : ''} · ${c.updates} ${t('insp.councilLessons')}</strong></div>`;
                    })()}
                    <div class="insp-row"><span>${t('insp.doctrine')}</span><strong>${t(`doctrine.${village.doctrine || 'expansionist'}`)}</strong></div>
                    ${(() => {
                        // Treaties of this village's kingdom: ☮ truce (💰 = with tribute), 🕊 NAP, 🛡 alliance,
                        // 💍 royal marriage, 👑 vassalage (which side is the vassal); years left.
                        const ai = engine.ai;
                        const marks = { truce: '☮', nap: '🕊', alliance: '🛡', marriage: '💍', vassal: '👑' };
                        const rows = [];
                        for (const { t: tr, other: k } of ai._treatiesOf?.(village.kingdomId) ?? []) {
                            const other = ai._kingdomLead(k);
                            if (!other) continue;
                            const left = `${Math.ceil((tr.until - ai.aiTick) / TICKS_PER_YEAR)} ${t('insp.yearsLeft')}`;
                            const isVassal = tr.type === 'vassal' && tr.terms?.vassal === village.kingdomId;
                            const role = isVassal ? `${t('insp.vassalOf')} ` : '';
                            const tag = tr.type === 'vassal' && !isVassal ? ` (${t('insp.vassals')})` : '';
                            rows.push(`<span title="${t(`treaty.${tr.type}`)}">${marks[tr.type] ?? ''} ${role}${other.kingdomName}${tag}${tr.terms?.tributeFrom != null ? ' 💰' : ''} (${left})</span>`);
                        }
                        return rows.length ? `<div class="insp-row"><span>${t('insp.treaties')}</span><strong>${rows.join(', ')}</strong></div>` : '';
                    })()}
                    ${(() => {
                        // Wars of this village's kingdom from the war ledger: dead and towns lost, ours / theirs.
                        const ai = engine.ai;
                        const rows = [];
                        for (const [key, wr] of ai.wars ?? []) {
                            const ks = key.split(':').map(Number);
                            const side = ks.indexOf(village.kingdomId);
                            if (side < 0) continue;
                            const other = ai._kingdomLead(ks[1 - side]);
                            if (other) rows.push(`${other.kingdomName} ⚔ ${wr.deaths[side]}/${wr.deaths[1 - side]} · ${wr.lost[side]}/${wr.lost[1 - side]}`);
                        }
                        return rows.length ? `<div class="insp-row"><span>${t('insp.wars')}</span><strong>${rows.join(', ')}</strong></div>` : '';
                    })()}
                    ${village.activeTactic ? `<div class="insp-row"><span>${t('insp.tactic')}</span><strong style="color:#ff9f1c">⚔ ${t(`tactic.${village.activeTactic}`)}</strong></div>` : ''}
                    ${village.activeDefense ? `<div class="insp-row"><span>${t('insp.defense')}</span><strong style="color:#72efdd">🛡 ${t(`defense.${village.activeDefense}`)}</strong></div>` : ''}
                    ${(village.captureProgress || 0) > 1 ? `<div class="insp-row"><span>${t('insp.capture')}</span><strong style="color:#ff595e">${Math.round(village.captureProgress)}%</strong></div>` : ''}
                    <div class="insp-row"><span>${t('insp.boats')}</span><strong>${village.hasBoats ? t('status.ready') : t('status.locked')}</strong></div>
                    ${(() => {
                        const missing = village.getMissingBuildingsForNextTier?.() || [];
                        return missing.length > 0
                            ? `<div class="insp-row"><span>${t('insp.nextNeeds')}</span><strong>${missing.map((m) => t(`building.${m}`)).join(', ')}</strong></div>`
                            : '';
                    })()}
                    <div class="insp-row"><span>${t('insp.buildings')}</span><strong>${village.buildings.length}</strong></div>
                </div>
            `);
        }

        sections.push(`
            <div class="insp-section">
                <div class="insp-section-title">${t('insp.tile')} (${tile.x}, ${tile.y})</div>
                <div class="insp-row"><span>${t('insp.biome')}</span><strong>${t(`biome.${tile.type}`)}</strong></div>
                <div class="insp-row"><span>${t('insp.season')}</span><strong>${t(`season.${engine.world.getEffectiveSeason(tile)}`)}</strong></div>
                ${tile.resource ? `<div class="insp-row"><span>${t('insp.resource')}</span><strong>${t(`res.${tile.resource}`)}</strong></div>` : ''}
                <div class="insp-row"><span>${t('insp.tempElev')}</span><strong>${tile.temperature.toFixed(2)} / ${tile.elevation.toFixed(2)}</strong></div>
                <div class="insp-row"><span>${t('insp.fire')}</span><strong>${tile.isBurning ? `${t('insp.fireYes')} (${tile.fireDuration})` : t('insp.fireNo')}</strong></div>
                ${building ? `<div class="insp-row"><span>${t('insp.building')}</span><strong>${t(`building.${building.type}`)}</strong></div>` : ''}
            </div>
        `);

        inspectorBody.innerHTML = sections.join('');
        if (entity) {
            const favBtn = document.getElementById('btnFavEntity');
            if (favBtn) {
                favBtn.addEventListener('click', () => {
                    entity.isFavorite = !entity.isFavorite;
                    renderInspector(tile, entity);
                });
            }
            const renBtn = document.getElementById('btnRenameEntity');
            if (renBtn) {
                renBtn.addEventListener('click', () => {
                    const next = window.prompt(t('insp.rename'), entity.name);
                    if (next && next.trim()) {
                        entity.name = next.trim().slice(0, 28);
                        renderInspector(tile, entity);
                    }
                });
            }
        }
        if (avatarEntity) {
            const avatarCanvas = document.getElementById('inspAvatar');
            if (avatarCanvas) {
                engine.renderer.renderEntityAvatar(avatarCanvas, avatarEntity, engine.ai);
            }
            inspectorBody.querySelectorAll('.trait-toggle').forEach((btn) => {
                btn.addEventListener('click', () => {
                    avatarEntity.toggleTrait(btn.dataset.traitId);
                    engine.audio.playClick();
                    renderInspector(tile, avatarEntity);
                });
            });
        }
        const techBtn = document.getElementById('btnOpenTechTree');
        if (techBtn && village) {
            techBtn.addEventListener('click', () => openTechModal(village));
        }
        inspectorCard.classList.remove('is-hidden');
    };

    const FLASH_MODES = ['full', 'reduced', 'off'];
    const FLASH_MODE_KEY = 're_rinascita_flash_mode';
    let isHelpOpenFn = () => false;

    const engine = new Engine(canvas, {
        shouldBlockShortcuts: () => Boolean(titleScreen?.isActive() || isHelpOpenFn()),
        onStatsUpdate: (stats) => {
            elFps.textContent = stats.fps;
            elYear.textContent = stats.year;
            elZoom.textContent = `${stats.zoom.toFixed(2)}x`;
            elSeed.textContent = `#${stats.seed}`;
            elPop.textContent = stats.entities ?? 0;
            elVillages.textContent = stats.villages ?? 0;
            elFires.textContent = stats.fires ?? 0;
            elFiresWrap.classList.toggle('is-quiet', !stats.fires);

            if (stats.age) {
                elAgeIcon.textContent = stats.age.icon;
                elAgeName.textContent = t(`age.${stats.age.id}`);
                elAgeBadge.title = t(`age.${stats.age.id}`);
            }

            if (stats.popByRace) {
                elPopHuman.textContent = stats.popByRace.human;
                elPopElf.textContent = stats.popByRace.elf;
                elPopDwarf.textContent = stats.popByRace.dwarf;
                elPopOrc.textContent = stats.popByRace.orc;
            }

            if (stats.hoverTile) {
                elCoords.textContent = `${stats.hoverTile.x},${stats.hoverTile.y}`;
                elBiome.textContent = t(`biome.${stats.hoverTile.type}`);
            } else {
                elCoords.textContent = '--,--';
                elBiome.textContent = '--';
            }

            if (!historyModal.classList.contains('is-hidden')) {
                renderHistory(stats.events);
            }
            if (!rankingModal.classList.contains('is-hidden')) {
                renderRanking();
            }
            // Detect ALL newly logged world events (politics, succession, coup, rebellion, tech, war, peace, etc.)
            if (stats.events && stats.events.length > 0) {
                const keyOf = (ev) => `${ev.year}|${ev.textKey}|${ev.payload}`;
                const topKey = keyOf(stats.events[0]);
                if (topKey !== lastEventTopKey) {
                    const prevIdx = lastEventTopKey
                        ? stats.events.findIndex((ev) => keyOf(ev) === lastEventTopKey)
                        : 0;
                    const freshCount = prevIdx === -1 ? Math.min(3, stats.events.length) : Math.min(4, prevIdx);
                    if (lastEventCount > 0 || stats.tick > 10) {
                        for (let i = freshCount - 1; i >= 0; i--) {
                            const ev = stats.events[i];
                            const detail = formatEventPayload(ev);
                            pushEventPopup(eventIcon(ev.textKey), ev.year, t(ev.textKey), detail, eventVariantFor(ev.textKey));
                        }
                    }
                    lastEventTopKey = topKey;
                }
                lastEventCount = stats.events.length;
            }
            if (engine.inspectedTile) {
                renderInspector(engine.inspectedTile, engine.inspectedEntity);
            }
            renderMinimap();
        },
        onInspectTile: renderInspector,
        onFollowChange: (active) => {
            btnFollow.classList.toggle('is-active', active);
            btnFollow.textContent = active ? t('btn.following') : t('btn.follow');
        },
        onTargetLost: () => {
            showToast(t('toast.targetLost'));
        },
        onSpeedChange: updateSpeedUI,
        onGridChange: (showGrid) => btnGrid.classList.toggle('is-active', showGrid),
    });

    // Categorized toolbar builder
    let activeTab = 'genesis';
    const markActiveTool = (toolId) => {
        toolDock.querySelectorAll('.tool-btn').forEach((b) => {
            const on = b.dataset.tool === toolId;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    };
    const renderToolDock = (tabId) => {
        activeTab = tabId;
        toolDock.innerHTML = '';
        groupedToolsForTab(tabId).forEach((group, gi) => {
            if (gi > 0) {
                const sep = document.createElement('span');
                sep.className = 'tool-group-sep';
                sep.setAttribute('aria-hidden', 'true');
                toolDock.appendChild(sep);
            }
            group.forEach((tool) => {
                const label = t(`tool.${tool.id}`);
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'tool-btn';
                btn.dataset.tool = tool.id;
                btn.dataset.tipName = label;
                btn.dataset.tipDesc = t(`tdesc.${tool.id}`);
                if (tool.hotkey) btn.dataset.tipKey = tool.hotkey;
                btn.setAttribute('aria-label', label + (tool.hotkey ? ` (${tool.hotkey})` : ''));
                btn.setAttribute('aria-pressed', tool.id === engine.activeTool ? 'true' : 'false');
                btn.innerHTML = `<span class="tool-icon">${getIcon(tool.id)}</span>`;
                btn.addEventListener('click', () => {
                    engine.audio.playClick();
                    engine.setTool(tool.id);
                    markActiveTool(tool.id);
                });
                if (tool.id === engine.activeTool) {
                    btn.classList.add('is-active');
                }
                toolDock.appendChild(btn);
            });
        });
        toolScroll.scrollLeft = 0;
        updateScrollFades();
    };

    const populatePresets = () => {
        const current = presetSelect.value || engine.world.preset;
        presetSelect.innerHTML = '';
        WORLD_PRESETS.forEach((preset) => {
            const opt = document.createElement('option');
            opt.value = preset.id;
            opt.textContent = t(`preset.${preset.id}`);
            presetSelect.appendChild(opt);
        });
        presetSelect.value = current;
    };

    const updateSoundBtn = () => {
        const muted = engine.audio.muted;
        btnSound.querySelector('.hm-ico').innerHTML = getIcon(muted ? 'sfx_off' : 'sfx_on');
        btnSound.classList.toggle('is-active', !muted);
        btnSound.setAttribute('aria-checked', muted ? 'false' : 'true');
        btnSound.dataset.state = muted ? t('hud.off') : t('hud.on');
        btnSound.title = muted ? t('tip.sfxOff') : t('tip.sfxOn');
    };
    const updateMusicBtn = () => {
        const muted = engine.audio.bgmMuted;
        btnMusic.querySelector('.hm-ico').innerHTML = getIcon(muted ? 'bgm_off' : 'bgm_on');
        btnMusic.classList.toggle('is-active', !muted);
        btnMusic.setAttribute('aria-checked', muted ? 'false' : 'true');
        btnMusic.dataset.state = muted ? t('hud.off') : t('hud.on');
        btnMusic.title = muted ? t('tip.bgmOff') : t('tip.bgmOn');
    };
    const updateFlashBtn = () => {
        if (!btnFlashMode) return;
        const mode = engine.vfx?.flashMode || 'full';
        btnFlashMode.classList.toggle('is-active', mode !== 'off');
        btnFlashMode.dataset.state = t(`hud.flash.${mode}`);
    };
    try {
        const savedFlash = localStorage.getItem(FLASH_MODE_KEY);
        if (FLASH_MODES.includes(savedFlash)) engine.vfx?.setFlashMode?.(savedFlash);
    } catch { /* ignore storage errors */ }

    const presetIcons = {
        continents: '🌍', archipelago: '🏝', pangaea: '🗺', desert: '🏜',
        dragon: '🐉', heart: '♥', star: '✦', flag_vn: '★', flag_it: '❖',
        skull: '💀', crown: '♛', crescent: '☾', butterfly: '🦋',
        turtle: '🐢', sword: '⚔', cat: '🐱',
    };
    const presetFallbackVi = {
        continents: 'Lục Địa', archipelago: 'Quần Đảo', pangaea: 'Siêu Lục Địa', desert: 'Sa Mạc',
        dragon: 'Long Đảo', heart: 'Tâm Đảo', star: 'Tinh Đảo', flag_vn: 'Kim Tinh', flag_it: 'Tam Sắc',
        skull: 'Cốt Đảo', crown: 'Hoàng Miện', crescent: 'Nguyệt Đảo', butterfly: 'Điệp Đảo',
        turtle: 'Quy Đảo', sword: 'Thánh Kiếm', cat: 'Linh Miêu',
    };
    const getPresetLabel = (id) => {
        const key = `preset.${id}`;
        const translated = t(key);
        if (translated && translated !== key) return translated;
        if (i18n.lang === 'vi' && presetFallbackVi[id]) return presetFallbackVi[id];
        return WORLD_PRESETS.find((p) => p.id === id)?.label ?? id;
    };

    const applyTranslations = () => {
        document.documentElement.lang = i18n.lang;

        langButtons.forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.lang === i18n.lang);
        });

        titleScreen?.refreshTexts();

        lblYear.textContent = t('stat.year').slice(0, 1);
        lblBrush.textContent = t('label.brush');
        lblInspectorTitle.textContent = t('insp.title');
        lblLawsTitle.textContent = t('laws.title');
        lblHistoryTitle.textContent = t('history.title');
        lblRankingTitle.textContent = t('ranking.title');

        btnSave.title = t('tip.save');
        btnLoad.title = t('tip.load');
        btnExport.title = t('tip.export');
        btnImport.title = t('tip.import');
        btnLaws.title = t('tip.laws');
        btnHistory.title = t('tip.history');
        btnHistory.setAttribute('aria-label', t('tip.history'));
        btnRanking.title = t('tip.ranking');
        btnRanking.setAttribute('aria-label', t('tip.ranking'));
        btnHelp.title = t('hud.help');
        btnHelp.setAttribute('aria-label', t('hud.help'));
        lblMenu.textContent = t('hud.menu');
        lblMenuSave.textContent = t('hud.menu.save');
        lblMenuLoad.textContent = t('hud.menu.load');
        lblMenuExport.textContent = t('hud.menu.export');
        lblMenuImport.textContent = t('hud.menu.import');
        lblMenuLaws.textContent = t('hud.menu.laws');
        lblMenuCodex.textContent = t('hud.menu.codex');
        lblMenuSfx.textContent = t('hud.menu.sfx');
        lblMenuBgm.textContent = t('hud.menu.bgm');
        if (lblMenuFlashes) lblMenuFlashes.textContent = t('hud.menu.flashes');
        lblMenuLang.textContent = t('hud.menu.lang');
        const lblMenuVol = document.getElementById('lblMenuVol');
        if (lblMenuVol) lblMenuVol.textContent = t('hud.menu.vol');
        for (const ch of ['master', 'sfx', 'music', 'ambience']) {
            const el = document.getElementById(`lblVol_${ch}`);
            if (el) el.textContent = t(`hud.vol.${ch}`);
        }
        lblHelpTitle.textContent = t('hud.help.title');
        btnCloseHelp.setAttribute('aria-label', t('hud.help.close'));
        renderHelpSheet();
        btnPan.dataset.tipName = t('tip.pan').replace(/\s*\([^)]*\)\s*$/, '');
        btnPan.dataset.tipDesc = t('hud.tdesc.pan');
        btnPan.setAttribute('aria-label', t('tip.pan'));
        btnTarget.dataset.tipName = t('tip.target').replace(/\s*\([^)]*\)\s*$/, '');
        btnTarget.dataset.tipDesc = t('hud.tdesc.target');
        btnTarget.setAttribute('aria-label', t('tip.target'));
        dockModes.setAttribute('aria-label', t('hud.modes'));
        brushRow.querySelectorAll('.brush-btn').forEach((b) => {
            b.dataset.tipName = `${t('hud.brushTip')} ${b.dataset.size}×${b.dataset.size}`;
            b.dataset.tipDesc = t('hud.brushDesc');
            b.setAttribute('aria-label', `${t('hud.brushTip')} ${b.dataset.size}`);
        });
        btnFollow.textContent = engine.followTarget ? t('btn.following') : t('btn.follow');

        btnGrid.textContent = t('btn.grid');
        btnZones.textContent = t('btn.zones');
        btnFit.textContent = t('btn.fit');
        btnNewWorld.textContent = t('btn.newWorld');
        btnClearAll.textContent = t('btn.clearAll');
        presetSelect.title = t('tip.preset');

        speedButtons.forEach((btn) => {
            const s = Number(btn.dataset.speed);
            btn.title = s === 0 ? t('tip.pause') : s === 1 ? t('tip.speed1') : s === 2 ? t('tip.speed2') : t('tip.speed5');
        });

        const tabIconMap = {
            genesis: 'tab_terrain',
            flora: 'tab_flora',
            realms: 'tab_realms',
            fauna: 'tab_life',
            myths: 'tab_myths',
            cataclysm: 'tab_disasters',
        };
        tabButtons.forEach((btn) => {
            const id = btn.dataset.tab;
            const label = t(`tab.${id}`);
            btn.innerHTML = `${getIcon(tabIconMap[id])}<span class="tab-lbl">${label}</span>`;
            btn.setAttribute('aria-label', label);
            btn.title = label;
        });

        populatePresets();
        renderLaws();
        renderHistory();
        renderToolDock(activeTab);
        minimapLayerBtns.forEach((btn) => {
            const l = btn.dataset.layer;
            if (l) btn.title = t(`map.${l}`);
        });
        updateSoundBtn();
        updateMusicBtn();
        updateFlashBtn();

        if (engine.inspectedTile) {
            renderInspector(engine.inspectedTile, engine.inspectedEntity);
        }
    };

    langButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            if (i18n.setLang(btn.dataset.lang)) {
                engine.audio.playClick();
                applyTranslations();
            }
        });
    });

    tabButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            engine.audio.playTabChime(btn.dataset.tab);
            tabButtons.forEach((b) => {
                b.classList.toggle('is-active', b === btn);
                b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
            });
            renderToolDock(btn.dataset.tab);
        });
    });

    // Brush size selector: labelled buttons for CONFIG.BRUSH_SIZES, `[` / `]` step through them
    const setBrush = (size, { click = true } = {}) => {
        if (click) engine.audio.playClick();
        engine.setBrushSize(size);
        brushRow.querySelectorAll('.brush-btn').forEach((b) => {
            const on = Number(b.dataset.size) === size;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    };
    const stepBrush = (dir) => {
        const sizes = CONFIG.BRUSH_SIZES;
        let i = sizes.indexOf(engine.brushSize);
        if (i === -1) i = 0;
        const next = sizes[Math.max(0, Math.min(sizes.length - 1, i + dir))];
        if (next !== engine.brushSize) setBrush(next);
    };
    CONFIG.BRUSH_SIZES.forEach((size) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'brush-btn';
        btn.dataset.size = String(size);
        btn.dataset.tipKey = '[ ]';
        btn.textContent = String(size);
        btn.setAttribute('aria-pressed', size === engine.brushSize ? 'true' : 'false');
        btn.addEventListener('click', () => setBrush(size));
        if (size === engine.brushSize) btn.classList.add('is-active');
        brushRow.appendChild(btn);
    });

    // ---------------------------------------------------------------- HUD chrome
    // Tool tray: wheel scrolls horizontally, edge fades show there is more to see
    function updateScrollFades() {
        const max = toolScroll.scrollWidth - toolScroll.clientWidth;
        toolScroll.classList.toggle('can-left', toolScroll.scrollLeft > 2);
        toolScroll.classList.toggle('can-right', max - toolScroll.scrollLeft > 2);
    }
    toolScroll.addEventListener('scroll', () => {
        updateScrollFades();
        hideTip();
    }, { passive: true });
    toolScroll.addEventListener('wheel', (e) => {
        if (toolScroll.scrollWidth <= toolScroll.clientWidth) return;
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        e.preventDefault();
        toolScroll.scrollBy({ left: e.deltaY, behavior: 'auto' });
    }, { passive: false });
    window.addEventListener('resize', updateScrollFades);

    // Shared dock tooltip (name · description · hotkey)
    const hudTip = document.getElementById('hudTip');
    const hudTipName = document.getElementById('hudTipName');
    const hudTipKey = document.getElementById('hudTipKey');
    const hudTipDesc = document.getElementById('hudTipDesc');
    const dockEl = document.querySelector('.bottom-dock');
    let tipTarget = null;
    function hideTip() {
        tipTarget = null;
        hudTip.classList.remove('is-on');
        hudTip.setAttribute('aria-hidden', 'true');
    }
    const showTip = (el) => {
        if (!el?.dataset.tipName) return;
        tipTarget = el;
        hudTipName.textContent = el.dataset.tipName;
        hudTipDesc.textContent = el.dataset.tipDesc || '';
        hudTipKey.textContent = el.dataset.tipKey || '';
        hudTipKey.hidden = !el.dataset.tipKey;
        hudTip.classList.add('is-on');
        hudTip.setAttribute('aria-hidden', 'false');
        const r = el.getBoundingClientRect();
        const tw = hudTip.offsetWidth;
        const th = hudTip.offsetHeight;
        const left = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
        const top = Math.max(8, r.top - th - 10);
        hudTip.style.left = `${Math.round(left)}px`;
        hudTip.style.top = `${Math.round(top)}px`;
        hudTip.style.setProperty('--arrow-x', `${Math.round(r.left + r.width / 2 - left)}px`);
    };
    dockEl.addEventListener('mouseover', (e) => {
        const el = e.target.closest('[data-tip-name]');
        if (el && el !== tipTarget) showTip(el);
    });
    dockEl.addEventListener('mouseleave', hideTip);
    dockEl.addEventListener('mouseout', (e) => {
        const el = e.target.closest('[data-tip-name]');
        if (el && !el.contains(e.relatedTarget)) hideTip();
    });
    dockEl.addEventListener('focusin', (e) => {
        const el = e.target.closest('[data-tip-name]');
        if (el && el.matches(':focus-visible')) showTip(el);
    });
    dockEl.addEventListener('focusout', hideTip);

    // Menu dropdown (save / load / export / import / laws / codex / sound / language)
    const btnMenu = document.getElementById('btnMenu');
    const hudMenu = document.getElementById('hudMenu');
    // Focus order: the menu items plus the volume sliders (ArrowUp/Down move between them,
    // ArrowLeft/Right and Home/End stay native on a slider and set its level).
    const menuItems = () => [...hudMenu.querySelectorAll('[role^="menuitem"], .hud-menu-vol input[type="range"]')];
    const isMenuOpen = () => !hudMenu.classList.contains('is-hidden');
    const positionMenu = () => {
        if (!isMenuOpen()) return;
        const br = btnMenu.getBoundingClientRect();
        const top = Math.max(8, Math.min(window.innerHeight - 120, Math.round(br.bottom + 8)));
        const maxH = Math.max(120, window.innerHeight - top - 8);
        hudMenu.style.top = `${top}px`;
        hudMenu.style.maxHeight = `${maxH}px`;
        hudMenu.style.left = 'auto';
        hudMenu.style.right = '8px';
        const mr = hudMenu.getBoundingClientRect();
        const width = Math.min(mr.width || 236, window.innerWidth - 16);
        const preferredLeft = br.right - width;
        const clampedLeft = Math.max(8, Math.min(window.innerWidth - width - 8, preferredLeft));
        hudMenu.style.left = `${Math.round(clampedLeft)}px`;
        hudMenu.style.right = 'auto';
    };
    const openMenu = (focusFirst = false) => {
        hudMenu.classList.remove('is-hidden');
        btnMenu.setAttribute('aria-expanded', 'true');
        btnMenu.classList.add('is-active');
        positionMenu();
        if (focusFirst) menuItems()[0]?.focus();
    };
    const closeMenu = (restoreFocus = false) => {
        if (!isMenuOpen()) return;
        hudMenu.classList.add('is-hidden');
        btnMenu.setAttribute('aria-expanded', 'false');
        btnMenu.classList.remove('is-active');
        if (restoreFocus) btnMenu.focus();
    };
    window.addEventListener('resize', positionMenu);
    btnMenu.addEventListener('click', (e) => {
        engine.audio.playClick();
        if (isMenuOpen()) closeMenu();
        else openMenu(e.detail === 0); // keyboard activation → focus first item
    });
    btnMenu.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            openMenu(false);
            const items = menuItems();
            (e.key === 'ArrowDown' ? items[0] : items[items.length - 1])?.focus();
        }
    });
    hudMenu.addEventListener('keydown', (e) => {
        const items = menuItems();
        const i = items.indexOf(document.activeElement);
        const onSlider = document.activeElement?.matches?.('input[type="range"]');
        if (onSlider && (e.key === 'Home' || e.key === 'End')) return;
        let next = null;
        if (e.key === 'ArrowDown') next = items[(i + 1) % items.length];
        else if (e.key === 'ArrowUp') next = items[(i - 1 + items.length) % items.length];
        else if (e.key === 'ArrowRight' && document.activeElement?.classList.contains('lang-btn')) next = items[(i + 1) % items.length];
        else if (e.key === 'ArrowLeft' && document.activeElement?.classList.contains('lang-btn')) next = items[(i - 1 + items.length) % items.length];
        else if (e.key === 'Home') next = items[0];
        else if (e.key === 'End') next = items[items.length - 1];
        else if (e.key === 'Tab') {
            next = e.shiftKey
                ? items[(i <= 0 ? items.length : i) - 1]
                : items[(i + 1) % items.length];
        }
        if (next) {
            e.preventDefault();
            next.focus();
        }
    });
    hudMenu.addEventListener('click', (e) => {
        const item = e.target.closest('[role^="menuitem"]');
        if (item && !item.hasAttribute('data-keep-open')) closeMenu();
    });
    document.addEventListener('pointerdown', (e) => {
        if (isMenuOpen() && !e.target.closest('.hud-menu-wrap')) closeMenu();
    });

    // Hotkey cheat-sheet
    const btnHelp = document.getElementById('btnHelp');
    const helpSheet = document.getElementById('helpSheet');
    const helpCard = document.getElementById('helpCard');
    let helpReturnFocus = null;
    const isHelpOpen = () => !helpSheet.classList.contains('is-hidden');
    isHelpOpenFn = isHelpOpen;
    const helpFocusables = () => [...helpCard.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    const openHelp = () => {
        closeMenu();
        hideTip();
        helpReturnFocus = document.activeElement;
        helpSheet.classList.remove('is-hidden');
        btnHelp.classList.add('is-active');
        (helpFocusables()[0] || helpCard).focus();
    };
    const closeHelp = () => {
        if (!isHelpOpen()) return;
        helpSheet.classList.add('is-hidden');
        btnHelp.classList.remove('is-active');
        if (helpReturnFocus?.focus) helpReturnFocus.focus();
        helpReturnFocus = null;
    };
    helpCard.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        const list = helpFocusables();
        if (list.length === 0) {
            e.preventDefault();
            helpCard.focus();
            return;
        }
        const idx = list.indexOf(document.activeElement);
        e.preventDefault();
        const next = e.shiftKey
            ? (idx <= 0 ? list.length - 1 : idx - 1)
            : (idx < 0 || idx === list.length - 1 ? 0 : idx + 1);
        list[next].focus();
    });
    btnHelp.addEventListener('click', () => {
        engine.audio.playClick();
        if (isHelpOpen()) closeHelp();
        else openHelp();
    });
    btnCloseHelp.addEventListener('click', closeHelp);
    helpSheet.addEventListener('pointerdown', (e) => {
        if (e.target === helpSheet) closeHelp();
    });

    // HUD hotkeys: ? (sheet), [ ] (brush), Esc (close menu / sheet)
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (isHelpOpen()) { e.preventDefault(); closeHelp(); return; }
            if (isMenuOpen()) { e.preventDefault(); closeMenu(true); return; }
            hideTip();
            return;
        }
        const tag = e.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (titleScreen?.isActive()) return;
        if (e.key === '?') {
            e.preventDefault();
            if (isHelpOpen()) closeHelp();
            else openHelp();
        } else if ((e.key === '[' || e.key === ']') && !e.repeat) {
            e.preventDefault();
            stepBrush(e.key === '[' ? -1 : 1);
        }
    });

    // Modal toggles
    btnLaws.addEventListener('click', () => {
        engine.audio.playClick();
        const open = lawsModal.classList.toggle('is-hidden');
        btnLaws.classList.toggle('is-active', !open);
        if (!open) {
            historyModal.classList.add('is-hidden');
            rankingModal.classList.add('is-hidden');
            btnHistory.classList.remove('is-active');
            btnRanking.classList.remove('is-active');
            renderLaws();
        }
    });
    btnCloseLaws.addEventListener('click', () => {
        lawsModal.classList.add('is-hidden');
        btnLaws.classList.remove('is-active');
    });

    btnHistory.addEventListener('click', () => {
        engine.audio.playClick();
        const open = historyModal.classList.toggle('is-hidden');
        btnHistory.classList.toggle('is-active', !open);
        if (!open) {
            lawsModal.classList.add('is-hidden');
            rankingModal.classList.add('is-hidden');
            btnLaws.classList.remove('is-active');
            btnRanking.classList.remove('is-active');
            renderHistory();
        }
    });
    btnCloseHistory.addEventListener('click', () => {
        historyModal.classList.add('is-hidden');
        btnHistory.classList.remove('is-active');
    });

    btnRanking.addEventListener('click', () => {
        engine.audio.playClick();
        const open = rankingModal.classList.toggle('is-hidden');
        btnRanking.classList.toggle('is-active', !open);
        if (!open) {
            lawsModal.classList.add('is-hidden');
            historyModal.classList.add('is-hidden');
            btnLaws.classList.remove('is-active');
            btnHistory.classList.remove('is-active');
            renderRanking();
        }
    });
    btnCloseRanking.addEventListener('click', () => {
        rankingModal.classList.add('is-hidden');
        btnRanking.classList.remove('is-active');
    });

    // Speed & utility controls
    speedButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            engine.audio.playClick();
            engine.setSpeed(Number(btn.dataset.speed));
        });
    });
    updateSpeedUI(engine.speed);

    btnGrid.addEventListener('click', () => {
        engine.audio.playClick();
        engine.toggleGrid();
    });
    btnZones.addEventListener('click', () => {
        engine.audio.playClick();
        engine.toggleZones();
        btnZones.classList.toggle('is-active', engine.renderer.showZones);
    });
    btnFit.addEventListener('click', () => {
        engine.audio.playClick();
        engine.camera.fitToWorld();
    });
    const confirmAction = (viMsg, enMsg, itMsg) => {
        const msg = i18n.lang === 'vi' ? viMsg : i18n.lang === 'it' ? itMsg : enMsg;
        return window.confirm(msg);
    };
    let lastConfirmedPreset = presetSelect.value || 'continents';
    btnNewWorld.addEventListener('click', () => {
        if (!confirmAction(
            'Tạo thế giới mới? Tiến trình chưa lưu sẽ bị mất.',
            'Generate a new world? Unsaved progress will be lost.',
            'Generare un nuovo mondo? I progressi non salvati andranno persi.'
        )) return;
        engine.audio.playPresetSelect();
        lastConfirmedPreset = presetSelect.value;
        engine.regenerateWorld(presetSelect.value);
        showToast(t('toast.newWorld'));
    });
    presetSelect.addEventListener('change', () => {
        if (!confirmAction(
            'Đổi loại bản đồ sẽ tạo lại thế giới. Bạn có chắc không?',
            'Changing the map preset will regenerate the world. Continue?',
            'Cambiare tipo di mappa rigenererà il mondo. Continuare?'
        )) {
            presetSelect.value = lastConfirmedPreset;
            return;
        }
        engine.audio.playClick();
        lastConfirmedPreset = presetSelect.value;
        engine.regenerateWorld(presetSelect.value);
        showToast(`${t('toast.preset')}: ${t(`preset.${presetSelect.value}`)}`);
    });
    btnClearAll.addEventListener('click', () => {
        if (!confirmAction(
            'Xóa sạch toàn bộ thế giới hiện tại?',
            'Clear the entire current world?',
            'Cancellare l’intero mondo attuale?'
        )) return;
        engine.audio.playClick();
        engine.clearAll();
        showToast(t('toast.cleared'));
    });

    // Volume sliders (master / effects / music / ambience), persisted by the audio engine.
    for (const input of document.querySelectorAll('.hud-menu-vol input[data-vol]')) {
        const ch = input.dataset.vol;
        const out = input.parentElement.querySelector('output');
        const show = () => {
            if (out) out.textContent = input.value;
        };
        input.value = String(Math.round(engine.audio.getVolume(ch) * 100));
        show();
        input.addEventListener('input', () => {
            engine.audio.unlock();
            engine.audio.setVolume(ch, Number(input.value) / 100);
            show();
        });
        input.addEventListener('change', () => {
            if (ch === 'sfx' || ch === 'master') engine.audio.playClick();
        });
    }

    btnSound.addEventListener('click', () => {
        engine.audio.toggleMute();
        updateSoundBtn();
    });
    btnMusic.addEventListener('click', () => {
        engine.audio.toggleBgm();
        updateMusicBtn();
    });
    btnFlashMode?.addEventListener('click', () => {
        const cur = engine.vfx?.flashMode || 'full';
        const next = FLASH_MODES[(FLASH_MODES.indexOf(cur) + 1) % FLASH_MODES.length];
        engine.vfx?.setFlashMode?.(next);
        try { localStorage.setItem(FLASH_MODE_KEY, next); } catch { /* ignore */ }
        engine.audio.playClick();
        updateFlashBtn();
    });
    window.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
        if (titleScreen?.isActive() || isHelpOpen()) return;
        const k = e.key.toLowerCase();
        if (k === 'm' && !e.repeat) {
            engine.audio.toggleMute();
            updateSoundBtn();
        } else if (k === 'b' && !e.repeat) {
            engine.audio.toggleBgm();
            updateMusicBtn();
        }
    });

    // Save / Load / Export / Import
    btnSave.addEventListener('click', () => {
        try {
            SaveManager.saveToLocalStorage(engine);
            engine.audio.playSaveChime?.();
            showToast(t('toast.saved'));
        } catch (err) {
            showToast(`${t('toast.saveFailed')}: ${err.message}`);
        }
    });
    btnLoad.addEventListener('click', () => {
        if (!confirmAction(
            'Tải bản lưu sẽ ghi đè thế giới hiện tại. Tiếp tục?',
            'Loading a save will overwrite the current world. Continue?',
            'Caricare un salvataggio sovrascriverà il mondo attuale. Continuare?'
        )) return;
        try {
            SaveManager.loadFromLocalStorage(engine);
            lastConfirmedPreset = engine.world.preset;
            presetSelect.value = engine.world.preset;
            engine.audio.playLoadWhoosh?.();
            showToast(t('toast.loaded'));
        } catch (err) {
            if (err?.code === 'NO_SAVE') {
                showToast(t('toast.noSave'));
            } else {
                console.error('[RE.Rinascita] Load failed:', err);
                showToast(`${t('toast.loadFailed')}: ${err.message}`);
            }
        }
    });
    btnExport.addEventListener('click', () => {
        SaveManager.exportToJson(engine);
        engine.audio.playClick();
        showToast(t('toast.exported'));
    });
    btnImport.addEventListener('click', () => fileImport.click());
    fileImport.addEventListener('change', async () => {
        const file = fileImport.files?.[0];
        if (!file) return;
        try {
            await SaveManager.importFromJson(engine, file);
            presetSelect.value = engine.world.preset;
            if (titleScreen?.isActive()) {
                titleScreen.exit();
                swoopIntoWorld();
            }
            engine.audio.playClick();
            showToast(t('toast.imported'));
        } catch (err) {
            showToast(`${t('toast.importFailed')}: ${err.message}`);
        } finally {
            fileImport.value = '';
        }
    });

    const updateModeButtons = (toolId) => {
        btnPan.classList.toggle('is-active', toolId === 'pan');
        btnTarget.classList.toggle('is-active', toolId === 'inspect');
        btnPan.setAttribute('aria-pressed', toolId === 'pan' ? 'true' : 'false');
        btnTarget.setAttribute('aria-pressed', toolId === 'inspect' ? 'true' : 'false');
        markActiveTool(toolId);
    };
    engine.onToolChange = updateModeButtons;

    btnPan.addEventListener('click', () => {
        engine.audio.playClick();
        engine.setTool('pan');
        markActiveTool('pan');
    });
    btnTarget.addEventListener('click', () => {
        engine.audio.playClick();
        engine.setTool('inspect');
        markActiveTool('inspect');
    });
    btnFollow.addEventListener('click', () => {
        engine.audio.playClick();
        const following = engine.toggleFollowTarget();
        btnFollow.classList.toggle('is-active', following);
        btnFollow.textContent = following ? t('btn.following') : t('btn.follow');
    });

    btnCloseInspector.addEventListener('click', () => {
        engine.inspectedTile = null;
        engine.inspectedEntity = null;
        engine.followTarget = false;
        btnFollow.classList.remove('is-active');
        btnFollow.textContent = t('btn.follow');
        renderInspector(null);
    });

    applyTranslations();

    // Camera swoop from a wide shot down into the freshly chosen world
    const swoopIntoWorld = () => {
        engine.camera.fitToWorld();
        const targetZoom = engine.camera.zoom;
        const startZoom = Math.max(engine.camera.minZoom, targetZoom * 0.76);
        engine.camera.zoom = startZoom;
        engine.camera.clamp();
        const swoopStart = performance.now();
        const swoopDuration = 1050;
        const animateSwoop = (now) => {
            const p = Math.min(1, (now - swoopStart) / swoopDuration);
            const eased = 1 - Math.pow(1 - p, 3);
            engine.camera.zoom = startZoom + (targetZoom - startZoom) * eased;
            engine.camera.clamp();
            if (p < 1) requestAnimationFrame(animateSwoop);
        };
        requestAnimationFrame(animateSwoop);
    };

    /** Newest of the manual save and the autosave (by savedAt). */
    const readLatestSave = () => {
        try { return SaveManager.readLatestRaw(); } catch { return null; }
    };

    titleScreen = mountTitleScreen({
        root: titleRoot,
        engine,
        i18n,
        hasSave: () => Boolean(readLatestSave()),
        onGenesis: (preset, seed) => {
            engine.audio.unlock();
            if (!engine.audio.bgmMuted) engine.audio.startBgm();
            engine.regenerateWorld(preset, seed);
            presetSelect.value = preset;
            lastConfirmedPreset = preset;
            swoopIntoWorld();
        },
        onContinue: () => {
            const raw = readLatestSave();
            if (!raw) return false;
            try {
                SaveManager.deserialize(engine, JSON.parse(raw));
                presetSelect.value = engine.world.preset;
                lastConfirmedPreset = engine.world.preset;
                engine.audio.playLoadWhoosh?.();
                swoopIntoWorld();
                showToast(t('toast.loaded'));
                return true;
            } catch (err) {
                console.error('[RE.Rinascita] Continue failed:', err);
                showToast(`${t('toast.loadFailed')}: ${err.message}`);
                return false;
            }
        },
        onLoadFile: () => fileImport.click(),
        onLangChange: (lang) => {
            if (i18n.setLang(lang)) applyTranslations();
        },
    });
    engine.isTitleActive = () => Boolean(titleScreen?.isActive()); // title theme while it is up

    // Photo Mode (F): hide/show all HUD chrome to admire the living pixel world
    window.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
        if (e.key === 'f' || e.key === 'F') {
            if (titleScreen?.isActive()) return;
            document.body.classList.toggle('is-photo-mode');
            const on = document.body.classList.contains('is-photo-mode');
            if (!on) {
                const offMsg = i18n.lang === 'vi'
                    ? 'Đã tắt chế độ Chụp Ảnh (F)'
                    : i18n.lang === 'it'
                    ? 'Modalità Foto DISATTIVATA (F)'
                    : 'Photo Mode OFF (F)';
                showToast(offMsg);
            }
        }
    });

    // Silent Autosave every 60 seconds once inside the live world (warns once per failure streak)
    let autosaveFailing = false;
    setInterval(() => {
        if (!titleScreen?.isActive() && engine.ai.entities.length > 0) {
            const ok = SaveManager.saveAutosave(engine);
            if (!ok && !autosaveFailing) showToast(t('toast.autosaveFailed'));
            autosaveFailing = !ok;
        }
    }, 60000);

    // Web fonts need no terrain invalidation: the baked terrain chunks hold no text, and every canvas
    // label (village names, tags, vessel crews) is drawn each frame with the current font.

    engine.start();
    window.reRinascita = engine;
    window.worldBoxMini = engine;
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
