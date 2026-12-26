/**
 * God Powers arsenal controller for WorldBox Mini.
 * Unifies continuous click-and-drag tools (Rain, Acid Rain, Plague, Heal, Eraser, Spawners)
 * and dramatic click-to-trigger powers (Lightning Strike, Meteor, Earthquake, TNT)
 * with integrated VFX particles and camera screenshake.
 */

import { TileType } from './config.js';
import { RaceId } from './race.js';
import { dist } from './pathfinding.js';
import { simRandom } from './simContext.js';

/** Simulated seconds between casting Meteor and its impact (matches the VFX fall time at 1x). */
export const METEOR_FALL_SECONDS = 0.9;

/**
 * Danger zones (see AISystem.addDanger) left by destructive powers so creatures scatter from the
 * impact area: [radius in tiles (null = brush radius + 3), seconds].
 */
const POWER_DANGER = Object.freeze({
    lightning: [3.5, 4],
    meteor: [6.5, 5],
    earthquake: [null, 4],
    tnt: [null, 4],
    nuke: [12, 8],
    plague: [null, 6],
    acid: [null, 4],
    ufo: [5, 5],
    crabzilla: [5, 4],
});

const TRIGGER_COOLDOWN_MS = Object.freeze({
    lightning: 180,
    meteor: 260,
    earthquake: 320,
    tnt: 220,
    crabzilla: 600,
    ufo: 600,
    nuke: 700,
    peace: 500,
    war: 500,
    inspire: 300,
    crown: 300,
});

export class GodPowers {
    /**
     * @param {import('./world.js').World} world
     * @param {import('./simulationAI.js').AISystem} ai
     * @param {import('./vfx.js').ParticleSystem} vfx
     * @param {import('./audio.js').AudioEngine} [audio=null]
     */
    constructor(world, ai, vfx, audio = null) {
        this.world = world;
        this.ai = ai;
        this.vfx = vfx;
        this.audio = audio;
        this._lastTriggerAt = new Map();
    }

    /** Returns true if this tool ID is handled by GodPowers. */
    handles(toolId) {
        return (
            toolId.startsWith('spawn:') ||
            toolId.startsWith('res:') ||
            toolId === 'rain' ||
            toolId === 'acid' ||
            toolId === 'plague' ||
            toolId === 'heal' ||
            toolId === 'eraser' ||
            toolId === 'lightning' ||
            toolId === 'meteor' ||
            toolId === 'earthquake' ||
            toolId === 'tnt' ||
            toolId === 'crabzilla' ||
            toolId === 'ufo' ||
            toolId === 'peace' ||
            toolId === 'war' ||
            toolId === 'inspire' ||
            toolId === 'crown' ||
            toolId === 'nuke'
        );
    }

    /**
     * The audio engine placed at world pixel (wx, wy) for its next play call (stereo pan and distance
     * from the camera), or null without audio. Cosmetic only: never touches the simulation.
     */
    _sfx(wx, wy) {
        const a = this.audio;
        if (!a) return null;
        return typeof a.at === 'function' ? a.at(wx, wy) : a;
    }

    /**
     * Applies a power centered at grid tile (tx, ty).
     * @param {string} toolId
     * @param {number} tx
     * @param {number} ty
     * @param {number} brushSize - Diameter: 1, 3, 5, or 7
     */
    apply(toolId, tx, ty, brushSize = 3) {
        this.ai._activateContext?.();
        const w = this.world;
        const ts = w.tileSize;
        const wx = (tx + 0.5) * ts;
        const wy = (ty + 0.5) * ts;
        const r = Math.max(0, Math.floor(brushSize / 2));

        // Cooldown gate for explosive click-to-trigger powers
        const cd = TRIGGER_COOLDOWN_MS[toolId];
        if (cd) {
            const now = performance.now();
            const prev = this._lastTriggerAt.get(toolId) ?? 0;
            if (now - prev < cd) return false;
            this._lastTriggerAt.set(toolId, now);
        }

        if (toolId.startsWith('spawn:')) {
            const raceId = toolId.slice(6);
            this.ai.spawnEntity(raceId, tx + 0.5 + (simRandom() - 0.5) * 0.4, ty + 0.5 + (simRandom() - 0.5) * 0.4);
            this._sfx(wx, wy)?.playSpawn(raceId);
            return true;
        }

        if (toolId.startsWith('res:')) {
            const resType = toolId.slice(4);
            return this._paintResource(tx, ty, r, resType, wx, wy);
        }

        const danger = POWER_DANGER[toolId];
        if (danger) this.ai.addDanger?.(tx + 0.5, ty + 0.5, danger[0] ?? r + 3, danger[1]);

        switch (toolId) {
            case 'rain':
                return this._divineRain(tx, ty, r, wx, wy, ts);
            case 'acid':
                return this._acidRain(tx, ty, r, wx, wy, ts);
            case 'plague':
                return this._plague(tx, ty, r, wx, wy, ts);
            case 'heal':
                return this._divineHeal(tx, ty, r, wx, wy, ts);
            case 'eraser':
                return this._eraser(tx, ty, r);
            case 'lightning':
                return this._lightningStrike(tx, ty, wx, wy);
            case 'meteor':
                return this._meteor(tx, ty, wx, wy);
            case 'earthquake':
                return this._earthquake(tx, ty, Math.max(2, r + 1), wx, wy);
            case 'tnt':
                return this._tnt(tx, ty, Math.max(2, r), wx, wy);
            case 'crabzilla':
                return this._crabzilla(tx, ty, wx, wy);
            case 'ufo':
                return this._ufo(tx, ty, wx, wy);
            case 'peace':
                return this._forcePeace(wx, wy);
            case 'war':
                return this._forceWar(wx, wy);
            case 'inspire':
                return this._inspireVillage(tx, ty, wx, wy);
            case 'crown':
                return this._blessChampion(tx, ty, wx, wy);
            case 'nuke':
                return this._solarNova(tx, ty, wx, wy);
            default:
                return false;
        }
    }

    _divineRain(cx, cy, r, wx, wy, ts) {
        const w = this.world;
        const rSq = (r + 0.35) * (r + 0.35);

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy > rSq) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile) continue;

                w.extinguishTile(tile);
                tile.moisture = Math.min(1, tile.moisture + 0.4);
                tile.temperature = Math.max(0.2, tile.temperature - 0.1);

                if (tile.type === TileType.LAVA) {
                    tile.type = TileType.MOUNTAIN;
                    tile.elevation = Math.max(tile.elevation, 0.72);
                    w.lavaTiles.delete(tile);
                } else if (tile.type === TileType.ASH) {
                    tile.type = TileType.GRASS;
                    tile.vegetation = 0.25;
                } else if (tile.type === TileType.SAND && tile.elevation < 0.36 && simRandom() < 0.18) {
                    // Shallow water forms in low sandy hollows
                    tile.type = TileType.SHALLOW_WATER;
                    tile.moisture = 1;
                } else if (tile.type === TileType.GRASS && simRandom() < 0.14) {
                    tile.vegetation = Math.min(1, tile.vegetation + 0.25);
                    if (tile.vegetation > 0.86) tile.type = TileType.FOREST;
                }
                w.markDirty(tile);
            }
        }

        this.vfx.spawnRainDrops(wx, wy, (r + 0.6) * ts, false);
        this._sfx(wx, wy)?.playRain(false);
        return true;
    }

    _acidRain(cx, cy, r, wx, wy, ts) {
        const w = this.world;
        const rSq = (r + 0.35) * (r + 0.35);

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy > rSq) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile || tile.isWater() || tile.type === TileType.LAVA) continue;

                tile.vegetation = 0;
                tile.moisture = Math.max(0, tile.moisture - 0.2);
                if (tile.type === TileType.FOREST) {
                    tile.type = TileType.GRASS;
                } else if (tile.type === TileType.GRASS || tile.type === TileType.SAND || tile.type === TileType.SNOW) {
                    if (simRandom() < 0.45) tile.type = TileType.ASH;
                }
                w.markDirty(tile);
            }
        }

        this.ai.damageEntitiesInRadius(cx + 0.5, cy + 0.5, r + 0.8, 12, 0, true);
        this.vfx.spawnRainDrops(wx, wy, (r + 0.6) * ts, true);
        this._sfx(wx, wy)?.playRain(true);
        return true;
    }

    _plague(cx, cy, r, wx, wy, ts) {
        const radius = r + 1.4;
        for (let i = 0; i < this.ai.entities.length; i++) {
            const e = this.ai.entities[i];
            if (!e.isAlive() || e.race === RaceId.ZOMBIE || e.race === RaceId.DEMON) continue;
            if (dist(e.x, e.y, cx + 0.5, cy + 0.5) <= radius) {
                e.infected = true;
            }
        }
        this.vfx.spawnPlagueSpores(wx, wy, (r + 0.6) * ts);
        this._sfx(wx, wy)?.playPlague();
        return true;
    }

    _divineHeal(cx, cy, r, wx, wy, ts) {
        const w = this.world;
        const rSq = (r + 0.35) * (r + 0.35);

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy > rSq) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (tile && tile.isBurning) w.extinguishTile(tile);
            }
        }

        const radius = r + 1.2;
        for (let i = 0; i < this.ai.entities.length; i++) {
            const e = this.ai.entities[i];
            if (!e.isAlive()) continue;
            if (dist(e.x, e.y, cx + 0.5, cy + 0.5) <= radius) {
                e.infected = false;
                e.hp = Math.min(e.maxHp, e.hp + 28);
                e.hunger = Math.max(0, e.hunger - 20);
            }
        }

        this.vfx.spawnHealSparkles(wx, wy, (r + 0.6) * ts);
        if (this.vfx.spawnBlessing) this.vfx.spawnBlessing(wx, wy, (r + 0.6) * ts, 'heal');
        else this.vfx.spawnFlash?.(wx, wy, (r + 1.6) * ts, '#caf0f8', 0.5);
        this._sfx(wx, wy)?.playHeal();
        return true;
    }

    _eraser(cx, cy, r) {
        const w = this.world;
        const rSq = (r + 0.35) * (r + 0.35);

        this.ai.clearEntitiesInRadius(cx + 0.5, cy + 0.5, r + 0.85);
        this.ai.clearBuildingsInRadius(cx + 0.5, cy + 0.5, r + 0.85);

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy > rSq) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile) continue;
                w.extinguishTile(tile);
                w.lavaTiles.delete(tile);
                tile.type = TileType.SHALLOW_WATER;
                tile.elevation = 0.31;
                tile.moisture = 1;
                tile.vegetation = 0;
                tile.zoneOwner = null;
                w.markDirty(tile);
            }
        }
        return true;
    }

    _lightningStrike(cx, cy, wx, wy) {
        const w = this.world;
        this.vfx.spawnLightningBolt(wx, wy);
        this._sfx(wx, wy)?.playLightning();

        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                const d = Math.hypot(dx, dy);
                if (d > 2.2) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile) continue;

                if (d < 0.8) {
                    if (!tile.isWater()) {
                        tile.type = TileType.ASH;
                        tile.elevation = Math.max(tile.elevation, 0.52);
                        tile.vegetation = 0;
                        w.lavaTiles.delete(tile);
                        w.markDirty(tile);
                    }
                } else if (tile.isFlammable() && simRandom() < 0.72) {
                    w.igniteTile(tile, 55 + Math.floor(simRandom() * 25));
                }
            }
        }

        this.ai.damageEntitiesInRadius(cx + 0.5, cy + 0.5, 2.8, 85, 1.8, true);
        this.ai.damageBuildingsInRadius(cx + 0.5, cy + 0.5, 2.4, 140);
        return true;
    }

    _meteor(cx, cy, wx, wy) {
        this._sfx(wx, wy)?.playMeteorFall();
        // The falling meteor is purely visual; the impact runs on the simulation clock after the
        // ~0.9 s fall, so it also happens headless or when rendering is skipped.
        this.vfx?.spawnMeteor?.(wx, wy, () => this._sfx(wx, wy)?.playExplosion(1.6));
        this.ai.scheduleSimEvent(METEOR_FALL_SECONDS, () => {
            const w = this.world;
            for (let dy = -4; dy <= 4; dy++) {
                for (let dx = -4; dx <= 4; dx++) {
                    const d = Math.hypot(dx, dy);
                    if (d > 4.2) continue;
                    const tile = w.getTile(cx + dx, cy + dy);
                    if (!tile) continue;

                    w.extinguishTile(tile);
                    if (d < 1.8) {
                        // Molten crater core
                        tile.type = TileType.LAVA;
                        tile.elevation = 0.42;
                        tile.temperature = 1;
                        tile.moisture = 0;
                        tile.vegetation = 0;
                        w.lavaTiles.add(tile);
                    } else if (d < 3.2) {
                        // Scorched ash rim
                        tile.type = TileType.ASH;
                        tile.elevation = Math.max(tile.elevation, 0.55);
                        tile.vegetation = 0;
                        w.lavaTiles.delete(tile);
                    } else if (tile.isFlammable() && simRandom() < 0.65) {
                        w.igniteTile(tile, 60);
                    }
                    w.markDirty(tile);
                }
            }

            this.ai.damageEntitiesInRadius(cx + 0.5, cy + 0.5, 5.2, 130, 3.6, true);
            this.ai.damageBuildingsInRadius(cx + 0.5, cy + 0.5, 4.2, 999);
        });
        return true;
    }

    _earthquake(cx, cy, r, wx, wy) {
        const w = this.world;
        this.vfx.addShake(11, wx, wy);
        this._sfx(wx, wy)?.playEarthquake();

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                const d = Math.hypot(dx, dy);
                if (d > r + 0.4) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile) continue;

                const delta = (simRandom() - 0.46) * 0.28;
                tile.elevation = Math.max(0.05, Math.min(0.95, tile.elevation + delta));

                if (!tile.isWater() && simRandom() < 0.35) {
                    const cls = w.generator.classifyBiome(tile.elevation, tile.moisture, tile.temperature, w.preset);
                    tile.type = cls.type;
                    tile.vegetation = cls.vegetation;
                }
                if (simRandom() < 0.22 && tile.isLand()) {
                    tile.type = TileType.ASH;
                }
                w.markDirty(tile);
            }
        }

        // Cracks, dust bursting along them and a rolling ground ripple (cosmetic: skipped off-screen)
        const quakeSeen = this.vfx.spawnQuake ? false : this.vfx.isVisible ? this.vfx.isVisible(wx, wy, r * 11 + 64) : true;
        this.vfx.spawnQuake?.(wx, wy, (r + 0.5) * w.tileSize);
        this.vfx.spawnRing?.(wx, wy, (r + 1) * 22, 'rgba(160, 145, 130, 0.75)', 0.7);
        for (let i = 0; quakeSeen && i < 14; i++) {
            this.vfx.emit(
                wx + (Math.random() - 0.5) * r * 22,
                wy + (Math.random() - 0.5) * r * 22,
                (Math.random() - 0.5) * 32,
                -18 - Math.random() * 20,
                5 + Math.random() * 5,
                'rgba(160, 145, 130, 0.7)',
                0.55 + Math.random() * 0.35,
                -6,
                false
            );
        }

        this.ai.damageEntitiesInRadius(cx + 0.5, cy + 0.5, r + 0.5, 22, 1.2);
        this.ai.damageBuildingsInRadius(cx + 0.5, cy + 0.5, r + 0.5, 160);
        return true;
    }

    _tnt(cx, cy, r, wx, wy) {
        const w = this.world;
        this.vfx.spawnExplosion(wx, wy, 1.35);
        this.vfx.addShake(10, wx, wy);
        this._sfx(wx, wy)?.playExplosion(1.2);

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                const d = Math.hypot(dx, dy);
                if (d > r + 0.3) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile) continue;

                w.extinguishTile(tile);
                w.lavaTiles.delete(tile);
                if (d < r * 0.65) {
                    tile.type = TileType.ASH;
                    tile.elevation = Math.max(0.28, tile.elevation - 0.14);
                    tile.vegetation = 0;
                } else if (tile.isFlammable() && simRandom() < 0.55) {
                    w.igniteTile(tile, 45);
                }
                w.markDirty(tile);
            }
        }

        this.ai.damageEntitiesInRadius(cx + 0.5, cy + 0.5, r + 1.5, 95, 2.8, false);
        this.ai.damageBuildingsInRadius(cx + 0.5, cy + 0.5, r + 1.2, 260);
        return true;
    }

    _crabzilla(cx, cy, wx, wy) {
        // Crabzilla is a wildlife-budget creature: lift that cap (not the citizens') for this one spawn.
        const prevMax = this.ai.maxWildlifeEntities;
        this.ai.maxWildlifeEntities = Math.max(prevMax, this.ai.entities.length + 1);
        this.ai.spawnEntity(RaceId.CRABZILLA, cx + 0.5, cy + 0.5);
        this.ai.maxWildlifeEntities = prevMax;

        this.vfx.spawnExplosion(wx, wy, 1.5);
        this.vfx.addShake(15, wx, wy);
        this._sfx(wx, wy)?.playCrabzillaRoar();
        this.world.logEvent('crabzilla', 'event.crabzilla', `(${cx},${cy})`);
        return true;
    }

    _ufo(cx, cy, wx, wy) {
        if (typeof this.ai.spawnUfo === 'function') {
            this.ai.spawnUfo(wx, wy);
            this.vfx?.syncUfos?.(this.ai.ufos);
        } else {
            this.vfx.spawnUfo(wx, wy, (ux, uy) => {
                const tx = Math.floor(ux / this.world.tileSize);
                const ty = Math.floor(uy / this.world.tileSize);
                this._sfx(ux, uy)?.playPlasmaZap();
                this.vfx.spawnExplosion(ux, uy + 24, 0.75);
                const tile = this.world.getTile(tx, ty);
                if (tile && !tile.isWater()) {
                    tile.type = TileType.ASH;
                    tile.vegetation = 0;
                    this.world.markDirty(tile);
                }
                this.ai.damageEntitiesInRadius(tx + 0.5, ty + 0.5, 2.6, 55, 2.2, false);
                this.ai.damageBuildingsInRadius(tx + 0.5, ty + 0.5, 2.2, 110);
            });
        }
        this._sfx(wx, wy)?.playUfoHum();
        this.world.logEvent('ufo', 'event.ufo', `(${cx},${cy})`);
        return true;
    }

    _paintResource(cx, cy, r, resType, wx, wy) {
        const w = this.world;
        const rSq = (r + 0.35) * (r + 0.35);
        let placed = 0;
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (dx * dx + dy * dy > rSq) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile || tile.isWater() || tile.type === TileType.LAVA) continue;
                tile.resource = resType;
                w.markDirty(tile);
                placed++;
            }
        }
        if (placed > 0) {
            this._sfx(wx, wy)?.playPaint();
            this.vfx.spawnHealSparkles(wx, wy, 14);
        }
        return placed > 0;
    }

    _forcePeace(wx, wy) {
        for (const a of this.ai.villages) {
            for (const b of this.ai.villages) {
                if (a.id !== b.id) a.setRelation(b.id, 'peace');
            }
        }
        this.vfx.spawnHealSparkles(wx, wy, 36);
        this.vfx.spawnBlessing?.(wx, wy, 36, 'peace');
        this.audio?.playPeaceTreaty();
        this.world.logEvent('peace', 'event.peace', 'All Realms');
        return true;
    }

    _forceWar(wx, wy) {
        for (const a of this.ai.villages) {
            for (const b of this.ai.villages) {
                if (a.id !== b.id && a.race !== b.race && a.kingdomId !== b.kingdomId) a.setRelation(b.id, 'war');
            }
        }
        this.vfx.spawnExplosion(wx, wy, 0.7);
        this.vfx.spawnWarDeclared?.(wx, wy);
        this.audio?.playWarHorn();
        this.world.logEvent('war', 'event.war', 'All Realms');
        return true;
    }

    _inspireVillage(cx, cy, wx, wy) {
        const tile = this.world.getTile(cx, cy);
        const village = tile && tile.zoneOwner !== null ? this.ai.getVillage(tile.zoneOwner) : null;
        if (village) {
            village.addTech(35, this.world);
            this.vfx.spawnHealSparkles(wx, wy, 28);
            this.vfx.spawnBlessing?.(wx, wy, 28, 'inspire');
            this._sfx(wx, wy)?.playVillageFounded();
            return true;
        }
        // Fallback: boost nearest village within 16 tiles
        const near = this.ai.villages.find((v) => dist(v.centerX, v.centerY, cx, cy) <= 16);
        if (near) {
            near.addTech(35, this.world);
            const nx = (near.centerX + 0.5) * this.world.tileSize;
            const ny = (near.centerY + 0.5) * this.world.tileSize;
            this.vfx.spawnHealSparkles(nx, ny, 28);
            this.vfx.spawnBlessing?.(nx, ny, 28, 'inspire');
            this._sfx(nx, ny)?.playVillageFounded();
            return true;
        }
        return false;
    }

    _blessChampion(cx, cy, wx, wy) {
        const entity = this.ai.findNearestEntityAt(cx + 0.5, cy + 0.5, 3.0);
        if (!entity) return false;
        entity.infected = false;
        if (!entity.traits.includes('veteran')) entity.traits.push('veteran');
        if (!entity.traits.includes('strong')) entity.traits.push('strong');
        entity.maxHp = Math.round(entity.maxHp * 1.35);
        entity.hp = entity.maxHp;
        entity.gainXp(25);
        this.vfx.spawnHealSparkles(wx, wy, 18);
        this.vfx.spawnBlessing?.(wx, wy, 18, 'crown');
        this._sfx(wx, wy)?.playMagicChime();
        this.world.logEvent('crown', 'event.blessed', entity.name);
        return true;
    }

    _solarNova(cx, cy, wx, wy) {
        const w = this.world;
        const r = 6;
        if (this.vfx.spawnNova) {
            // fireball, shock rings, mushroom cloud, crater, burn ring and a long afterglow (js/vfx.js)
            this.vfx.spawnNova(wx, wy, r * w.tileSize);
        } else {
            this.vfx.spawnExplosion(wx, wy, 2.2);
            this.vfx.addShake(18, wx, wy);
            this.vfx.spawnFlash?.(wx, wy, 230, '#fff1c1', 1.1);
            this.vfx.flashScreen?.('#fff6e0', 0.6, 0.8, wx, wy);
            this.vfx.spawnPillar?.(wx, wy, '#ffe8a3', 40, 1.2);
        }
        this.vfx.spawnRing?.(wx, wy, 150, '#ffd166', 0.9);
        this._sfx(wx, wy)?.playSolarNova();
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                const d = Math.hypot(dx, dy);
                if (d > r + 0.3) continue;
                const tile = w.getTile(cx + dx, cy + dy);
                if (!tile) continue;
                tile.resource = null;
                w.extinguishTile(tile);
                if (d < 2.2) {
                    tile.type = TileType.LAVA;
                    tile.temperature = 1;
                    tile.moisture = 0;
                    tile.vegetation = 0;
                    w.lavaTiles.add(tile);
                } else if (d < 4.5) {
                    tile.type = TileType.ASH;
                    tile.vegetation = 0;
                    w.lavaTiles.delete(tile);
                } else if (tile.isFlammable()) {
                    w.igniteTile(tile, 65);
                }
                w.markDirty(tile);
            }
        }
        this.ai.damageEntitiesInRadius(cx + 0.5, cy + 0.5, r + 2, 220, 4.5, false);
        this.ai.damageBuildingsInRadius(cx + 0.5, cy + 0.5, r + 1.5, 9999);
        this.world.logEvent('nuke', 'event.nuke', `(${cx},${cy})`);
        return true;
    }
}
