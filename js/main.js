/**
 * Application entry point for RE.Rinascita:
 * Initializes Engine, trilingual i18n (VI / EN / IT), Loading Screen,
 * retro categorized toolbar, Entity/Village/Tile inspector, audio toggles,
 * and Save/Load/Export/Import controls.
 */

import { CONFIG, TOOLS, WORLD_PRESETS } from './config.js';
import { Engine } from './engine.js';
import { SaveManager } from './saveManager.js';
import { I18n } from './i18n.js';

const TAB_CATEGORIES = Object.freeze({
    terrain: ['sculpt', 'terrain', 'power'],
    life: ['entity'],
    disasters: ['nature', 'destroy'],
    blessings: ['divine', 'utility'],
});

const TAB_TOOL_OVERRIDES = Object.freeze({
    rain: 'blessings',
    fire: 'disasters',
    lava: 'terrain',
});

function toolBelongsToTab(tool, tabId) {
    if (TAB_TOOL_OVERRIDES[tool.id]) {
        return TAB_TOOL_OVERRIDES[tool.id] === tabId;
    }
    return TAB_CATEGORIES[tabId]?.includes(tool.category) ?? false;
}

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
    const elPopHuman = document.getElementById('popHuman');
    const elPopElf = document.getElementById('popElf');
    const elPopDwarf = document.getElementById('popDwarf');
    const elPopOrc = document.getElementById('popOrc');
    const elToast = document.getElementById('hudToast');

    const lblYear = document.getElementById('lblYear');
    const lblPop = document.getElementById('lblPop');
    const lblVillages = document.getElementById('lblVillages');
    const lblFires = document.getElementById('lblFires');
    const lblBrush = document.getElementById('lblBrush');
    const lblInspectorTitle = document.getElementById('lblInspectorTitle');
    const hudHint = document.getElementById('hudHint');

    const speedButtons = document.querySelectorAll('[data-speed]');
    const tabButtons = document.querySelectorAll('.tab-btn');
    const langButtons = document.querySelectorAll('[data-lang]');
    const btnGrid = document.getElementById('btnGrid');
    const btnZones = document.getElementById('btnZones');
    const btnFit = document.getElementById('btnFit');
    const btnSound = document.getElementById('btnSound');
    const btnMusic = document.getElementById('btnMusic');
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

    const loadingScreen = document.getElementById('loadingScreen');
    const loadingBar = document.getElementById('loadingBar');
    const loadingText = document.getElementById('loadingText');
    const btnEnterWorld = document.getElementById('btnEnterWorld');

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

    const renderInspector = (tile, entity = engine.inspectedEntity) => {
        if (!tile) {
            inspectorCard.classList.add('is-hidden');
            return;
        }
        const village = tile.zoneOwner !== null ? engine.ai.getVillage(tile.zoneOwner) : null;
        const building = engine.ai.getBuildingAt(tile.x, tile.y);
        const sections = [];

        if (entity && entity.isAlive()) {
            const entVillage = entity.villageId !== null ? engine.ai.getVillage(entity.villageId) : null;
            const stateLabel = t(`state.${entity.state}`);
            const status = entity.infected ? `${stateLabel} (${t('status.infected')})` : stateLabel;
            sections.push(`
                <div class="insp-section">
                    <div class="insp-section-title">${t('insp.entity')}: ${entity.name}</div>
                    <div class="insp-row"><span>${t('insp.race')}</span><strong>${t(`race.${entity.race}`)}</strong></div>
                    <div class="insp-row"><span>${t('insp.age')}</span><strong>${Math.floor(entity.age)} / ${Math.floor(entity.maxAge)}</strong></div>
                    <div class="insp-row"><span>${t('insp.hp')}</span><strong>${Math.ceil(entity.hp)} / ${entity.maxHp}</strong></div>
                    <div class="insp-row"><span>${t('insp.kills')}</span><strong>${entity.kills}</strong></div>
                    <div class="insp-row"><span>${t('insp.status')}</span><strong>${status}</strong></div>
                    <div class="insp-row"><span>${t('insp.villageLabel')}</span><strong>${entVillage ? entVillage.name : t('insp.wild')}</strong></div>
                    <div class="insp-row"><span>${t('insp.inv')}</span><strong>${entity.inventory.wood}/${entity.inventory.stone}/${entity.inventory.food}</strong></div>
                </div>
            `);
        }

        if (village) {
            const status = village.isAtWar() ? t('status.war') : t('status.peace');
            sections.push(`
                <div class="insp-section">
                    <div class="insp-section-title">${t('insp.village')}: ${village.name}</div>
                    <div class="insp-row"><span>${t('insp.kingdom')}</span><strong>${t(`race.${village.race}`)}</strong></div>
                    <div class="insp-row"><span>${t('insp.pop')}</span><strong>${village.population} / ${village.maxPop}</strong></div>
                    <div class="insp-row"><span>${t('insp.resources')}</span><strong>${village.resources.wood} / ${village.resources.stone}</strong></div>
                    <div class="insp-row"><span>${t('insp.food')}</span><strong>${village.resources.food}</strong></div>
                    <div class="insp-row"><span>${t('insp.status')}</span><strong>${status}</strong></div>
                    <div class="insp-row"><span>${t('insp.buildings')}</span><strong>${village.buildings.length}</strong></div>
                </div>
            `);
        }

        sections.push(`
            <div class="insp-section">
                <div class="insp-section-title">${t('insp.tile')} (${tile.x}, ${tile.y})</div>
                <div class="insp-row"><span>${t('insp.biome')}</span><strong>${t(`biome.${tile.type}`)}</strong></div>
                <div class="insp-row"><span>${t('insp.tempElev')}</span><strong>${tile.temperature.toFixed(2)} / ${tile.elevation.toFixed(2)}</strong></div>
                <div class="insp-row"><span>${t('insp.fire')}</span><strong>${tile.isBurning ? `${t('insp.fireYes')} (${tile.fireDuration})` : t('insp.fireNo')}</strong></div>
                ${building ? `<div class="insp-row"><span>${t('insp.building')}</span><strong>${t(`building.${building.type}`)}</strong></div>` : ''}
            </div>
        `);

        inspectorBody.innerHTML = sections.join('');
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

            if (stats.popByRace) {
                elPopHuman.textContent = stats.popByRace.human;
                elPopElf.textContent = stats.popByRace.elf;
                elPopDwarf.textContent = stats.popByRace.dwarf;
                elPopOrc.textContent = stats.popByRace.orc;
            }

            if (stats.hoverTile) {
                elCoords.textContent = `${stats.hoverTile.x}, ${stats.hoverTile.y}`;
                elBiome.textContent = t(`biome.${stats.hoverTile.type}`);
            } else {
                elCoords.textContent = '--, --';
                elBiome.textContent = '--';
            }

            if (engine.inspectedTile) {
                renderInspector(engine.inspectedTile, engine.inspectedEntity);
            }
        },
        onInspectTile: renderInspector,
        onSpeedChange: updateSpeedUI,
        onGridChange: (showGrid) => btnGrid.classList.toggle('is-active', showGrid),
    });

    // Categorized toolbar builder
    let activeTab = 'terrain';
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
                <span class="tool-icon" ${tool.swatch ? `style="box-shadow: inset 0 -3px 0 ${tool.swatch}"` : ''}>${tool.icon}</span>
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
        btnSound.textContent = muted ? '🔇' : '🔊';
        btnSound.classList.toggle('is-active', !muted);
        btnSound.title = muted ? t('tip.sfxOff') : t('tip.sfxOn');
    };
    const updateMusicBtn = () => {
        const muted = engine.audio.bgmMuted;
        btnMusic.textContent = muted ? '🚫' : '🎵';
        btnMusic.classList.toggle('is-active', !muted);
        btnMusic.title = muted ? t('tip.bgmOff') : t('tip.bgmOn');
    };

    /** Updates every visible UI string immediately without resetting simulation state. */
    const applyTranslations = () => {
        document.documentElement.lang = i18n.lang;

        // Language pill active state across Loading Screen & HUD
        langButtons.forEach((btn) => {
            btn.classList.toggle('is-active', btn.dataset.lang === i18n.lang);
        });

        // Loading screen
        loadingText.textContent = t(currentLoaderKey);
        btnEnterWorld.textContent = t('loading.enter');

        // Save / Export
        btnSave.textContent = t('btn.save');
        btnSave.title = t('tip.save');
        btnLoad.textContent = t('btn.load');
        btnLoad.title = t('tip.load');
        btnExport.textContent = t('btn.export');
        btnExport.title = t('tip.export');
        btnImport.textContent = t('btn.import');
        btnImport.title = t('tip.import');

        // Stats labels
        lblYear.textContent = t('stat.year');
        lblPop.textContent = t('stat.pop');
        lblVillages.textContent = t('stat.villages');
        lblFires.textContent = t('stat.fires');
        lblBrush.textContent = t('label.brush');
        lblInspectorTitle.textContent = t('insp.title');
        hudHint.textContent = t('hud.hint');

        // Controls
        btnGrid.textContent = t('btn.grid');
        btnGrid.title = t('tip.grid');
        btnZones.textContent = t('btn.zones');
        btnZones.title = t('tip.zones');
        btnFit.textContent = t('btn.fit');
        btnFit.title = t('tip.fit');
        btnNewWorld.textContent = t('btn.newWorld');
        btnNewWorld.title = t('tip.newWorld');
        btnClearAll.textContent = t('btn.clearAll');
        btnClearAll.title = t('tip.clearAll');
        presetSelect.title = t('tip.preset');

        // Speed tooltips
        speedButtons.forEach((btn) => {
            const s = Number(btn.dataset.speed);
            btn.title = s === 0 ? t('tip.pause') : s === 1 ? t('tip.speed1') : s === 2 ? t('tip.speed2') : t('tip.speed5');
        });

        // Toolbar tabs
        const tabIcons = { terrain: '⛰', life: '🧑', disasters: '☄', blessings: '✨' };
        tabButtons.forEach((btn) => {
            const id = btn.dataset.tab;
            btn.innerHTML = `<span>${tabIcons[id]}</span> ${t(`tab.${id}`)}`;
            btn.title = t(`tab.${id}`);
        });

        populatePresets();
        renderToolDock(activeTab);
        updateSoundBtn();
        updateMusicBtn();

        if (engine.inspectedTile) {
            renderInspector(engine.inspectedTile, engine.inspectedEntity);
        }
    };

    // Language switch click handlers (Loading + In-Game)
    langButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const lang = btn.dataset.lang;
            if (i18n.setLang(lang)) {
                engine.audio.playClick();
                applyTranslations();
            }
        });
    });

    // Tab buttons
    tabButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            engine.audio.playClick();
            tabButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
            renderToolDock(btn.dataset.tab);
        });
    });

    // Brush size buttons (1x1, 3x3, 5x5, 7x7)
    CONFIG.BRUSH_SIZES.forEach((size) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'brush-btn';
        btn.dataset.size = String(size);
        btn.textContent = `${size}×${size}`;
        btn.title = `${size}×${size}`;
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
    btnNewWorld.addEventListener('click', () => {
        engine.audio.playClick();
        engine.regenerateWorld(presetSelect.value);
        showToast(t('toast.newWorld'));
    });
    presetSelect.addEventListener('change', () => {
        engine.audio.playClick();
        engine.regenerateWorld(presetSelect.value);
        showToast(`${t('toast.preset')}: ${t(`preset.${presetSelect.value}`)}`);
    });
    btnClearAll.addEventListener('click', () => {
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
            engine.audio.playClick();
            showToast(t('toast.saved'));
        } catch (err) {
            showToast(`${t('toast.saveFailed')}: ${err.message}`);
        }
    });
    btnLoad.addEventListener('click', () => {
        try {
            SaveManager.loadFromLocalStorage(engine);
            presetSelect.value = engine.world.preset;
            engine.audio.playClick();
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

    btnCloseInspector.addEventListener('click', () => {
        engine.inspectedTile = null;
        engine.inspectedEntity = null;
        renderInspector(null);
    });

    // Initial translation pass
    applyTranslations();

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
            setTimeout(stepLoader, 280);
        } else {
            btnEnterWorld.classList.remove('is-hidden');
        }
    };
    stepLoader();

    const enterWorld = () => {
        engine.audio.unlock();
        if (!engine.audio.bgmMuted) {
            engine.audio.startBgm();
        }
        engine.audio.playClick();
        loadingScreen.classList.add('is-done');
    };
    btnEnterWorld.addEventListener('click', enterWorld);
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !loadingScreen.classList.contains('is-done') && !btnEnterWorld.classList.contains('is-hidden')) {
            enterWorld();
        }
    });

    engine.start();
    window.worldBoxMini = engine;
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
