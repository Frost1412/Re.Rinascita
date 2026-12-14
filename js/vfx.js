/**
 * High-performance 2D VFX & Particle Engine with pre-allocated Object Pooling.
 * Reuses particle objects in-place to eliminate Garbage Collection spikes
 * during massive explosions, meteors, lightning storms, and continuous rain.
 */

export class ParticleSystem {
    constructor(maxParticles = 1200) {
        this.maxParticles = maxParticles;
        this.activeCount = 0;

        // Pre-allocated flat object pool (zero GC churn on emit/expire)
        this.pool = new Array(maxParticles);
        for (let i = 0; i < maxParticles; i++) {
            this.pool[i] = {
                active: false,
                x: 0,
                y: 0,
                vx: 0,
                vy: 0,
                size: 2,
                color: '#fff',
                life: 0,
                maxLife: 1,
                gravity: 0,
                shrink: true,
            };
        }
        this._cursor = 0;

        this.bolts = []; // Active lightning bolt visuals
        this.shockwaves = []; // Expanding rings
        this.meteors = []; // Falling meteor projectiles with onImpact callback
        this.ufos = []; // Roaming flying UFO saucers with tractor beams
        this.projectiles = []; // Turret/Watchtower stones, cannonballs & plasma bolts
        this.pillars = [];     // Divine vertical light beams (ascension, coronation, phoenix, nova)
        this.texts = [];       // Floating outlined damage/gold/era popups
        this.slashes = [];     // MIT-style procedural pixel melee slash arcs

        // Screenshake state
        this.shakeIntensity = 0;
        this.shakeX = 0;
        this.shakeY = 0;
    }

    /** Backwards-compatible count of active particles. */
    get particles() {
        return { length: this.activeCount };
    }

    /** Adds screenshake impulse (world pixels). */
    addShake(amount) {
        this.shakeIntensity = Math.min(18, Math.max(this.shakeIntensity, amount));
    }

    /** Reuses a pooled particle slot in world pixel coordinates. */
    emit(wx, wy, vx, vy, size, color, life, gravity = 0, shrink = true) {
        const p = this.pool[this._cursor];
        this._cursor = (this._cursor + 1) % this.maxParticles;

        if (!p.active) this.activeCount++;
        p.active = true;
        p.x = wx;
        p.y = wy;
        p.vx = vx;
        p.vy = vy;
        p.size = size;
        p.color = color;
        p.life = life;
        p.maxLife = life;
        p.gravity = gravity;
        p.shrink = shrink;
    }

    /** Spawns a visual projectile fired from a Watchtower or Turret toward a target. */
    /** Spawns an expanding shockwave ring. */
    spawnRing(wx, wy, maxRadius = 36, color = '#ffd166', life = 0.55) {
        if (this.shockwaves.length >= 24) this.shockwaves.shift();
        this.shockwaves.push({ x: wx, y: wy, radius: 2, maxRadius, color, life, maxLife: life });
    }

    /** Spawns a vertical divine light pillar (coronation, era ascension, coup, phoenix rebirth). */
    spawnPillar(wx, wy, color = '#ffe8a3', width = 18, life = 1.1) {
        if (this.pillars.length >= 12) this.pillars.shift();
        this.pillars.push({ x: wx, y: wy, color, width, life, maxLife: life });
    }

    /** Spawns a crisp MIT-style procedural pixel melee slash arc. */
    spawnSlash(wx, wy, angle = 0, color = '#fff3b0', size = 11, life = 0.16) {
        if (this.slashes.length >= 28) this.slashes.shift();
        this.slashes.push({ x: wx, y: wy, angle, color, size, life, maxLife: life });
    }

    /** Spawns a sharp diamond/cross hit impact spark cluster. */
    spawnImpact(wx, wy, color = '#ffe066') {
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, -0.7]];
        for (const [dx, dy] of dirs) {
            this.emit(wx, wy, dx * 42, dy * 42, 2.2, color, 0.16, 0, true);
        }
    }

    /** Spawns a crisp floating pixel-outlined popup label (-24, +2g, T2!, LV UP!). */
    spawnText(wx, wy, text, color = '#fff3b0', life = 1.0) {
        if (this.texts.length >= 48) this.texts.shift();
        this.texts.push({ x: wx, y: wy, vy: -22, text: String(text), color, life, maxLife: life });
    }

    spawnProjectile(x1, y1, x2, y2, kind = 'stone') {
        const life = kind === 'plasma' ? 0.16 : 0.34;
        this.projectiles.push({ x1, y1, x2, y2, kind, life, maxLife: life });
    }

    /** Generic pooled radial particle burst (used for blood splatters, rising souls, footprints). */
    spawnBurst(wx, wy, count = 4, opts = {}) {
        const color = opts.color ?? '#ffffff';
        const minSpeed = opts.minSpeed ?? 8;
        const maxSpeed = opts.maxSpeed ?? 32;
        const size = opts.size ?? 2;
        const life = opts.life ?? 0.45;
        const gravity = opts.gravity ?? 0;
        const shrink = opts.shrink ?? true;
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = minSpeed + Math.random() * Math.max(0, maxSpeed - minSpeed);
            this.emit(
                wx,
                wy,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed,
                size,
                color,
                life * (0.75 + Math.random() * 0.45),
                gravity,
                shrink
            );
        }
    }

    /** Dramatic multi-stage layered pixel explosion (cream core -> gold/amber -> crimson embers -> billowing charcoal smoke + radial shockwave spray). */
    spawnExplosion(wx, wy, scale = 1.0) {
        // 1. Bright core flash pixels (cream-white -> golden-yellow)
        const coreCount = Math.floor(12 * scale);
        for (let i = 0; i < coreCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = (10 + Math.random() * 38) * scale;
            this.emit(
                wx,
                wy,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed - 8,
                3 + Math.random() * 3,
                i % 2 === 0 ? '#fff8dc' : '#ffe066',
                0.22 + Math.random() * 0.16,
                20,
                true
            );
        }

        // 2. Fiery amber & crimson sparks arcing outward
        const sparkCount = Math.floor(24 * scale);
        const colors = ['#ffd166', '#ff9f1c', '#ff6b00', '#e63946'];
        for (let i = 0; i < sparkCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = (34 + Math.random() * 105) * scale;
            const color = colors[Math.floor(Math.random() * colors.length)];
            this.emit(
                wx,
                wy,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed - 22,
                2 + Math.random() * 2.5,
                color,
                0.32 + Math.random() * 0.42,
                155,
                true
            );
        }

        // 3. Crisp radial pixel dust/foam shockwave ring (1.5-2px specks)
        const sprayCount = Math.floor(20 * scale);
        for (let i = 0; i < sprayCount; i++) {
            const angle = (i / Math.max(1, sprayCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
            const speed = (68 + Math.random() * 44) * scale;
            this.emit(
                wx,
                wy,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed,
                2,
                i % 3 === 0 ? '#f8f9fa' : '#d6ccc2',
                0.36 + Math.random() * 0.2,
                35,
                true
            );
        }

        // 4. Billowing multi-tone charcoal smoke plumes rising skyward
        const smokeCount = Math.floor(14 * scale);
        const smokeColors = ['rgba(43, 45, 66, 0.80)', 'rgba(66, 60, 68, 0.72)', 'rgba(90, 82, 86, 0.62)'];
        for (let i = 0; i < smokeCount; i++) {
            this.emit(
                wx + (Math.random() - 0.5) * 16 * scale,
                wy + (Math.random() - 0.5) * 10 * scale,
                (Math.random() - 0.5) * 22,
                -26 - Math.random() * 34,
                5 + Math.random() * 5.5,
                smokeColors[i % smokeColors.length],
                0.72 + Math.random() * 0.62,
                -10,
                false
            );
        }

        this.shockwaves.push({
            x: wx,
            y: wy,
            radius: 4,
            maxRadius: 52 * scale,
            color: 'rgba(255, 228, 140, 0.90)',
            life: 0.38,
            maxLife: 0.38,
        });
        this.shockwaves.push({
            x: wx,
            y: wy,
            radius: 2,
            maxRadius: 34 * scale,
            color: 'rgba(240, 240, 245, 0.55)',
            life: 0.48,
            maxLife: 0.48,
        });
    }

    /** Spawns falling rain or acid droplets around (wx, wy). */
    spawnRainDrops(wx, wy, spreadPx = 28, isAcid = false) {
        const count = isAcid ? 3 : 4;
        const color = isAcid ? '#80ed99' : '#72efdd';
        for (let i = 0; i < count; i++) {
            this.emit(
                wx + (Math.random() - 0.5) * spreadPx * 2,
                wy - 18 - Math.random() * 14,
                isAcid ? 8 : -8,
                110 + Math.random() * 45,
                isAcid ? 2.5 : 2,
                color,
                0.22 + Math.random() * 0.14,
                0,
                false
            );
        }
    }

    /** Spawns rising healing / divine light sparkles. */
    spawnHealSparkles(wx, wy, spreadPx = 22) {
        const colors = ['#caf0f8', '#90e0ef', '#ffd166', '#ffffff'];
        for (let i = 0; i < 4; i++) {
            this.emit(
                wx + (Math.random() - 0.5) * spreadPx * 2,
                wy + (Math.random() - 0.5) * spreadPx,
                (Math.random() - 0.5) * 14,
                -26 - Math.random() * 24,
                2 + Math.random() * 2,
                colors[Math.floor(Math.random() * colors.length)],
                0.45 + Math.random() * 0.35,
                -10,
                true
            );
        }
    }

    /** Spawns rising purple-green plague spores. */
    spawnPlagueSpores(wx, wy, spreadPx = 20) {
        const colors = ['#9b5de5', '#b5179e', '#6a994e'];
        for (let i = 0; i < 4; i++) {
            this.emit(
                wx + (Math.random() - 0.5) * spreadPx * 2,
                wy + (Math.random() - 0.5) * spreadPx,
                (Math.random() - 0.5) * 18,
                -18 - Math.random() * 18,
                2.5 + Math.random() * 1.5,
                colors[Math.floor(Math.random() * colors.length)],
                0.55 + Math.random() * 0.35,
                -5,
                true
            );
        }
    }

    /** Triggers a dramatic jagged sky-to-ground lightning bolt. */
    spawnLightningBolt(wx, wy) {
        const segments = [];
        let cx = wx + (Math.random() - 0.5) * 40;
        const steps = 9;
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const nx = i === steps ? wx : cx + (wx - cx) * (1 / (steps - i + 1)) + (Math.random() - 0.5) * 26;
            const ny = i === steps ? wy : wy - 190 * (1 - t);
            segments.push({ x: nx, y: ny });
            cx = nx;
        }
        this.bolts.push({ segments, life: 0.24, maxLife: 0.24 });
        this.spawnExplosion(wx, wy, 0.85);
        this.addShake(9);
    }

    /** Launches a diagonal falling meteor projectile that triggers onImpact on landing. */
    spawnMeteor(targetWx, targetWy, onImpact) {
        this.meteors.push({
            x: targetWx - 150,
            y: targetWy - 240,
            tx: targetWx,
            ty: targetWy,
            speed: 310,
            trailTimer: 0,
            onImpact,
        });
    }

    /** Launches a hovering metallic UFO saucer that fires cyan plasma beams across the map. */
    spawnUfo(startWx, startWy, onBeam) {
        const angle = Math.random() * Math.PI * 2;
        this.ufos.push({
            x: startWx,
            y: startWy,
            vx: Math.cos(angle) * 52,
            vy: Math.sin(angle) * 52,
            life: 11.0,
            maxLife: 11.0,
            beamTimer: 0.9,
            beamActive: 0,
            onBeam,
        });
    }

    /** Updates pooled particles, bolts, shockwaves, meteors, UFOs, and screenshake. */
    update(dt) {
        // Screenshake decay
        if (this.shakeIntensity > 0.1) {
            this.shakeX = (Math.random() - 0.5) * 2 * this.shakeIntensity;
            this.shakeY = (Math.random() - 0.5) * 2 * this.shakeIntensity;
            this.shakeIntensity *= Math.pow(0.015, dt);
        } else {
            this.shakeIntensity = 0;
            this.shakeX = 0;
            this.shakeY = 0;
        }

        // In-place update over pre-allocated particle pool
        if (this.activeCount > 0) {
            const pool = this.pool;
            for (let i = 0; i < this.maxParticles; i++) {
                const p = pool[i];
                if (!p.active) continue;
                p.life -= dt;
                if (p.life <= 0) {
                    p.active = false;
                    this.activeCount--;
                    continue;
                }
                p.vy += p.gravity * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
            }
        }

        // Swap-and-pop removal for bolts
        for (let i = this.bolts.length - 1; i >= 0; i--) {
            this.bolts[i].life -= dt;
            if (this.bolts[i].life <= 0) {
                this.bolts[i] = this.bolts[this.bolts.length - 1];
                this.bolts.pop();
            }
        }

        // Swap-and-pop removal for shockwaves
        for (let i = this.shockwaves.length - 1; i >= 0; i--) {
            const s = this.shockwaves[i];
            s.life -= dt;
            if (s.life <= 0) {
                this.shockwaves[i] = this.shockwaves[this.shockwaves.length - 1];
                this.shockwaves.pop();
                continue;
            }
            s.radius = s.maxRadius * (1 - s.life / s.maxLife);
        }

        // Update divine light pillars
        for (let i = this.pillars.length - 1; i >= 0; i--) {
            this.pillars[i].life -= dt;
            if (this.pillars[i].life <= 0) {
                this.pillars[i] = this.pillars[this.pillars.length - 1];
                this.pillars.pop();
            }
        }

        // Update melee pixel slashes
        for (let i = this.slashes.length - 1; i >= 0; i--) {
            this.slashes[i].life -= dt;
            if (this.slashes[i].life <= 0) {
                this.slashes[i] = this.slashes[this.slashes.length - 1];
                this.slashes.pop();
            }
        }

        // Update floating text popups
        for (let i = this.texts.length - 1; i >= 0; i--) {
            const t = this.texts[i];
            t.life -= dt;
            t.y += t.vy * dt;
            t.vy *= Math.pow(0.25, dt);
            if (t.life <= 0) {
                this.texts[i] = this.texts[this.texts.length - 1];
                this.texts.pop();
            }
        }

        // Update falling meteors
        for (let i = this.meteors.length - 1; i >= 0; i--) {
            const m = this.meteors[i];
            const dx = m.tx - m.x;
            const dy = m.ty - m.y;
            const dist = Math.hypot(dx, dy);
            const step = m.speed * dt;

            m.trailTimer += dt;
            if (m.trailTimer >= 0.015) {
                m.trailTimer = 0;
                this.emit(
                    m.x + (Math.random() - 0.5) * 8,
                    m.y + (Math.random() - 0.5) * 8,
                    (Math.random() - 0.5) * 18,
                    (Math.random() - 0.5) * 18,
                    4 + Math.random() * 4,
                    Math.random() < 0.5 ? '#ff7b00' : '#ffd43b',
                    0.3 + Math.random() * 0.2,
                    -10,
                    true
                );
                this.emit(m.x, m.y, (Math.random() - 0.5) * 14, -14, 5, 'rgba(60, 50, 48, 0.55)', 0.45, -12, false);
            }

            if (dist <= step) {
                this.meteors[i] = this.meteors[this.meteors.length - 1];
                this.meteors.pop();
                this.spawnExplosion(m.tx, m.ty, 1.8);
                this.addShake(14);
                m.onImpact?.();
            } else {
                m.x += (dx / dist) * step;
                m.y += (dy / dist) * step;
            }
        }

        // Update hovering UFO saucers
        for (let i = this.ufos.length - 1; i >= 0; i--) {
            const u = this.ufos[i];
            u.life -= dt;
            if (u.life <= 0) {
                this.ufos[i] = this.ufos[this.ufos.length - 1];
                this.ufos.pop();
                continue;
            }
            u.x += u.vx * dt;
            u.y += u.vy * dt + Math.sin(u.life * 4) * 14 * dt;
            u.beamActive = Math.max(0, u.beamActive - dt);
            u.beamTimer -= dt;
            if (u.beamTimer <= 0) {
                u.beamTimer = 1.65;
                u.beamActive = 0.45;
                this.emit(u.x, u.y + 18, 0, 120, 4, '#72efdd', 0.25, 0, true);
                this.addShake(4);
                u.onBeam?.(u.x, u.y);
            }
        }

        // Update turret / watchtower projectiles
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            this.projectiles[i].life -= dt;
            if (this.projectiles[i].life <= 0) {
                this.projectiles.splice(i, 1);
            }
        }
    }

    /** Renders all active VFX with minimal canvas state changes. */
    render(ctx) {
        // Shockwave rings
        if (this.shockwaves.length > 0) {
            ctx.lineWidth = 3;
            for (let i = 0; i < this.shockwaves.length; i++) {
                const s = this.shockwaves[i];
                ctx.globalAlpha = Math.max(0, s.life / s.maxLife);
                ctx.strokeStyle = s.color;
                ctx.beginPath();
                ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
                ctx.stroke();
            }
        }

        // Pooled particles
        if (this.activeCount > 0) {
            const pool = this.pool;
            for (let i = 0; i < this.maxParticles; i++) {
                const p = pool[i];
                if (!p.active) continue;
                const ratio = Math.max(0, p.life / p.maxLife);
                const sz = p.shrink ? p.size * ratio : p.size;
                ctx.globalAlpha = ratio;
                ctx.fillStyle = p.color;
                ctx.fillRect(p.x - sz * 0.5, p.y - sz * 0.5, sz, sz);
            }
        }
        ctx.globalAlpha = 1;

        // Falling meteors
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            ctx.fillStyle = '#ff6b35';
            ctx.beginPath();
            ctx.arc(m.x, m.y, 11, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ffd43b';
            ctx.beginPath();
            ctx.arc(m.x + 2, m.y + 2, 6, 0, Math.PI * 2);
            ctx.fill();
        }

        // Procedural pixel melee slash arcs (Sprite Fusion MIT-inspired crispness)
        for (let i = 0; i < this.slashes.length; i++) {
            const s = this.slashes[i];
            const ratio = Math.max(0, s.life / s.maxLife);
            const sweep = 1.65;
            const start = s.angle - sweep * 0.5;
            const end = start + sweep * (1 - ratio * 0.45);
            ctx.save();
            ctx.globalAlpha = ratio;
            ctx.strokeStyle = s.color;
            ctx.lineWidth = 3 * ratio + 1;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.size, start, end);
            ctx.stroke();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.size - 1, start + 0.12, end - 0.08);
            ctx.stroke();
            ctx.restore();
        }

        // Jagged lightning bolts
        for (let i = 0; i < this.bolts.length; i++) {
            const b = this.bolts[i];
            ctx.globalAlpha = Math.max(0, b.life / b.maxLife);
            ctx.strokeStyle = '#90e0ef';
            ctx.lineWidth = 6;
            ctx.beginPath();
            for (let j = 0; j < b.segments.length; j++) {
                const pt = b.segments[j];
                if (j === 0) ctx.moveTo(pt.x, pt.y);
                else ctx.lineTo(pt.x, pt.y);
            }
            ctx.stroke();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.5;
            ctx.stroke();
        }
        ctx.globalAlpha = 1;

        // Hovering metallic UFO saucers with cyan plasma beam
        for (let i = 0; i < this.ufos.length; i++) {
            const u = this.ufos[i];
            // Ground shadow
            ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
            ctx.fillRect(u.x - 14, u.y + 26, 28, 8);
            // Active tractor / plasma beam
            if (u.beamActive > 0) {
                ctx.fillStyle = 'rgba(114, 239, 221, 0.42)';
                ctx.fillRect(u.x - 8, u.y + 4, 16, 28);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
                ctx.fillRect(u.x - 3, u.y + 4, 6, 28);
            }
            // Saucer body
            ctx.fillStyle = '#2b2d42';
            ctx.fillRect(u.x - 16, u.y - 3, 32, 8);
            ctx.fillStyle = '#adb5bd';
            ctx.fillRect(u.x - 14, u.y - 2, 28, 5);
            ctx.fillStyle = '#72efdd'; // glowing cockpit dome
            ctx.fillRect(u.x - 7, u.y - 8, 14, 6);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(u.x - 4, u.y - 7, 5, 2);
            // Running lights
            const blink = Math.floor(u.life * 8) % 2 === 0 ? '#ffd166' : '#ff595e';
            ctx.fillStyle = blink;
            ctx.fillRect(u.x - 10, u.y + 1, 3, 2);
            ctx.fillRect(u.x - 1, u.y + 1, 3, 2);
            ctx.fillRect(u.x + 8, u.y + 1, 3, 2);
        }

        // Turret & Watchtower projectiles (parabolic stones, cannonballs, plasma beams!)
        for (let i = 0; i < this.projectiles.length; i++) {
            const p = this.projectiles[i];
            const prog = 1 - Math.max(0, p.life / p.maxLife);
            if (p.kind === 'plasma') {
                ctx.strokeStyle = '#72efdd';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.moveTo(p.x1, p.y1);
                ctx.lineTo(p.x2, p.y2);
                ctx.stroke();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1;
                ctx.stroke();
            } else if (p.kind === 'arrow') {
                const px = p.x1 + (p.x2 - p.x1) * prog;
                const arc = Math.sin(prog * Math.PI) * 10;
                const py = p.y1 + (p.y2 - p.y1) * prog - arc;
                const ang = Math.atan2(p.y2 - p.y1, p.x2 - p.x1);
                ctx.save();
                ctx.translate(px, py);
                ctx.rotate(ang);
                ctx.fillStyle = '#e6ccb2';
                ctx.fillRect(-5, -0.7, 8, 1.4);
                ctx.fillStyle = '#f8f9fa';
                ctx.fillRect(3, -1.2, 2.5, 2.4);
                ctx.fillStyle = '#72efdd';
                ctx.fillRect(-6, -1.2, 2, 2.4);
                ctx.restore();
            } else {
                const px = p.x1 + (p.x2 - p.x1) * prog;
                const arc = p.kind === 'stone' ? Math.sin(prog * Math.PI) * 18 : Math.sin(prog * Math.PI) * 6;
                const py = p.y1 + (p.y2 - p.y1) * prog - arc;
                ctx.fillStyle = p.kind === 'cannon' ? '#ff7b00' : '#ced4da';
                ctx.fillRect(px - 2, py - 2, 4, 4);
                if (p.kind === 'cannon') {
                    ctx.fillStyle = '#fff3b0';
                    ctx.fillRect(px - 1, py - 1, 2, 2);
                }
            }
        }

        // Meteor target warning shadow growing on the ground prior to impact
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            const rem = Math.hypot(m.tx - m.x, m.ty - m.y);
            const r = Math.max(6, Math.min(26, 26 - rem * 0.08));
            ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
            ctx.beginPath();
            ctx.ellipse(m.tx, m.ty, r, r * 0.55, 0, 0, Math.PI * 2);
            ctx.fill();
        }

        // Divine vertical light pillars (era ascension, coronation, coup, phoenix rebirth, solar nova)
        for (let i = 0; i < this.pillars.length; i++) {
            const pl = this.pillars[i];
            const a = Math.max(0, pl.life / pl.maxLife);
            const hw = pl.width * (0.4 + 0.6 * a) * 0.5;
            ctx.globalAlpha = a * 0.42;
            ctx.fillStyle = pl.color;
            ctx.fillRect(pl.x - hw, pl.y - 260, hw * 2, 264);
            ctx.globalAlpha = a * 0.78;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(pl.x - hw * 0.35, pl.y - 260, hw * 0.7, 262);
        }
        ctx.globalAlpha = 1;

        // Crisp floating outlined popups (-24, +2g, T2!, LV UP!)
        if (this.texts.length > 0) {
            ctx.font = '700 10px "Be Vietnam Pro", ui-sans-serif, sans-serif';
            ctx.textAlign = 'center';
            ctx.lineJoin = 'round';
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
            for (let i = 0; i < this.texts.length; i++) {
                const t = this.texts[i];
                ctx.globalAlpha = Math.max(0, Math.min(1, (t.life / t.maxLife) * 1.4));
                ctx.strokeText(t.text, t.x, t.y);
                ctx.fillStyle = t.color;
                ctx.fillText(t.text, t.x, t.y);
            }
            ctx.globalAlpha = 1;
        }
    }
}
