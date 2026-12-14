import { nextSimId } from './simContext.js';
/**
 * Race-specific multi-passenger maritime Vessels for RE.Rinascita v10.0:
 * - Human (Galleon): carries 8 passengers, balanced trader/fisher
 * - Elf (Swan Skiff): carries 4 passengers, eco-friendly kelp/fish glide
 * - Dwarf (Ironclad Barge): carries 6 passengers, 1.5x cargo, deep pearl/crystal dredge
 * - Orc (Skull Longship): carries 8 soldiers for rapid amphibious coastal raids
 */


export const VESSEL_SPECS = Object.freeze({
    human: { label: 'Galleon', capacity: 14, speed: 2.35, cargoMult: 1.0, hull: '#8d5524', hullDark: '#522f12', sail: '#f8f9fa', trim: '#ffd166' },
    elf:   { label: 'Swan Ship', capacity: 12, speed: 2.8, cargoMult: 1.0, hull: '#e9ecef', hullDark: '#adb5bd', sail: '#72efdd', trim: '#52b788' },
    dwarf: { label: 'Ironclad', capacity: 14, speed: 2.0, cargoMult: 1.5, hull: '#495057', hullDark: '#2b2d42', sail: '#f4a261', trim: '#ffd166' },
    orc:   { label: 'War Longship', capacity: 16, speed: 2.55, cargoMult: 1.0, hull: '#3d2222', hullDark: '#211010', sail: '#d62828', trim: '#e9ecef' },
});

export class Vessel {
    /**
     * @param {string} race - 'human' | 'elf' | 'dwarf' | 'orc'
     * @param {string} kind - 'fishing' | 'trader' | 'expedition' | 'ferry' | 'warship'
     * @param {number} villageId
     * @param {number} x
     * @param {number} y
     */
    constructor(race, kind, villageId, x, y) {
        const spec = VESSEL_SPECS[race] || VESSEL_SPECS.human;
        const isLarge = kind === 'expedition' || kind === 'warship' || kind === 'trader';
        this.id = nextSimId('vessel');
        this.race = race;
        this.kind = kind;
        this.isLarge = isLarge;
        this.villageId = villageId;
        this.x = x;
        this.y = y;
        this.tx = x;
        this.ty = y;
        this.homeX = x;
        this.homeY = y;
        this.capacity = isLarge ? spec.capacity : 2;
        this.minCrew = kind === 'expedition' ? 10 : (kind === 'warship' ? 6 : (kind === 'fishing' ? 1 : 2));
        this.speed = isLarge ? spec.speed : spec.speed * 0.92;
        this.cargoMult = spec.cargoMult;
        this.maxHp = kind === 'warship' ? 320 : (isLarge ? 260 : 55);
        this.hp = this.maxHp;
        this.attackCooldown = 0;
        this.campaignId = null;
        this.targetVillageId = null;
        this.beachhead = null;
        this.bombardTimer = 0;
        this.passengers = []; // entity IDs currently aboard
        this.cargo = { fish: 0, pearl: 0, kelp: 0, gold: 0 };
        this.state = 'docked'; // 'docked' | 'boarding' | 'outbound' | 'returning'
        this.timer = 0;
        this.facing = 1;
    }

    readyToSail() {
        return this.passengers.length >= this.minCrew;
    }

    takeDamage(amount) {
        this.hp = Math.max(0, this.hp - amount);
        return this.hp <= 0;
    }

    board(entityId) {
        if (this.passengers.length >= this.capacity) return false;
        if (this.passengers.includes(entityId)) return false;
        this.passengers.push(entityId);
        return true;
    }

    disembarkAll() {
        const out = this.passengers.slice();
        this.passengers.length = 0;
        return out;
    }

    /** Steps vessel smoothly across water tiles toward (tx, ty). */
    stepToward(dt, world, gx, gy) {
        const dx = gx - this.x;
        const dy = gy - this.y;
        const d = Math.hypot(dx, dy);
        if (d <= 0.45) return true;
        this.facing = dx >= 0 ? 1 : -1;
        const move = Math.min(d, this.speed * dt);
        const nx = this.x + (dx / d) * move;
        const ny = this.y + (dy / d) * move;
        const tile = world.getTile(Math.floor(nx), Math.floor(ny));
        if (tile && tile.isWater() && !(this.isLarge && tile.hasStilts)) {
            this.x = nx;
            this.y = ny;
        }
        return d <= 0.6;
    }
}
