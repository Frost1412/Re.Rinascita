/**
 * Application entry point for RE.Rinascita:
 * Wires clean WorldBox-inspired floating HUD, World Laws modal, History Chronicle,
 * Entity/Village/Tile Inspector (with Traits, Roles & Leveling), trilingual i18n
 * (VI / EN / IT), visual dot brush selector, Lo-Fi BGM & SFX, and Save/Load/Export.
 */

import { CONFIG, PALETTE, TOOLS, WORLD_PRESETS } from './config.js?v=26.0';
import { Engine } from './engine.js?v=26.0';
import { SaveManager } from './saveManager.js?v=26.0';
import { I18n } from './i18n.js?v=26.0';
import { TRAIT_DEFS, ALL_EDITABLE_TRAITS, PERSONALITY_DEFS } from './race.js';
import { getIcon } from './icons.js?v=9.0';
import { MAX_TECH_TIER, getTechName } from './techTree.js';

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
    const eventIconFor = (textKey) => {
        if (textKey === 'event.war' || textKey === 'event.coup' || textKey === 'event.rebellion' || textKey === 'event.conquest') return getIcon('event_war');
        if (textKey === 'event.peace') return getIcon('event_peace');
        if (textKey === 'event.village' || textKey === 'event.boats' || textKey === 'event.trade') return getIcon('village');
        if (textKey === 'event.crabzilla') return getIcon('crabzilla');
        if (textKey === 'event.ufo') return getIcon('ufo');
        if (textKey === 'event.blessed' || textKey === 'event.succession' || textKey === 'event.goldenRuler') return getIcon('crown');
        if (textKey === 'event.rulerDied' || textKey === 'event.weakRuler') return getIcon('skeleton');
        if (textKey === 'event.nuke' || textKey === 'event.phoenixRebirth') return getIcon('nuke');
        if (textKey === 'event.tech' || textKey === 'event.age') return getIcon('inspire');
        if (textKey === 'event.festival' || textKey === 'event.seasonCycle' || textKey === 'event.groveSinging' || textKey === 'event.replant' || textKey === 'event.breeding') return getIcon('tab_flora');
        if (textKey === 'event.oreVein') return getIcon('tab_terrain');
        if (textKey === 'event.scoutReport') return getIcon('target');
        return getIcon('tab_blessings');
    };
    const eventVariantFor = (textKey) => {
        if (
            textKey === 'event.war' ||
            textKey === 'event.coup' ||
            textKey === 'event.rebellion' ||
            textKey === 'event.conquest' ||
            textKey === 'event.rulerDied' ||
            textKey === 'event.weakRuler' ||
            textKey === 'event.crabzilla' ||
            textKey === 'event.nuke'
        ) return 'war';
        if (
            textKey === 'event.peace' ||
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
    const hudHint = document.getElementById('hudHint');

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

    const loadingScreen = document.getElementById('loadingScreen');
    const portalTransition = document.getElementById('portalTransition');
    const loadingBar = document.getElementById('loadingBar');
    const loadingText = document.getElementById('loadingText');
    const btnEnterWorld = document.getElementById('btnEnterWorld');
    const worldPreviewCanvas = document.getElementById('worldPreviewCanvas');
    const btnRerollSeed = document.getElementById('btnRerollSeed');
    const loadingPresetCards = document.querySelectorAll('.preset-card');

    let currentLoaderKey = 'loading.step1';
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
                const rx = Number(row.dataset.rankX);
                const ry = Number(row.dataset.rankY);
                if (!Number.isNaN(rx) && !Number.isNaN(ry)) {
                    engine.camera.x = (rx + 0.5) * engine.world.tileSize;
                    engine.camera.y = (ry + 0.5) * engine.world.tileSize;
                    engine.camera.clamp();
                }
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
                let detail = ev.payload;
                if (ev.textKey === 'event.age') detail = t(`age.${ev.payload}`);
                else if (ev.textKey === 'event.seasonCycle' && typeof ev.payload === 'string' && ev.payload.startsWith('#')) {
                    const idx = (parseInt(ev.payload.slice(1), 10) - 1) & 3;
                    detail = t(`season.${SEASON_IDS[idx] || 'spring'}`);
                }
                const icon = HISTORY_ICON_MAP[ev.icon] || ev.icon || '📜';
                const hasPos = typeof ev.x === 'number' && typeof ev.y === 'number';
                const attrs = hasPos ? ` data-ev-x="${ev.x}" data-ev-y="${ev.y}" style="cursor:pointer;gap:6px;display:flex;align-items:center"` : ` style="gap:6px;display:flex;align-items:center"`;
                return `<div class="history-item"${attrs} title="${hasPos ? t('history.jumpHint') : ''}"><span>${icon}</span><span class="history-year">Y${ev.year}</span><span style="flex:1;min-width:0">${t(ev.textKey)}${detail ? `: ${detail}` : ''}${hasPos ? ' 📍' : ''}</span></div>`;
            })
            .join('');
        historyList.querySelectorAll('[data-ev-x]').forEach((row) => {
            row.addEventListener('click', () => {
                const ex = Number(row.dataset.evX);
                const ey = Number(row.dataset.evY);
                if (!Number.isNaN(ex) && !Number.isNaN(ey)) {
                    engine.camera.x = (ex + 0.5) * engine.world.tileSize;
                    engine.camera.y = (ey + 0.5) * engine.world.tileSize;
                    engine.camera.clamp();
                }
            });
        });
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
                    ${entity.guild ? `<div class="insp-row"><span>${t('insp.guild')}</span><strong>${t(`guild.${entity.guild}`)}${entity.clanName ? ` · ${entity.clanName}` : ''}</strong></div>` : ''}
                    ${entity.relic ? `<div class="insp-row"><span>${t('insp.relic')}</span><strong style="color:#ffd166">⚔ ${entity.relic.name} (+${entity.relic.atkBonus} · ${entity.relic.villageName} Y${entity.relic.year})</strong></div>` : ''}
                    <div class="insp-row"><span>${t('insp.gear')}</span><strong>${t(`gear.${entity.getGearTier?.(engine.ai) || 'wood'}`)}</strong></div>
                    <div class="insp-row"><span>${t('insp.inv')}</span><strong>${entity.inventory.wood}/${entity.inventory.stone}/${entity.inventory.food}</strong></div>
                    <div class="trait-editor-grid">${ALL_EDITABLE_TRAITS.map((id) => `<button type="button" class="trait-toggle${entity.traits.includes(id) ? ' is-on' : ''}" data-trait-id="${id}" title="${t(`trait.${id}`)}">${TRAIT_DEFS[id]?.icon ?? ''} ${t(`trait.${id}`)}</button>`).join('')}</div>
                </div>
            `);
        }

        if (village) {
            const status = village.isAtWar() ? t('status.war') : t('status.peace');
            const eraLabel = getTechName(village.race, village.techLevel, i18n.lang);
            const techProgress = village.nextTechCost > 0 ? ` (${village.techPoints}/${village.nextTechCost})` : ' (MAX)';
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
                    <div class="insp-row"><span>${t('insp.resources')}</span><strong>${village.resources.wood} / ${village.resources.stone}</strong></div>
                    <div class="insp-row"><span>${t('insp.rare')}</span><strong>${village.resources.iron}/${village.resources.gold}/${village.resources.crystal}</strong></div>
                    <div class="insp-row"><span>${t('insp.food')}</span><strong>${village.resources.food}</strong></div>
                    <div class="insp-row"><span>${t('insp.status')}</span><strong>${status}</strong></div>
                    <div class="insp-row"><span>${t('insp.ruler')}</span><strong>${village.leaderName || '--'} · ${village.dynastyName || ''} (${t(`ruler.${village.rulerStatus || 'stable'}`)})</strong></div>
                    <div class="insp-row"><span>${t('insp.stability')}</span><strong>${Math.round(village.stability ?? 75)}% · #${village.successionCount ?? 1}</strong></div>
                    <div class="insp-row"><span>${t('insp.decree')}</span><strong>${t(`decree.${village.activeDecree || 'expand_realm'}`)} · ${t('insp.tax')}: ${t(`tax.${village.taxRate || 'normal'}`)}</strong></div>
                    <div class="insp-row"><span>${t('insp.doctrine')}</span><strong>${t(`doctrine.${village.doctrine || 'expansionist'}`)}</strong></div>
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

    const engine = new Engine(canvas, {
        onStatsUpdate: (stats) => {
            elFps.textContent = stats.fps;
            elYear.textContent = stats.year;
            elZoom.textContent = `${stats.zoom.toFixed(2)}x`;
            elSeed.textContent = `#${stats.seed}`;
            elPop.textContent = stats.entities ?? 0;
            elVillages.textContent = stats.villages ?? 0;
            elFires.textContent = stats.fires ?? 0;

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
                            const detail = ev.textKey === 'event.age' ? t(`age.${ev.payload}`) : ev.payload;
                            pushEventPopup(eventIconFor(ev.textKey), ev.year, t(ev.textKey), detail, eventVariantFor(ev.textKey));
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
    const renderToolDock = (tabId) => {
        activeTab = tabId;
        toolDock.innerHTML = '';
        TOOLS.filter((tool) => toolBelongsToTab(tool, tabId)).forEach((tool) => {
            const label = t(`tool.${tool.id}`);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tool-btn';
            btn.dataset.tool = tool.id;
            btn.title = label + (tool.hotkey ? ` (${tool.hotkey})` : '');
            btn.innerHTML = `
                <span class="tool-icon">${getIcon(tool.id)}</span>
                <span class="tool-label">${label}</span>
            `;
            btn.addEventListener('click', () => {
                engine.audio.playClick();
                engine.setTool(tool.id);
                toolDock.querySelectorAll('.tool-btn').forEach((b) => {
                    b.classList.toggle('is-active', b.dataset.tool === tool.id);
                });
            });
            if (tool.id === engine.activeTool) {
                btn.classList.add('is-active');
            }
            toolDock.appendChild(btn);
        });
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
        btnSound.innerHTML = getIcon(muted ? 'sfx_off' : 'sfx_on');
        btnSound.classList.toggle('is-active', !muted);
        btnSound.title = muted ? t('tip.sfxOff') : t('tip.sfxOn');
    };
    const updateMusicBtn = () => {
        const muted = engine.audio.bgmMuted;
        btnMusic.innerHTML = getIcon(muted ? 'bgm_off' : 'bgm_on');
        btnMusic.classList.toggle('is-active', !muted);
        btnMusic.title = muted ? t('tip.bgmOff') : t('tip.bgmOn');
    };

    let previewPreset = 'continents';
    let previewSeed = Math.floor(Math.random() * 999999) + 1;
    const previewCtx = worldPreviewCanvas.getContext('2d', { alpha: false });
    previewCtx.imageSmoothingEnabled = false;

    const renderWorldPreview = () => {
        // Generate exact target world & downsample crisply to 80x80 mini-map preview
        engine.world.generate(previewPreset, previewSeed);
        const pw = worldPreviewCanvas.width;
        const ph = worldPreviewCanvas.height;
        const sx = engine.world.width / pw;
        const sy = engine.world.height / ph;

        for (let py = 0; py < ph; py++) {
            const wy = Math.min(engine.world.height - 1, Math.floor(py * sy));
            for (let px = 0; px < pw; px++) {
                const wx = Math.min(engine.world.width - 1, Math.floor(px * sx));
                const tile = engine.world.tiles[wy][wx];
                previewCtx.fillStyle = PALETTE[tile.type] || '#132a38';
                previewCtx.fillRect(px, py, 1, 1);
            }
        }
        btnRerollSeed.textContent = `🎲 #${previewSeed}`;
        presetSelect.value = previewPreset;
        loadingPresetCards.forEach((c) => {
            c.classList.toggle('is-active', c.dataset.preset === previewPreset);
        });
    };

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

        loadingText.textContent = t(currentLoaderKey);
        const enterLbl = btnEnterWorld.querySelector('.enter-btn-label');
        if (enterLbl) enterLbl.textContent = t('loading.enter');
        else btnEnterWorld.textContent = t('loading.enter');
        btnRerollSeed.title = t('loading.reroll');
        loadingPresetCards.forEach((card) => {
            const id = card.dataset.preset;
            card.textContent = `${presetIcons[id] ?? '🌍'} ${getPresetLabel(id)}`;
        });

        lblYear.textContent = t('stat.year').slice(0, 1);
        lblBrush.textContent = t('label.brush');
        lblInspectorTitle.textContent = t('insp.title');
        lblLawsTitle.textContent = t('laws.title');
        lblHistoryTitle.textContent = t('history.title');
        lblRankingTitle.textContent = t('ranking.title');
        hudHint.textContent = t('hud.hint');

        btnSave.title = t('tip.save');
        btnLoad.title = t('tip.load');
        btnExport.title = t('tip.export');
        btnImport.title = t('tip.import');
        btnLaws.title = t('tip.laws');
        btnHistory.title = t('tip.history');
        btnRanking.title = t('tip.ranking');
        btnPan.title = t('tip.pan');
        btnTarget.title = t('tip.target');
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
            btn.innerHTML = `${getIcon(tabIconMap[id])} ${t(`tab.${id}`)}`;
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
            engine.audio.playClick();
            tabButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
            renderToolDock(btn.dataset.tab);
        });
    });

    // Visual circular dot brush size selector (1, 3, 5, 7)
    const dotSizes = { 1: 5, 3: 9, 5: 13, 7: 17 };
    CONFIG.BRUSH_SIZES.forEach((size) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'brush-btn';
        btn.dataset.size = String(size);
        btn.title = `${size}×${size}`;
        const d = dotSizes[size] ?? 10;
        btn.innerHTML = `<span class="brush-dot" style="width:${d}px;height:${d}px"></span>`;
        btn.addEventListener('click', () => {
            engine.audio.playClick();
            engine.setBrushSize(size);
            brushGroup.querySelectorAll('.brush-btn').forEach((b) => {
                b.classList.toggle('is-active', Number(b.dataset.size) === size);
            });
        });
        if (size === engine.brushSize) {
            btn.classList.add('is-active');
        }
        brushGroup.appendChild(btn);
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
        engine.audio.playClick();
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

    btnSound.addEventListener('click', () => {
        engine.audio.toggleMute();
        updateSoundBtn();
    });
    btnMusic.addEventListener('click', () => {
        engine.audio.toggleBgm();
        updateMusicBtn();
    });
    window.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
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
        } catch {
            showToast(t('toast.noSave'));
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
    };
    engine.onToolChange = updateModeButtons;

    btnPan.addEventListener('click', () => {
        engine.audio.playClick();
        engine.setTool('pan');
        toolDock.querySelectorAll('.tool-btn').forEach((b) => b.classList.remove('is-active'));
    });
    btnTarget.addEventListener('click', () => {
        engine.audio.playClick();
        engine.setTool('inspect');
        toolDock.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.tool === 'inspect'));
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
    renderWorldPreview();

    loadingPresetCards.forEach((card) => {
        card.addEventListener('click', () => {
            engine.audio.playPresetSelect?.();
            previewPreset = card.dataset.preset;
            renderWorldPreview();
        });
    });

    btnRerollSeed.addEventListener('click', () => {
        engine.audio.playRerollDice?.();
        previewSeed = Math.floor(Math.random() * 999999) + 1;
        renderWorldPreview();
    });

    // Loading screen sequence with Enter World trigger to unlock Web Audio & Lo-Fi BGM
    const stages = [
        { pct: 32, key: 'loading.step1' },
        { pct: 68, key: 'loading.step2' },
        { pct: 100, key: 'loading.step3' },
    ];
    let stageIdx = 0;
    const stepLoader = () => {
        const s = stages[stageIdx++];
        if (!s) return;
        currentLoaderKey = s.key;
        loadingBar.style.width = `${s.pct}%`;
        loadingText.textContent = t(s.key);
        if (stageIdx < stages.length) {
            setTimeout(stepLoader, 240);
        } else {
            btnEnterWorld.classList.remove('is-hidden');
        }
    };
    stepLoader();

    let enteringWorld = false;
    const enterWorld = () => {
        if (enteringWorld) return;
        enteringWorld = true;

        engine.audio.unlock();
        if (!engine.audio.bgmMuted) {
            engine.audio.startBgm();
        }
        engine.audio.playVillageFounded();

        // Seed starter races & wildlife onto the exact previewed world!
        engine.ai.seedStarterWorld();
        engine.camera.fitToWorld();
        const targetZoom = engine.camera.zoom;
        const startZoom = Math.max(engine.camera.minZoom, targetZoom * 0.76);
        engine.camera.zoom = startZoom;
        engine.camera.clamp();

        // Trigger golden portal flash & graceful loading card zoom-out
        portalTransition.classList.remove('is-playing');
        void portalTransition.offsetWidth; // Force reflow for clean replay
        portalTransition.classList.add('is-playing');
        loadingScreen.classList.add('is-entering');

        // Smooth camera swoop-in (ease-out cubic) descending into the living world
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

        setTimeout(() => {
            loadingScreen.classList.add('is-done');
            loadingScreen.classList.remove('is-entering');
        }, 700);
    };
    btnEnterWorld.addEventListener('click', enterWorld);
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !loadingScreen.classList.contains('is-done') && !btnEnterWorld.classList.contains('is-hidden')) {
            enterWorld();
        }
    });

    // Ambient golden motes & volcanic embers on the title screen (auto-stops on enter)
    const fxCanvas = document.getElementById('loadingFxCanvas');
    if (fxCanvas && loadingScreen) {
        const fxCtx = fxCanvas.getContext('2d');
        const resizeFx = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            fxCanvas.width = Math.floor(window.innerWidth * dpr);
            fxCanvas.height = Math.floor(window.innerHeight * dpr);
            fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resizeFx();
        window.addEventListener('resize', resizeFx);

        const particles = [];
        const totalMotes = 46;
        for (let i = 0; i < totalMotes; i++) {
            const isEmber = i < 16;
            particles.push({
                kind: isEmber ? 'ember' : 'mote',
                x: isEmber ? (0.62 + Math.random() * 0.28) * window.innerWidth : Math.random() * window.innerWidth,
                y: Math.random() * window.innerHeight,
                r: isEmber ? (1.2 + Math.random() * 2.2) : (1.0 + Math.random() * 2.4),
                vx: isEmber ? (-8 + Math.random() * 18) : (-6 + Math.random() * 12),
                vy: isEmber ? -(18 + Math.random() * 28) : -(4 + Math.random() * 12),
                phase: Math.random() * Math.PI * 2,
                alpha: isEmber ? (0.45 + Math.random() * 0.5) : (0.2 + Math.random() * 0.45),
            });
        }

        let fxLast = performance.now();
        let fxRaf = 0;
        const tickFx = (now) => {
            if (loadingScreen.classList.contains('is-done')) {
                window.removeEventListener('resize', resizeFx);
                cancelAnimationFrame(fxRaf);
                fxCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
                return;
            }
            const dt = Math.min(0.05, (now - fxLast) / 1000);
            fxLast = now;
            const w = window.innerWidth;
            const h = window.innerHeight;
            fxCtx.clearRect(0, 0, w, h);

            for (let i = 0; i < particles.length; i++) {
                const p = particles[i];
                p.phase += dt * 1.9;
                p.x += (p.vx + Math.sin(p.phase) * 9) * dt;
                p.y += p.vy * dt;
                if (p.y < -12) {
                    p.y = h + 10;
                    p.x = p.kind === 'ember' ? (0.60 + Math.random() * 0.30) * w : Math.random() * w;
                }
                if (p.x < -12) p.x = w + 10;
                if (p.x > w + 12) p.x = -10;

                const twinkle = 0.65 + 0.35 * Math.sin(p.phase * 2.1);
                const a = p.alpha * twinkle;
                fxCtx.beginPath();
                fxCtx.arc(p.x, p.y, p.r * 2.1, 0, Math.PI * 2);
                fxCtx.fillStyle = p.kind === 'ember'
                    ? `rgba(255, 138, 52, ${(a * 0.36).toFixed(3)})`
                    : `rgba(255, 224, 130, ${(a * 0.28).toFixed(3)})`;
                fxCtx.fill();

                fxCtx.beginPath();
                fxCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                fxCtx.fillStyle = p.kind === 'ember'
                    ? `rgba(255, 206, 118, ${a.toFixed(3)})`
                    : `rgba(255, 245, 200, ${a.toFixed(3)})`;
                fxCtx.fill();
            }
            fxRaf = requestAnimationFrame(tickFx);
        };
        fxRaf = requestAnimationFrame(tickFx);
    }

    // Photo Mode (F): hide/show all HUD chrome to admire the living pixel world
    window.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
        if (e.key === 'f' || e.key === 'F') {
            if (!loadingScreen.classList.contains('is-done')) return;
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

    // Silent Autosave every 60 seconds once inside the live world
    setInterval(() => {
        if (loadingScreen && loadingScreen.classList.contains('is-done') && engine.ai.entities.length > 0) {
            SaveManager.saveAutosave(engine);
        }
    }, 60000);

    // Ensure Canvas Vietnamese labels re-render crisply once web fonts finish loading
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
            engine.world.needsFullRedraw = true;
        });
    }

    engine.start();
    window.reRinascita = engine;
    window.worldBoxMini = engine;
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
