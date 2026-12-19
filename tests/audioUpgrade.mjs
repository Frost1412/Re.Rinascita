// Audio upgrade (js/audio.js, js/audioMusic.js, js/audioAmbience.js): positional mix, voice budget,
// world-event cues, music mood / sequencer, ambience beds, bus levels and the headless no-op contract.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { AudioEngine, spatialMix, VoiceBudget, PRIORITY, EVENT_CUES, DEFAULT_VOLUMES } from '../js/audio.js';
import { MOODS, MOOD_HOLD, pickMood, planStep, stepDuration } from '../js/audioMusic.js';
import { sampleView, bedTargets } from '../js/audioAmbience.js';
import { World } from '../js/world.js';
import { TileType } from '../js/config.js';

const VIEW = { x: 500, y: 300, halfW: 400, halfH: 225, zoom: 1.1, tileSize: 16 };

/** Deterministic [0, 1) generator for the sequencer. */
function lcg(seed = 7) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export default function register(test) {
    test('Audio spatialMix: centred is loud, edges pan, far off-screen fades out, floor holds', () => {
        const c = spatialMix(500, 300, VIEW);
        assert.equal(c.pan, 0);
        assert.ok(c.gain > 0.95, `centre gain ${c.gain}`);
        const right = spatialMix(880, 300, VIEW);
        const left = spatialMix(120, 300, VIEW);
        assert.ok(right.pan > 0.5 && left.pan < -0.5, 'edges pan to their side');
        assert.ok(Math.abs(right.pan) <= 0.85 && Math.abs(left.pan) <= 0.85, 'pan never hard-sided');
        const near = spatialMix(1000, 300, VIEW); // just past the right edge
        const far = spatialMix(500 + 400 * 3, 300, VIEW); // 3 half-widths away
        assert.ok(near.gain > far.gain, 'gain falls with distance');
        assert.ok(far.gain < 0.03, `far gain ${far.gain}`);
        assert.ok(spatialMix(500 + 400 * 3, 300, VIEW, { floor: 0.25 }).gain >= 0.25, 'floor keeps events audible');
        // no view yet (before the first frame): centred, full gain
        assert.deepEqual(spatialMix(10, 10, null), { gain: 1, pan: 0 });
        // zoomed far out, small sounds recede
        assert.ok(spatialMix(500, 300, { ...VIEW, zoom: 0.3 }).gain < c.gain);
    });

    test('Audio VoiceBudget: chatter gets a smaller share, events always find room, voices expire', () => {
        const b = new VoiceBudget(10);
        let chatter = 0;
        for (let i = 0; i < 20; i++) if (b.admit(0, 1, PRIORITY.CHATTER)) chatter++;
        assert.equal(chatter, 6, 'chatter capped at 60% of the budget');
        let normal = 0;
        for (let i = 0; i < 20; i++) if (b.admit(0, 1, PRIORITY.NORMAL)) normal++;
        assert.equal(normal, 4, 'normal fills the rest of the budget');
        let events = 0;
        for (let i = 0; i < 20; i++) if (b.admit(0, 1, PRIORITY.EVENT)) events++;
        assert.equal(events, 8, 'events get 8 voices of headroom past the budget');
        assert.equal(b.admit(0.5, 1, PRIORITY.EVENT), false);
        assert.equal(b.admit(1.01, 1, PRIORITY.CHATTER), true, 'ended voices free their slot');
        assert.equal(b.active, 1);
    });

    test('Audio EVENT_CUES: every cue is a method, every key is a real logged event', () => {
        const engine = new AudioEngine();
        const src = readdirSync(new URL('../js/', import.meta.url))
            .filter((f) => f.endsWith('.js'))
            .map((f) => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'))
            .join('\n');
        for (const [key, c] of Object.entries(EVENT_CUES)) {
            assert.ok(src.includes(`'${key}'`), `${key} is logged somewhere`);
            if (c === null) continue;
            assert.equal(typeof engine[c.cue], 'function', `${key} → ${c.cue}`);
            if (c.floor !== undefined) assert.ok(c.floor > 0 && c.floor < 1, `${key} floor in (0, 1)`);
        }
        // events with their own direct sound at the source are not cued again
        for (const key of ['event.crabzilla', 'event.ufo', 'event.peace', 'event.war', 'event.blessed', 'event.nuke']) {
            assert.ok(!EVENT_CUES[key], `${key} is played directly, not cued`);
        }
    });

    test('Audio onWorldEvent: cues known events at their tile, ignores the rest, never throws headless', () => {
        const engine = new AudioEngine();
        engine.setListener(VIEW);
        assert.equal(engine.onWorldEvent(null), false);
        assert.equal(engine.onWorldEvent({ textKey: 'event.unknown', x: 1, y: 1 }), false);
        assert.equal(engine.onWorldEvent({ textKey: 'event.nuke', x: 1, y: 1 }), false);
        const calls = [];
        engine.playTechUp = function () {
            calls.push({ ...this._pos });
            this._pos = null;
        };
        assert.equal(engine.onWorldEvent({ textKey: 'event.tech', x: 10, y: 4 }), true);
        assert.deepEqual([calls[0].x, calls[0].y], [10.5 * 16, 4.5 * 16], 'placed at the tile centre');
        assert.equal(calls[0].opts.floor, EVENT_CUES['event.tech'].floor);
        // global cues are unpanned; a headless engine plays nothing and does not throw
        assert.equal(new AudioEngine().onWorldEvent({ textKey: 'event.age', x: 3, y: 3 }), true);
    });

    test('Audio World.logEvent feeds onEvent and survives a throwing hook', () => {
        const w = new World(16, 16, 16);
        const seen = [];
        w.onEvent = (e) => seen.push(e.textKey);
        w.logEvent('tech', 'event.tech', 'x', 3, 4);
        w.onEvent = () => {
            throw new Error('cue failure');
        };
        assert.doesNotThrow(() => w.logEvent('war', 'event.war', 'y'));
        assert.deepEqual(seen, ['event.tech']);
        assert.equal(w.majorEvents.length, 2, 'both events logged');
    });

    test('Audio pickMood: war enters fast, leaves slowly; night/calm hold before switching', () => {
        assert.equal(pickMood({ war: false, night: false }, 'calm', 0), 'calm');
        assert.equal(pickMood({ war: true }, 'calm', MOOD_HOLD.toWar - 0.1), 'calm');
        assert.equal(pickMood({ war: true }, 'calm', MOOD_HOLD.toWar), 'war');
        assert.equal(pickMood({ war: false }, 'war', MOOD_HOLD.fromWar - 0.1), 'war', 'war lingers');
        assert.equal(pickMood({ war: false }, 'war', MOOD_HOLD.fromWar), 'calm');
        assert.equal(pickMood({ night: true }, 'calm', MOOD_HOLD.other - 0.1), 'calm');
        assert.equal(pickMood({ night: true }, 'calm', MOOD_HOLD.other), 'night');
        assert.equal(pickMood({ war: true, night: true }, 'night', 99), 'war', 'war outranks night');
        assert.ok(MOOD_HOLD.toWar < MOOD_HOLD.other && MOOD_HOLD.other < MOOD_HOLD.fromWar);
    });

    test('Audio planStep: 32-step loop of 4 chords, bass/chord on bars, melody stays on the scale', () => {
        for (const mood of Object.keys(MOODS)) {
            const m = MOODS[mood];
            const rnd = lcg(3);
            const mel = { idx: 2, hold: 0 };
            let chords = 0;
            let leads = 0;
            for (let step = 0; step < 64; step++) {
                const out = planStep(mood, step, rnd, mel);
                for (const v of out) {
                    if (v.kind === 'chord') {
                        chords++;
                        assert.equal(step % 8, 0, `${mood}: chords on bar lines`);
                        assert.deepEqual(v.notes, m.chords[(step % 32) / 8].notes);
                    }
                    if (v.kind === 'lead') {
                        leads++;
                        assert.ok(m.scale.includes(v.f), `${mood}: lead on the scale`);
                        assert.ok((step % 32) < 30, `${mood}: phrase end rests`);
                    }
                    if (v.kind === 'bass' || v.kind === 'tom') assert.ok(v.f > 20 && v.f < 400, `${mood} low voice ${v.f}`);
                }
                assert.ok(mel.idx >= 0 && mel.idx < m.scale.length);
            }
            assert.equal(chords, 8, `${mood}: one chord per bar over 8 bars`);
            assert.ok(leads > 0, `${mood}: the melody plays`);
            assert.ok(planStep(mood, 0, lcg(1)).some((v) => v.kind === 'kick'), `${mood}: downbeat kick`);
        }
        // war adds brass on the bar and a tom fill at the end of the loop
        assert.ok(planStep('war', 0, lcg(1)).some((v) => v.kind === 'brass'));
        assert.ok(planStep('war', 29, lcg(1)).some((v) => v.kind === 'tom'));
        assert.ok(!planStep('calm', 29, lcg(1)).some((v) => v.kind === 'tom'));
    });

    test('Audio stepDuration: swing lengthens even eighths, a pair is two straight eighths', () => {
        for (const mood of Object.keys(MOODS)) {
            const eighth = 30 / MOODS[mood].bpm;
            const pair = stepDuration(mood, 0) + stepDuration(mood, 1);
            assert.ok(Math.abs(pair - 2 * eighth) < 1e-9, `${mood} pair`);
            if (MOODS[mood].swing > 0) assert.ok(stepDuration(mood, 0) > stepDuration(mood, 1), `${mood} swings`);
            else assert.equal(stepDuration(mood, 0), stepDuration(mood, 1));
        }
        assert.ok(stepDuration('war', 0) < stepDuration('night', 0), 'war is faster than night');
    });

    test('Audio ambience: view sample and bed levels follow terrain, night and zoom', () => {
        const w = new World(20, 20, 16);
        for (let y = 0; y < 20; y++) {
            for (let x = 0; x < 20; x++) {
                const t = w.getTile(x, y);
                t.type = x < 10 ? TileType.DEEP_WATER : TileType.FOREST;
            }
        }
        const all = sampleView(w, { left: 0, top: 0, right: 320, bottom: 320 });
        assert.ok(Math.abs(all.water - 0.5) < 0.11 && Math.abs(all.forest - 0.5) < 0.11, JSON.stringify(all));
        const sea = sampleView(w, { left: 0, top: 0, right: 150, bottom: 320 });
        assert.equal(sea.water, 1);
        const off = sampleView(w, { left: -2000, top: -2000, right: -1000, bottom: -1000 });
        assert.equal(off.water, 1, 'off the map is open sea');

        const day = bedTargets(all, { night: 0, zoom: 1 });
        const night = bedTargets(all, { night: 1, zoom: 1 });
        assert.ok(day.birds > 0.3 && night.birds === 0, 'birds by day only');
        assert.ok(night.crickets > 0.3 && day.crickets === 0, 'crickets at night only');
        assert.ok(day.ocean > 0.5, 'half the view is sea');
        assert.equal(bedTargets(sea, {}).birds, 0, 'no birds over open sea');
        const far = bedTargets(all, { night: 0, zoom: 0.3 });
        assert.ok(far.wind > day.wind && far.ocean < day.ocean, 'zoomed out: wind up, beds thin');
        for (const v of Object.values(night)) assert.ok(v >= 0 && v <= 1);
        // fires in view raise the fire bed
        w.burningTiles.add(w.getTile(12, 5));
        const lit = sampleView(w, { left: 0, top: 0, right: 320, bottom: 320 });
        assert.equal(lit.fires, 1);
        assert.ok(bedTargets(lit, {}).fire > 0);
    });

    test('Audio levels: busGains follow volumes and mutes, setVolume clamps and ignores unknown channels', () => {
        const a = new AudioEngine();
        a.volumes = { ...DEFAULT_VOLUMES };
        a.muted = false;
        a.bgmMuted = false;
        const g0 = a.busGains();
        assert.equal(g0.master, DEFAULT_VOLUMES.master);
        assert.ok(g0.sfx > 0 && g0.music > 0 && g0.ambience > 0);
        a.setVolume('music', 2);
        assert.equal(a.getVolume('music'), 1);
        a.setVolume('sfx', -1);
        assert.equal(a.getVolume('sfx'), 0);
        assert.equal(a.busGains().sfx, 0);
        a.setVolume('bogus', 0.5);
        assert.equal(a.getVolume('bogus'), 0);
        a.setVolume('sfx', 0.5);
        a.muted = true;
        const g1 = a.busGains();
        assert.equal(g1.sfx, 0, 'SFX mute silences effects');
        assert.equal(g1.ambience, 0, 'SFX mute silences ambience');
        assert.ok(g1.music > 0, 'SFX mute keeps music');
        a.bgmMuted = true;
        assert.equal(a.busGains().music, 0);
    });

    test('Audio headless: every play*, positional and per-frame call is a silent no-op', () => {
        const a = new AudioEngine();
        a.setListener(VIEW);
        const names = Object.getOwnPropertyNames(AudioEngine.prototype).filter((n) => /^play[A-Z]/.test(n));
        assert.ok(names.length >= 70, `play methods: ${names.length}`);
        for (const n of names) {
            assert.doesNotThrow(() => a.at(100, 100)[n](), n);
            assert.doesNotThrow(() => a[n](), n);
        }
        assert.equal(a.atTile(2, 3), a, 'at/atTile chain');
        assert.equal(a.at(NaN, 1)._pos, a._pos, 'non-finite positions are ignored');
        const w = new World(16, 16, 16);
        assert.doesNotThrow(() => {
            a.updateAmbience(0.016, w, { entities: [] }, { night: 0.5, paused: false });
            a.updateMusic(0.016, { war: true, night: false });
            a.startBgm();
            a.stopBgm();
        });
        assert.equal(a.ctx, null, 'no AudioContext is created without a window');
    });
}
