// Audio upgrade (js/audio.js, js/audioMusic.js, js/audioAmbience.js): positional mix, voice budget,
// world-event cues, ambience beds, bus levels and the headless no-op contract (the score has its own
// suite: musicComposer.mjs). Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
    AudioEngine, spatialMix, VoiceBudget, PRIORITY, EVENT_CUES, DEFAULT_VOLUMES, SFX_ROUTE, FANFARE_SFX, TUNE_WINDOW_MS, TUNE_TAKEOVER_MS,
} from '../js/audio.js';
import { sampleView, bedTargets } from '../js/audioAmbience.js';
import { World } from '../js/world.js';
import { TileType } from '../js/config.js';

const VIEW = { x: 500, y: 300, halfW: 400, halfH: 225, zoom: 1.1, tileSize: 16 };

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

    test('Audio tune arbiter: a fixed-key fanfare SFX and a music stinger never share a moment', () => {
        // minimal Web Audio stand-in for _sfx (the SFX bank is stubbed)
        const sources = [];
        const param = (v) => ({ value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {} });
        const node = (x = {}) => ({ connect: (n) => n, disconnect() {}, ...x });
        const ctx = {
            state: 'running', currentTime: 0, sampleRate: 48000,
            createGain: () => node({ gain: param(1) }),
            createStereoPanner: () => node({ pan: param(0) }),
            createBuffer: (ch, length, sr) => ({ length, sampleRate: sr, duration: length / sr }),
            createBufferSource: () => {
                const s = node({ playbackRate: param(1), stopped: false, start() {}, stop() { this.stopped = true; } });
                sources.push(s);
                return s;
            },
        };
        const a = new AudioEngine();
        Object.assign(a, { ctx, muted: false });
        for (const k of ['masterGain', 'sfxBus', 'ambBus', 'musicBus', 'reverbSend']) a[k] = ctx.createGain();
        a.sfx.ready = () => true;
        a.sfx.pick = () => ctx.createBuffer(1, 32, 32000);
        const reset = () => {
            a._tune = { at: -Infinity, by: null, src: null, voice: null };
            a._lastPlay.clear();
        };
        for (const id of FANFARE_SFX) assert.ok(SFX_ROUTE[id], `${id} is an SFX route`);
        assert.ok(TUNE_TAKEOVER_MS < TUNE_WINDOW_MS && TUNE_WINDOW_MS <= 300);

        // stinger first: a fanfare in the window is dropped, plain SFX are not
        reset();
        assert.equal(a.claimTuneForStinger(), true);
        assert.equal(a._sfx('peace'), false);
        assert.equal(a._sfx('coins'), true);
        // the same through onWorldEvent: the score's stinger for a new tech tier, then the tech fanfare cue
        reset();
        a.setListener(VIEW);
        a.music.onWorldEvent = () => a.claimTuneForStinger();
        const n = sources.length;
        assert.equal(a.onWorldEvent({ textKey: 'event.tech', x: 30, y: 18 }), true, 'the cue is attempted');
        assert.equal(sources.length, n, 'and yields to the stinger');
        a.music.onWorldEvent = () => false; // no stinger (far away, rate-limited): the fanfare plays
        reset();
        a.onWorldEvent({ textKey: 'event.tech', x: 30, y: 18 });
        assert.equal(sources.length, n + 1);

        // fanfare first in the same breath (sim: play, then log): the stinger takes over, the fanfare stops
        reset();
        assert.equal(a._sfx('village'), true);
        const fan = sources[sources.length - 1];
        assert.equal(a.claimTuneForStinger(), true);
        assert.ok(fan.stopped);
        // fanfare already heard: the stinger is refused, the fanfare plays on
        reset();
        a._sfx('funeral');
        const heard = sources[sources.length - 1];
        a._tune.at -= TUNE_TAKEOVER_MS + 50;
        assert.equal(a.claimTuneForStinger(), false);
        assert.ok(!heard.stopped);
        // after the window, either may play again
        a._tune.at -= TUNE_WINDOW_MS;
        assert.equal(a.claimTuneForStinger(), true);
        // a fanfare nobody hears (SFX slider at zero) does not take the moment
        reset();
        a.setVolume('sfx', 0);
        a._sfx('peace');
        assert.equal(a._tune.by, null);
        a.setVolume('sfx', DEFAULT_VOLUMES.sfx);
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
