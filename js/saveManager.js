/**
 * World serialization manager supporting LocalStorage Save/Load (with autosave & slots)
 * and JSON file Export/Import for RE.Rinascita.
 */

import { TileType } from './config.js';
import { Village } from './village.js';
import { Building } from './building.js';
import { Entity } from './entity.js';
import { Vessel } from './vessel.js';

const STORAGE_KEY = 'worldbox_mini_save_v1';
const AUTOSAVE_KEY = 're_rinascita_autosave_v1';

// Compact integer mapping to keep save files small & fast
const TYPE_LIST = Object.values(TileType);
const TYPE_TO_IDX = new Map(TYPE_LIST.map((t, i) => [t, i]));

export class SaveManager {
    /** Serializes the full engine state (world grid, villages, entities) to a plain object. */
    static serialize(engine) {
        const w = engine.world;
        const ai = engine.ai;

        const types = new Array(w.width * w.height);
        const elev = new Array(w.width * w.height);
        const resources = [];
        const blood = [];
        let idx = 0;
        for (let y = 0; y < w.height; y++) {
            for (let x = 0; x < w.width; x++) {
                const t = w.tiles[y][x];
                types[idx] = TYPE_TO_IDX.get(t.type) ?? 0;
                elev[idx] = Math.round(t.elevation * 100);
                if (t.resource) resources.push([idx, t.resource, t.resourceAmount ?? 4]);
                if (t.blood > 0) blood.push([idx, t.blood]);
                idx++;
            }
        }

        const villages = ai.villages.map((v) => ({
            id: v.id,
            name: v.name,
            race: v.race,
            color: v.color,
            centerX: v.centerX,
            centerY: v.centerY,
            techLevel: v.techLevel,
            techPoints: v.techPoints,
            hasBoats: Boolean(v.hasBoats),
            dynastyName: v.dynastyName,
            kingdomId: v.kingdomId,
            kingdomName: v.kingdomName,
            isCapital: Boolean(v.isCapital),
            stability: v.stability,
            rulerStatus: v.rulerStatus,
            successionCount: v.successionCount,
            leaderName: v.leaderName,
            leaderRating: v.leaderRating,
            lastLeaderId: v.lastLeaderId ?? null,
            activeDecree: v.activeDecree || 'expand_realm',
            taxRate: v.taxRate || 'normal',
            trust: v.trust ? Array.from(v.trust.entries()) : [],
            knownNodes: Array.isArray(v.knownNodes) ? v.knownNodes.slice(0, 48) : [],
            resources: { ...v.resources },
            tiles: Array.from(v.tiles),
            diplomacy: Array.from(v.diplomacy.entries()),
            buildings: v.buildings.map((b) => ({
                type: b.type,
                x: b.x,
                y: b.y,
                hp: b.hp,
                progress: b.progress,
                constructed: b.constructed,
                ruined: Boolean(b.ruined),
            })),
        }));

        const entities = ai.entities.map((e) => ({
            id: e.id,
            race: e.race,
            name: e.name,
            x: Number(e.x.toFixed(2)),
            y: Number(e.y.toFixed(2)),
            hp: Math.round(e.hp),
            maxHp: e.maxHp,
            age: Number(e.age.toFixed(2)),
            hunger: Math.round(e.hunger),
            kills: e.kills,
            level: e.level,
            xp: e.xp,
            role: e.role,
            caste: e.caste,
            profession: e.profession ?? 'builder',
            skillLevel: e.skillLevel ?? 1,
            skillXp: e.skillXp ?? 0,
            gender: e.gender ?? 'm',
            spouseId: e.spouseId ?? null,
            spouseName: e.spouseName ?? null,
            parentIds: Array.isArray(e.parentIds) ? [...e.parentIds] : [],
            childrenCount: e.childrenCount ?? 0,
            isFavorite: Boolean(e.isFavorite),
            relic: e.relic ? { ...e.relic } : null,
            homeBuildingId: e.homeBuildingId ?? null,
            workBuildingId: e.workBuildingId ?? null,
            clanName: e.clanName ?? null,
            guild: e.guild ?? null,
            personality: e.personality,
            leaderStats: e.leaderStats ? { ...e.leaderStats } : null,
            hasReborn: Boolean(e.hasReborn),
            poisonTimer: Number((e.poisonTimer ?? 0).toFixed(2)),
            frozenTimer: Number((e.frozenTimer ?? 0).toFixed(2)),
            isBannerBearer: Boolean(e.isBannerBearer),
            variant: e.variant ?? 0,
            traits: [...e.traits],
            infected: e.infected,
            villageId: e.villageId,
            inventory: { ...e.inventory },
        }));

        const vessels = (ai.vessels || []).map((s) => ({
            race: s.race,
            kind: s.kind,
            villageId: s.villageId,
            x: Number(s.x.toFixed(2)),
            y: Number(s.y.toFixed(2)),
            homeX: Number(s.homeX.toFixed(2)),
            homeY: Number(s.homeY.toFixed(2)),
            tx: Number(s.tx.toFixed(2)),
            ty: Number(s.ty.toFixed(2)),
            state: s.state,
            cargo: { ...s.cargo },
        }));

        return {
            version: 4,
            savedAt: new Date().toISOString(),
            world: {
                width: w.width,
                height: w.height,
                seed: w.seed,
                preset: w.preset,
                tickCount: w.tickCount,
                ageIndex: w.ageIndex,
                seasonPhase: w.seasonPhase,
                seasonTimer: w.seasonTimer,
                laws: { ...w.laws },
                types,
                elev,
                resources,
                blood,
            },
            villages,
            entities,
            vessels,
        };
    }

    /** Restores a serialized object back into the running Engine. */
    static deserialize(engine, data) {
        if (!data || !data.world || !Array.isArray(data.world.types)) {
            throw new Error('Invalid RE.Rinascita save format.');
        }

        const w = engine.world;
        const ai = engine.ai;
        const sw = data.world;

        if (sw.width !== w.width || sw.height !== w.height) {
            throw new Error(`Incompatible grid size (${sw.width}x${sw.height}, expected ${w.width}x${w.height}).`);
        }
        // Validate full payload integrity BEFORE mutating live world state
        const expectedCells = w.width * w.height;
        if (sw.types.length !== expectedCells) {
            throw new Error(`Corrupt save terrain length (${sw.types.length}, expected ${expectedCells}).`);
        }
        if (data.villages !== undefined && !Array.isArray(data.villages)) {
            throw new Error('Corrupt save: villages must be an array.');
        }
        if (data.entities !== undefined && !Array.isArray(data.entities)) {
            throw new Error('Corrupt save: entities must be an array.');
        }

        w.seed = sw.seed ?? w.seed;
        w.preset = sw.preset ?? 'continents';
        w.tickCount = sw.tickCount ?? 0;
        if (typeof sw.ageIndex === 'number') w.ageIndex = sw.ageIndex;
        if (typeof sw.seasonPhase === 'number') w.seasonPhase = sw.seasonPhase;
        if (typeof sw.seasonTimer === 'number') w.seasonTimer = sw.seasonTimer;
        if (sw.laws) w.laws = { ...w.laws, ...sw.laws };
        w.burningTiles.clear();
        w.lavaTiles.clear();

        let idx = 0;
        for (let y = 0; y < w.height; y++) {
            for (let x = 0; x < w.width; x++) {
                const t = w.tiles[y][x];
                const typeName = TYPE_LIST[sw.types[idx]] ?? TileType.DEEP_WATER;
                t.type = typeName;
                t.elevation = (sw.elev?.[idx] ?? 50) / 100;
                t.resource = null;
                t.fireDuration = 0;
                t.isBurning = false;
                t.zoneOwner = null;
                t.moisture = t.isWater() ? 1 : 0.5;
                t.vegetation = typeName === TileType.FOREST ? 0.9 : typeName === TileType.GRASS ? 0.45 : 0;
                if (typeName === TileType.LAVA) w.lavaTiles.add(t);
                idx++;
            }
        }
        if (Array.isArray(sw.resources)) {
            for (const entry of sw.resources) {
                const [rIdx, resType, resAmt] = entry;
                const ry = Math.floor(rIdx / w.width);
                const rx = rIdx % w.width;
                const rt = w.getTile(rx, ry);
                if (rt) {
                    rt.resource = resType;
                    if (typeof resAmt === 'number') rt.resourceAmount = resAmt;
                }
            }
        }
        if (Array.isArray(sw.blood)) {
            for (const [bIdx, lvl] of sw.blood) {
                const by = Math.floor(bIdx / w.width);
                const bx = bIdx % w.width;
                const bt = w.getTile(bx, by);
                if (bt) bt.blood = lvl;
            }
        }

        ai.reset();

        // Restore villages and remap IDs cleanly
        const idMap = new Map();
        if (Array.isArray(data.villages)) {
            for (const sv of data.villages) {
                const v = new Village(sv.race, sv.centerX, sv.centerY, w);
                v.clearTerritory(w);
                v.buildings = [];
                v.name = sv.name || v.name;
                v.color = sv.color || v.color;
                v.techLevel = sv.techLevel ?? 1;
                v.techPoints = sv.techPoints ?? 0;
                v.hasBoats = Boolean(sv.hasBoats);
                if (sv.dynastyName) v.dynastyName = sv.dynastyName;
                if (sv.kingdomName) v.kingdomName = sv.kingdomName;
                if (typeof sv.isCapital === 'boolean') v.isCapital = sv.isCapital;
                if (typeof sv.stability === 'number') v.stability = sv.stability;
                if (sv.rulerStatus) v.rulerStatus = sv.rulerStatus;
                if (typeof sv.successionCount === 'number') v.successionCount = sv.successionCount;
                if (sv.leaderName) v.leaderName = sv.leaderName;
                if (typeof sv.leaderRating === 'number') v.leaderRating = sv.leaderRating;
                if (sv.activeDecree) v.activeDecree = sv.activeDecree;
                if (sv.taxRate) v.taxRate = sv.taxRate;
                if (Array.isArray(sv.knownNodes)) v.knownNodes = sv.knownNodes;
                v.resources = { wood: 0, stone: 0, food: 0, iron: 0, gold: 0, crystal: 0, ...sv.resources };
                idMap.set(sv.id, v.id);

                if (Array.isArray(sv.tiles)) {
                    for (const key of sv.tiles) {
                        const [tx, ty] = key.split(',').map(Number);
                        const tile = w.getTile(tx, ty);
                        if (tile) {
                            tile.zoneOwner = v.id;
                            v.tiles.add(key);
                        }
                    }
                }
                if (Array.isArray(sv.buildings)) {
                    for (const sb of sv.buildings) {
                        const b = new Building(sb.type, sb.x, sb.y, v.id, sb.constructed);
                        b.hp = sb.hp ?? b.maxHp;
                        b.progress = sb.progress ?? b.buildWork;
                        b.ruined = Boolean(sb.ruined);
                        v.buildings.push(b);
                    }
                }
                v.recalcMaxPop();
                ai.villages.push(v);
                ai.villageMap.set(v.id, v);
            }
            // Restore kingdomId & diplomacy links after all villages exist
            for (const sv of data.villages) {
                const newId = idMap.get(sv.id);
                const v = ai.villageMap.get(newId);
                if (!v) continue;
                if (typeof sv.kingdomId === 'number' && idMap.has(sv.kingdomId)) {
                    v.kingdomId = idMap.get(sv.kingdomId);
                } else {
                    v.kingdomId = v.id;
                }
                if (Array.isArray(sv.diplomacy)) {
                    for (const [otherOldId, status] of sv.diplomacy) {
                        const otherNewId = idMap.get(otherOldId);
                        if (otherNewId) v.setRelation(otherNewId, status);
                    }
                }
                if (Array.isArray(sv.trust)) {
                    for (const [oldKingdomId, score] of sv.trust) {
                        const newKingdomId = idMap.get(oldKingdomId);
                        if (newKingdomId) v.trust.set(newKingdomId, score);
                    }
                }
            }
        }

        // Restore entities (with ID remapping so family links stay intact!)
        const entityIdMap = new Map();
        if (Array.isArray(data.entities)) {
            for (const se of data.entities) {
                const mappedVillageId = se.villageId !== null ? (idMap.get(se.villageId) ?? null) : null;
                const e = new Entity(se.race, se.x, se.y, mappedVillageId);
                if (typeof se.id === 'number') entityIdMap.set(se.id, e.id);
                e.name = se.name || e.name;
                e.maxHp = se.maxHp ?? e.maxHp;
                e.hp = se.hp ?? e.maxHp;
                e.age = se.age ?? 0;
                e.hunger = se.hunger ?? 0;
                e.kills = se.kills ?? 0;
                e.level = se.level ?? 1;
                e.xp = se.xp ?? 0;
                e.role = se.role ?? e.role;
                if (se.caste) e.caste = se.caste;
                if (se.profession) e.profession = se.profession;
                if (typeof se.skillLevel === 'number') e.skillLevel = se.skillLevel;
                if (typeof se.skillXp === 'number') e.skillXp = se.skillXp;
                if (se.gender) e.gender = se.gender;
                if (se.spouseName) e.spouseName = se.spouseName;
                if (typeof se.childrenCount === 'number') e.childrenCount = se.childrenCount;
                e.isFavorite = Boolean(se.isFavorite);
                if (se.relic) e.relic = { ...se.relic };
                e.homeBuildingId = se.homeBuildingId ?? null;
                e.workBuildingId = se.workBuildingId ?? null;
                if (se.clanName) e.clanName = se.clanName;
                if (se.guild) e.guild = se.guild;
                if (se.personality !== undefined) e.personality = se.personality;
                if (se.leaderStats) e.leaderStats = { ...e.leaderStats, ...se.leaderStats };
                e.hasReborn = Boolean(se.hasReborn);
                e.poisonTimer = se.poisonTimer ?? 0;
                e.frozenTimer = se.frozenTimer ?? 0;
                e.isBannerBearer = Boolean(se.isBannerBearer);
                e.variant = se.variant ?? 0;
                if (Array.isArray(se.traits)) e.traits = [...se.traits];
                e.infected = Boolean(se.infected);
                if (se.inventory) e.inventory = { ...e.inventory, ...se.inventory };
                e._rawSpouseId = se.spouseId ?? null;
                e._rawParentIds = Array.isArray(se.parentIds) ? se.parentIds : [];
                ai.entities.push(e);
                ai.entityMap.set(e.id, e);
            }
            // Second pass: remap spouseId, parentIds & village lastLeaderId
            for (const e of ai.entities) {
                if (e._rawSpouseId !== null && entityIdMap.has(e._rawSpouseId)) {
                    e.spouseId = entityIdMap.get(e._rawSpouseId);
                }
                if (e._rawParentIds.length > 0) {
                    e.parentIds = e._rawParentIds.map((pid) => entityIdMap.get(pid)).filter((x) => typeof x === 'number');
                }
                delete e._rawSpouseId;
                delete e._rawParentIds;
            }
            if (Array.isArray(data.villages)) {
                for (const sv of data.villages) {
                    const v = ai.villageMap.get(idMap.get(sv.id));
                    if (v && typeof sv.lastLeaderId === 'number' && entityIdMap.has(sv.lastLeaderId)) {
                        v.lastLeaderId = entityIdMap.get(sv.lastLeaderId);
                    }
                }
            }
        }

        // Restore active Vessels
        ai.vessels = [];
        if (Array.isArray(data.vessels)) {
            for (const sv of data.vessels) {
                const mappedVillageId = idMap.get(sv.villageId);
                if (!mappedVillageId) continue;
                const s = new Vessel(sv.race, sv.kind, mappedVillageId, sv.x, sv.y);
                s.homeX = sv.homeX ?? sv.x;
                s.homeY = sv.homeY ?? sv.y;
                s.tx = sv.tx ?? sv.x;
                s.ty = sv.ty ?? sv.y;
                s.state = sv.state || 'docked';
                if (sv.cargo) s.cargo = { ...s.cargo, ...sv.cargo };
                ai.vessels.push(s);
            }
        }

        w.needsFullRedraw = true;
        engine.camera.fitToWorld();
    }

    static saveToLocalStorage(engine) {
        const payload = SaveManager.serialize(engine);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        return payload;
    }

    static saveAutosave(engine) {
        try {
            const payload = SaveManager.serialize(engine);
            localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
            return true;
        } catch {
            return false;
        }
    }

    static loadFromLocalStorage(engine) {
        const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(AUTOSAVE_KEY);
        if (!raw) throw new Error('No saved world found in LocalStorage.');
        const data = JSON.parse(raw);
        SaveManager.deserialize(engine, data);
        return data;
    }

    static exportToJson(engine) {
        const payload = SaveManager.serialize(engine);
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `re-rinascita-${engine.world.preset}-${engine.world.seed}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    static importFromJson(engine, file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const data = JSON.parse(String(reader.result));
                    SaveManager.deserialize(engine, data);
                    resolve(data);
                } catch (err) {
                    reject(err);
                }
            };
            reader.onerror = () => reject(new Error('Failed to read JSON file.'));
            reader.readAsText(file);
        });
    }
}
