/**
 * Application entry point: initializes Engine, retro categorized toolbar,
 * rich Entity/Village/Tile inspector, and Save/Load/Export/Import controls.
 */

import { CONFIG, TOOLS, WORLD_PRESETS } from './config.js';
import { Engine } from './engine.js';
import { SaveManager } from './saveManager.js';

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

    const speedButtons = document.querySelectorAll('[data-speed]');
    const tabButtons = document.querySelectorAll('.tab-btn');
    const btnGrid = document.getElementById('btnGrid');
    const btnZones = document.getElementById('btnZones');
    const btnFit = document.getElementById('btnFit');
    const btnSound = document.getElementById('btnSound');
    const btnMusic = document.getElementById('btnMusic');
    const loadingScreen = document.getElementById('loadingScreen');
    const loadingBar = document.getElementById('loadingBar');
    const loadingText = document.getElementById('loadingText');
    const btnEnterWorld = document.getElementById('btnEnterWorld');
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

    let toastTimer = null;
    const showToast = (msg) => {
        elToast.textContent = msg;
        elToast.classList.remove('is-hidden');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => elToast.classList.add('is-hidden'), 2000);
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
            const status = entity.infected ? `${entity.state} (Infected)` : entity.state;
            sections.push(`
                <div class="insp-section">
                    <div class="insp-section-title">ENTITY: ${entity.name}</div>
                    <div class="insp-row"><span>Race</span><strong>${entity.race}</strong></div>
                    <div class="insp-row"><span>Age</span><strong>${Math.floor(entity.age)} / ${Math.floor(entity.maxAge)}</strong></div>
                    <div class="insp-row"><span>HP</span><strong>${Math.ceil(entity.hp)} / ${entity.maxHp}</strong></div>
                    <div class="insp-row"><span>Kills</span><strong>${entity.kills}</strong></div>
                    <div class="insp-row"><span>Status</span><strong>${status}</strong></div>
                    <div class="insp-row"><span>Village</span><strong>${entVillage ? entVillage.name : 'Wild'}</strong></div>
                    <div class="insp-row"><span>Inv W/S/F</span><strong>${entity.inventory.wood}/${entity.inventory.stone}/${entity.inventory.food}</strong></div>
                </div>
            `);
        }

        if (village) {
            const status = village.isAtWar() ? '⚔ War' : '☮ Peace';
            sections.push(`
                <div class="insp-section">
                    <div class="insp-section-title">VILLAGE: ${village.name}</div>
                    <div class="insp-row"><span>Kingdom</span><strong>${village.race}</strong></div>
                    <div class="insp-row"><span>Pop</span><strong>${village.population} / ${village.maxPop}</strong></div>
                    <div class="insp-row"><span>Wood/Stone</span><strong>${village.resources.wood} / ${village.resources.stone}</strong></div>
                    <div class="insp-row"><span>Food</span><strong>${village.resources.food}</strong></div>
                    <div class="insp-row"><span>Status</span><strong>${status}</strong></div>
                    <div class="insp-row"><span>Buildings</span><strong>${village.buildings.length}</strong></div>
                </div>
            `);
        }

        sections.push(`
            <div class="insp-section">
                <div class="insp-section-title">TILE (${tile.x}, ${tile.y})</div>
                <div class="insp-row"><span>Biome</span><strong>${tile.type.replace('_', ' ')}</strong></div>
                <div class="insp-row"><span>Temp / Elev</span><strong>${tile.temperature.toFixed(2)} / ${tile.elevation.toFixed(2)}</strong></div>
                <div class="insp-row"><span>Fire</span><strong>${tile.isBurning ? `Burning (${tile.fireDuration})` : 'No'}</strong></div>
                ${building ? `<div class="insp-row"><span>Building</span><strong>${building.type.replace('_', ' ')}</strong></div>` : ''}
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
                elBiome.textContent = stats.hoverTile.type.replace('_', ' ');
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
        TOOLS.filter((t) => toolBelongsToTab(t, tabId)).forEach((tool) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'tool-btn';
            btn.dataset.tool = tool.id;
            btn.title = tool.label + (tool.hotkey ? ` (${tool.hotkey})` : '');
            btn.innerHTML = `
                <span class="tool-icon" ${tool.swatch ? `style="box-shadow: inset 0 -3px 0 ${tool.swatch}"` : ''}>${tool.icon}</span>
                <span class="tool-label">${tool.label}</span>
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

    tabButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            engine.audio.playClick();
            tabButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
            renderToolDock(btn.dataset.tab);
        });
    });
    renderToolDock(activeTab);

    // Preset selector
    WORLD_PRESETS.forEach((preset) => {
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.label;
        presetSelect.appendChild(opt);
    });
    presetSelect.value = engine.world.preset;

    // Brush size buttons (1x1, 3x3, 5x5, 7x7)
    CONFIG.BRUSH_SIZES.forEach((size) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'brush-btn';
        btn.dataset.size = String(size);
        btn.textContent = `${size}×${size}`;
        btn.title = `${size}×${size} round brush`;
        btn.addEventListener('click', () => {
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
        btn.addEventListener('click', () => engine.setSpeed(Number(btn.dataset.speed)));
    });
    updateSpeedUI(engine.speed);

    btnGrid.addEventListener('click', () => engine.toggleGrid());
    btnZones.addEventListener('click', () => {
        engine.toggleZones();
        btnZones.classList.toggle('is-active', engine.renderer.showZones);
    });
    btnFit.addEventListener('click', () => {
        engine.audio.playClick();
        engine.camera.fitToWorld();
    });

    const updateSoundBtn = () => {
        const muted = engine.audio.muted;
        btnSound.textContent = muted ? '🔇' : '🔊';
        btnSound.classList.toggle('is-active', !muted);
        btnSound.title = muted ? 'Unmute SFX (M)' : 'Mute SFX (M)';
    };
    const updateMusicBtn = () => {
        const muted = engine.audio.bgmMuted;
        btnMusic.textContent = muted ? '🚫' : '🎵';
        btnMusic.classList.toggle('is-active', !muted);
        btnMusic.title = muted ? 'Turn On Lo-Fi BGM (B)' : 'Turn Off Lo-Fi BGM (B)';
    };
    updateSoundBtn();
    updateMusicBtn();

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

    // Loading screen sequence with Enter World trigger to unlock Web Audio & Lo-Fi BGM
    const stages = [
        { pct: 32, text: 'Shaping continents & oceans...' },
        { pct: 68, text: 'Awakening races & wildlife...' },
        { pct: 100, text: 'Ready! Click Enter World to begin.' },
    ];
    let stageIdx = 0;
    const stepLoader = () => {
        const s = stages[stageIdx++];
        if (!s) return;
        loadingBar.style.width = `${s.pct}%`;
        loadingText.textContent = s.text;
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
    btnNewWorld.addEventListener('click', () => {
        engine.regenerateWorld(presetSelect.value);
        showToast('New World Generated!');
    });
    presetSelect.addEventListener('change', () => {
        engine.regenerateWorld(presetSelect.value);
        showToast(`Preset: ${presetSelect.options[presetSelect.selectedIndex].text}`);
    });
    btnClearAll.addEventListener('click', () => {
        engine.clearAll();
        showToast('World Cleared!');
    });

    // Save / Load / Export / Import
    btnSave.addEventListener('click', () => {
        try {
            SaveManager.saveToLocalStorage(engine);
            showToast('World Saved!');
        } catch (err) {
            showToast(`Save failed: ${err.message}`);
        }
    });
    btnLoad.addEventListener('click', () => {
        try {
            SaveManager.loadFromLocalStorage(engine);
            presetSelect.value = engine.world.preset;
            showToast('World Loaded!');
        } catch (err) {
            showToast(err.message);
        }
    });
    btnExport.addEventListener('click', () => {
        SaveManager.exportToJson(engine);
        showToast('World Exported (.json)');
    });
    btnImport.addEventListener('click', () => fileImport.click());
    fileImport.addEventListener('change', async () => {
        const file = fileImport.files?.[0];
        if (!file) return;
        try {
            await SaveManager.importFromJson(engine, file);
            presetSelect.value = engine.world.preset;
            showToast('World Imported!');
        } catch (err) {
            showToast(`Import failed: ${err.message}`);
        } finally {
            fileImport.value = '';
        }
    });

    btnCloseInspector.addEventListener('click', () => {
        engine.inspectedTile = null;
        engine.inspectedEntity = null;
        renderInspector(null);
    });

    engine.start();
    window.worldBoxMini = engine;
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
