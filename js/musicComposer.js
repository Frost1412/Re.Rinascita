/**
 * Adaptive score planner for RE.Rinascita (pure, deterministic with an injected rng, Node-testable).
 *
 * The Composer writes music one bar at a time as note events; a player (audioMusic.js in the browser,
 * tools/renderMusic.mjs offline) turns them into sound with the sampled instruments of musicSynth.js.
 *
 *   scene      what the game shows: title, dawn, day, night, winter, sea, festival, tension, battle,
 *              mourning, cataclysm (SCENES). SceneSelector picks it from the game state with hysteresis.
 *   era        T1..T6 tech tier of the realms in view: instrument palette (tribal flutes and drums,
 *              medieval lute and tabor, renaissance consort, orchestra and e-piano, synths).
 *   race       dominant civilised race in view: mode, tempo, lead colour, percussion (RACE_FLAVORS).
 *
 * A song is a list of sections (intro, A, A2, B, B2, bridge, breakdown, outro, breath). Each section
 * has its own progression (from a per-mode bank), intensity (0..3: which layers play) and phrases of
 * 8 bars built from two-bar motifs in a phrase form (AABA, ABAC...) with variation and a cadence.
 * Layers: pad (voice-led chords), pad2 (choir doubling), drone, bass line, arpeggio, lead melody,
 * countermelody, drum groove + fills, timpani. Songs end with a short near-silence "breath"; the next
 * song gets new motifs, progressions, tempo and sometimes a new key.
 *
 * Event: { t: beat in bar (swing applied), d: beats, inst, midi, vel 0..1, layer, pan?, chroma? }.
 * chroma marks an intended note outside the key (stingers only).
 */

import { INSTRUMENTS } from './musicSynth.js';

// =============================================================================================
// Theory
// =============================================================================================

export const MODES = Object.freeze({
    ionian: Object.freeze([0, 2, 4, 5, 7, 9, 11]),
    dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10]),
    phrygian: Object.freeze([0, 1, 3, 5, 7, 8, 10]),
    lydian: Object.freeze([0, 2, 4, 6, 7, 9, 11]),
    mixolydian: Object.freeze([0, 2, 4, 5, 7, 9, 10]),
    aeolian: Object.freeze([0, 2, 3, 5, 7, 8, 10]),
    harmonicMinor: Object.freeze([0, 2, 3, 5, 7, 8, 11]),
});

const mod = (a, n) => ((a % n) + n) % n;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** MIDI note of scale degree `deg` (0 = the tonic between C4 and B4) in key { tonic 0..11, mode }. */
export function degToMidi(key, deg) {
    const m = MODES[key.mode];
    return 60 + key.tonic + 12 * Math.floor(deg / 7) + m[mod(deg, 7)];
}

/** Scale degree nearest to a MIDI note (ties go down). */
export function midiToDeg(key, midi) {
    const oct = Math.floor((midi - 60 - key.tonic) / 12);
    let best = oct * 7;
    let bestD = Infinity;
    for (let d = oct * 7 - 7; d <= oct * 7 + 14; d++) {
        const dist = Math.abs(degToMidi(key, d) - midi);
        if (dist < bestD) {
            bestD = dist;
            best = d;
        }
    }
    return best;
}

/** True when the pitch class of `midi` belongs to the key. */
export function inKey(key, midi) {
    return MODES[key.mode].includes(mod(midi - key.tonic, 12));
}

/** Quality of the diatonic triad on `deg`: 'maj' | 'min' | 'dim' | 'aug'. */
export function triadQuality(mode, deg) {
    const k = { tonic: 0, mode };
    const r = degToMidi(k, deg);
    const third = degToMidi(k, deg + 2) - r;
    const fifth = degToMidi(k, deg + 4) - r;
    if (third === 4 && fifth === 7) return 'maj';
    if (third === 3 && fifth === 7) return 'min';
    if (third === 3 && fifth === 6) return 'dim';
    return 'aug';
}

/** Roman numeral of a degree in a mode (for the dev page / logs). */
export function chordName(mode, deg) {
    const q = triadQuality(mode, deg);
    const n = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'][mod(deg, 7)];
    return q === 'maj' || q === 'aug' ? n.toUpperCase() : q === 'dim' ? `${n}°` : n;
}

/**
 * Chord progressions per mode, as scale degrees. Every chord is a major or minor diatonic triad of
 * its mode (no diminished / augmented roots), so all chord tones stay in key.
 */
export const PROGRESSIONS = Object.freeze({
    ionian: [[0, 4, 5, 3], [0, 3, 0, 4], [0, 5, 3, 4], [3, 0, 4, 5], [0, 2, 3, 4], [5, 3, 0, 4], [0, 3, 1, 4], [0, 5, 1, 4], [0, 0, 3, 3], [3, 4, 5, 0]],
    dorian: [[0, 3, 0, 3], [0, 6, 3, 0], [0, 2, 6, 0], [0, 1, 2, 3], [0, 6, 0, 4], [0, 3, 6, 4], [2, 6, 0, 0]],
    phrygian: [[0, 1, 0, 1], [0, 1, 2, 1], [0, 6, 5, 1], [0, 3, 1, 0], [0, 5, 6, 0], [0, 2, 1, 0]],
    lydian: [[0, 1, 0, 1], [0, 1, 6, 0], [0, 4, 1, 0], [5, 1, 0, 0], [0, 2, 1, 4], [0, 6, 5, 1]],
    mixolydian: [[0, 6, 3, 0], [0, 3, 6, 3], [0, 4, 6, 0], [0, 6, 0, 3], [0, 5, 6, 0], [3, 6, 0, 0]],
    aeolian: [[0, 5, 6, 0], [0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [0, 3, 0, 4], [5, 6, 0, 0], [0, 2, 3, 5], [0, 5, 3, 4]],
    harmonicMinor: [[0, 3, 4, 0], [0, 5, 3, 4], [0, 5, 4, 0], [0, 3, 5, 4], [0, 4, 0, 5]],
});

/** Degree of the dominant-function chord for a half cadence in each mode (a major/minor triad). */
const HALF_CADENCE = Object.freeze({ ionian: 4, dorian: 4, phrygian: 6, lydian: 4, mixolydian: 4, aeolian: 4, harmonicMinor: 4 });

// =============================================================================================
// Scenes, eras, races
// =============================================================================================

/**
 * mood -> modes (by race); bpm range; meters (beats per bar, weighted by repeats); hr: bars per chord;
 * intensity [lo, hi]; density of the melody; swing (fraction of an eighth); drums: groove family;
 * bass / arp styles; form: song template family; color: preferred instruments per role; boldLead: the
 * tune is played by one of the scene's own instruments only (a lute cannot carry over war drums).
 */
export const SCENES = Object.freeze({
    title: {
        mood: 'heroic', bpm: [74, 84], meters: [4, 4, 3], hr: [2], intensity: [1, 3], density: 'medium', swing: 0,
        drums: 'march', bass: ['root2', 'rootFifth'], arp: ['harp16', 'up8', 'rolling'], form: 'epic', family: 'bright',
        timp: true, sevenths: 0.15, color: { lead: ['strings', 'flute', 'brass'], counter: ['brass', 'flute'], arp: ['harp'], pad: ['strings'], pad2: ['choir'] },
    },
    dawn: {
        mood: 'bright', bpm: [64, 72], meters: [4, 3], hr: [2], intensity: [0, 2], density: 'sparse', swing: 0,
        drums: 'none', bass: ['root', 'rootFifth'], arp: ['up8', 'updown8', 'rolling'], form: 'calm', family: 'calm',
        sevenths: 0.45, color: { lead: ['flute', 'ocarina', 'harp'], arp: ['harp', 'celesta', 'kalimba'], pad: ['strings', 'choirOo', 'synthPad'] },
    },
    day: {
        mood: 'bright', bpm: [80, 96], meters: [4, 4, 3], hr: [1, 2, 2], intensity: [1, 3], density: 'medium', swing: 0.12,
        drums: 'folk', bass: ['rootFifth', 'walk', 'root2'], arp: ['up8', 'alberti16', 'updown8'], form: 'calm', family: 'calm',
        sevenths: 0.25, color: {},
    },
    night: {
        mood: 'soft', bpm: [58, 68], meters: [4, 3], hr: [2], intensity: [0, 2], density: 'sparse', swing: 0.08,
        drums: 'hush', bass: ['root', 'pedal'], arp: ['sparse', 'up8'], form: 'calm', family: 'calm',
        sevenths: 0.55, color: { lead: ['celesta', 'flute', 'ocarina', 'epiano'], arp: ['celesta', 'kalimba', 'harp', 'epiano'], pad: ['choirOo', 'strings', 'synthPad'] },
    },
    winter: {
        mood: 'soft', bpm: [56, 66], meters: [4, 3], hr: [2], intensity: [0, 2], density: 'sparse', swing: 0,
        drums: 'none', bass: ['root', 'pedal'], arp: ['sparse', 'updown8'], form: 'calm', family: 'calm',
        sevenths: 0.4, color: { lead: ['flute', 'celesta', 'strings'], arp: ['celesta', 'harp', 'kalimba'], pad: ['strings', 'choirOo', 'synthPad'] },
    },
    sea: {
        mood: 'wide', bpm: [62, 72], meters: [3, 3, 4], hr: [2], intensity: [0, 2], density: 'sparse', swing: 0,
        drums: 'tide', bass: ['root', 'rootFifth'], arp: ['rolling', 'harp16', 'updown8'], form: 'calm', family: 'calm',
        sevenths: 0.35, color: { lead: ['flute', 'ocarina', 'strings'], arp: ['harp', 'dulcimer', 'epiano'], pad: ['choirOo', 'strings', 'synthPad'] },
    },
    festival: {
        mood: 'bright', bpm: [112, 126], meters: [4, 3], hr: [1], intensity: [1, 3], density: 'dense', swing: 0.1,
        drums: 'dance', bass: ['arpBass', 'rootFifth', 'walk'], arp: ['up8', 'alberti16', 'updown8'], form: 'dance', family: 'bright',
        sevenths: 0.1, color: { lead: ['lute', 'dulcimer', 'flute', 'epiano', 'synthLead'], arp: ['dulcimer', 'lute', 'marimba', 'epiano'], counter: ['flute', 'brass', 'harp'] },
    },
    tension: {
        mood: 'dark', bpm: [84, 96], meters: [4], hr: [2], intensity: [1, 2], density: 'sparse', swing: 0,
        drums: 'pulse', bass: ['pedal', 'pulse8'], arp: ['ostinato8', 'pulse8'], form: 'dread', family: 'dark',
        timp: true, drone: true, sevenths: 0, color: { lead: ['brass', 'strings', 'flute', 'synthLead'], arp: ['strings', 'synthBass'], pad: ['strings', 'synthPad'], counter: ['brass', 'strings'] },
    },
    battle: {
        mood: 'dark', bpm: [120, 138], meters: [4], hr: [1], intensity: [1, 3], boldLead: true, density: 'medium', swing: 0,
        drums: 'battle', bass: ['pulse8', 'gallop'], arp: ['ostinato16', 'pulse8'], form: 'drive', family: 'dark',
        timp: true, sevenths: 0, color: { lead: ['brass', 'strings', 'synthLead'], counter: ['brass', 'strings'], arp: ['strings'], pad: ['strings', 'choir'], pad2: ['choir'] },
    },
    mourning: {
        mood: 'sad', bpm: [52, 60], meters: [4, 3], hr: [2], intensity: [0, 2], density: 'sparse', swing: 0,
        drums: 'none', bass: ['root', 'pedal'], arp: ['sparse', 'updown8'], form: 'lament', family: 'dark',
        drone: true, sevenths: 0.2, color: { lead: ['flute', 'strings', 'ocarina', 'epiano'], pad: ['choir', 'strings', 'choirOo'], arp: ['harp', 'celesta'], counter: ['strings', 'flute'] },
    },
    cataclysm: {
        mood: 'dire', bpm: [66, 76], meters: [4], hr: [2], intensity: [2, 3], boldLead: true, density: 'sparse', swing: 0,
        drums: 'doom', bass: ['pedal', 'pulse8'], arp: ['ostinato8', 'sparse'], form: 'dread', family: 'dark',
        timp: true, drone: true, sevenths: 0, color: { lead: ['brass', 'choir', 'strings'], pad: ['choir', 'strings'], counter: ['brass'], arp: ['strings', 'synthBass'], pad2: ['choir'] },
    },
});

export const SCENE_IDS = Object.freeze(Object.keys(SCENES));

/** Instruments a realm of each tech tier may use (cumulative), and its default role candidates. */
const ERA_ALLOWED = [
    null,
    ['ocarina', 'flute', 'kalimba', 'marimba', 'pluckBass', 'choirOo', 'choir', 'taiko', 'frameLow', 'frameSlap', 'shaker', 'lowTom'],
    ['harp', 'bell'],
    ['lute', 'dulcimer', 'strings', 'brass', 'tabor', 'cymbal', 'timpani', 'anvil', 'swell'],
    ['celesta', 'snare'],
    ['epiano', 'kick', 'hat', 'hatOpen'],
    ['synthPad', 'synthLead', 'synthBass'],
];

export function eraAllows(era, inst) {
    for (let e = 1; e <= clamp(era, 1, 6); e++) if (ERA_ALLOWED[e].includes(inst)) return true;
    return false;
}

/** Per-era palette: candidates per role (first = most typical) and the drum kit. */
export const ERA_PALETTES = Object.freeze({
    1: {
        name: 'tribal', lead: ['ocarina', 'flute'], counter: ['kalimba', 'ocarina'], arp: ['kalimba', 'marimba'], bass: ['pluckBass'],
        pad: ['choirOo'], pad2: ['choirOo'], drone: ['choirOo'],
        kit: { low: 'taiko', mid: 'frameSlap', high: 'shaker', perc: 'frameLow', crash: null, timp: 'lowTom' },
    },
    2: {
        name: 'ancient', lead: ['flute', 'ocarina', 'harp'], counter: ['harp', 'flute'], arp: ['harp', 'marimba', 'kalimba'], bass: ['pluckBass'],
        pad: ['choirOo', 'choir'], pad2: ['choir'], drone: ['choirOo'],
        kit: { low: 'frameLow', mid: 'frameSlap', high: 'shaker', perc: 'lowTom', crash: null, timp: 'lowTom' },
    },
    3: {
        name: 'medieval', lead: ['lute', 'flute'], counter: ['flute', 'dulcimer', 'harp'], arp: ['dulcimer', 'harp', 'lute'], bass: ['pluckBass'],
        pad: ['strings', 'choirOo'], pad2: ['choir'], drone: ['strings', 'choirOo'],
        kit: { low: 'frameLow', mid: 'tabor', high: 'shaker', perc: 'lowTom', crash: 'cymbal', timp: 'timpani' },
    },
    4: {
        name: 'renaissance', lead: ['flute', 'lute', 'strings'], counter: ['brass', 'harp', 'strings'], arp: ['harp', 'dulcimer', 'celesta'], bass: ['pluckBass'],
        pad: ['strings', 'choirOo'], pad2: ['choir'], drone: ['strings'],
        kit: { low: 'frameLow', mid: 'tabor', high: 'shaker', perc: 'lowTom', crash: 'cymbal', timp: 'timpani' },
    },
    5: {
        name: 'orchestral', lead: ['strings', 'flute', 'epiano', 'brass'], counter: ['brass', 'strings', 'flute'], arp: ['epiano', 'harp', 'celesta'], bass: ['pluckBass'],
        pad: ['strings', 'choirOo'], pad2: ['choir'], drone: ['strings'],
        kit: { low: 'kick', mid: 'snare', high: 'hat', perc: 'lowTom', crash: 'cymbal', timp: 'timpani' },
    },
    6: {
        name: 'starlight', lead: ['synthLead', 'epiano', 'celesta'], counter: ['celesta', 'synthLead', 'epiano'], arp: ['epiano', 'celesta', 'kalimba'], bass: ['synthBass'],
        pad: ['synthPad', 'choirOo'], pad2: ['choir', 'synthPad'], drone: ['synthPad'],
        kit: { low: 'kick', mid: 'snare', high: 'hat', perc: 'shaker', crash: 'cymbal', timp: 'timpani' },
    },
});

/**
 * Race colour. modes per scene mood; tempo multiplier; preferred instruments per role (used when the
 * era allows them); register shift of the lead in semitones; extra kit pieces.
 */
export const RACE_FLAVORS = Object.freeze({
    human: {
        modes: { heroic: ['ionian', 'mixolydian'], bright: ['ionian', 'mixolydian'], soft: ['dorian', 'aeolian', 'mixolydian'], wide: ['mixolydian', 'ionian', 'dorian'], dark: ['aeolian', 'dorian'], sad: ['aeolian', 'harmonicMinor'], dire: ['phrygian', 'harmonicMinor'] },
        tempo: 1, prefer: { lead: ['lute', 'flute'], arp: ['lute', 'dulcimer'] }, register: 0, kit: {},
    },
    elf: {
        modes: { heroic: ['lydian', 'ionian'], bright: ['lydian', 'ionian'], soft: ['lydian', 'dorian'], wide: ['lydian', 'dorian'], dark: ['dorian', 'aeolian'], sad: ['dorian', 'aeolian'], dire: ['aeolian', 'phrygian'] },
        tempo: 0.94, prefer: { lead: ['harp', 'flute', 'celesta'], arp: ['harp', 'celesta'], pad: ['choirOo', 'strings'] }, register: 3, kit: { low: 'frameLow' },
    },
    dwarf: {
        modes: { heroic: ['mixolydian', 'dorian'], bright: ['mixolydian', 'dorian'], soft: ['dorian'], wide: ['dorian', 'mixolydian'], dark: ['dorian', 'aeolian'], sad: ['aeolian', 'dorian'], dire: ['phrygian', 'aeolian'] },
        tempo: 0.96, prefer: { lead: ['brass', 'flute'], counter: ['brass'], pad: ['strings', 'choir'] }, register: -7, kit: { perc: 'anvil' },
    },
    orc: {
        modes: { heroic: ['mixolydian', 'dorian'], bright: ['mixolydian', 'dorian'], soft: ['dorian', 'aeolian'], wide: ['dorian', 'phrygian'], dark: ['phrygian', 'harmonicMinor'], sad: ['phrygian', 'aeolian'], dire: ['phrygian', 'harmonicMinor'] },
        tempo: 1.06, prefer: { lead: ['brass', 'ocarina'], counter: ['brass'] }, register: -4, kit: { low: 'taiko', perc: 'taiko' },
    },
    wild: {
        modes: { heroic: ['ionian', 'lydian'], bright: ['ionian', 'lydian'], soft: ['dorian', 'aeolian'], wide: ['lydian', 'dorian', 'mixolydian'], dark: ['aeolian', 'dorian'], sad: ['aeolian'], dire: ['phrygian', 'harmonicMinor'] },
        tempo: 1, prefer: {}, register: 0, kit: {},
    },
});

export const RACE_IDS = Object.freeze(['human', 'elf', 'dwarf', 'orc', 'wild']);

/** Mixer settings per layer (shared by the browser player and the offline renderer). */
export const LAYER_MIX = Object.freeze({
    pad: { gain: 0.21, pan: 0, reverb: 0.55, wide: true },
    pad2: { gain: 0.19, pan: 0, reverb: 0.65, wide: true },
    drone: { gain: 0.19, pan: 0, reverb: 0.45, wide: true },
    bass: { gain: 0.72, pan: 0, reverb: 0.08 },
    arp: { gain: 0.3, pan: -0.28, reverb: 0.4 },
    lead: { gain: 0.8, pan: 0.12, reverb: 0.32 },
    counter: { gain: 0.46, pan: -0.22, reverb: 0.38 },
    drums: { gain: 0.4, pan: 0, reverb: 0.14 },
    timp: { gain: 0.6, pan: 0.05, reverb: 0.3 },
    fx: { gain: 0.32, pan: 0, reverb: 0.5 },
    stinger: { gain: 0.5, pan: 0, reverb: 0.42 },
});

/** Most note-ons one sixteenth may hold (the planner drops the least important layers past it). */
export const MAX_ONSETS_PER_STEP = 14;

// =============================================================================================
// Rhythm material
// =============================================================================================

/** Melody rhythm cells per meter and density (beats; negative = rest). Each sums to one bar. */
const RHYTHM_CELLS = Object.freeze({
    4: {
        sparse: [[4], [3, 1], [2, 2], [-1, 3], [2, -1, 1], [1.5, 0.5, 2], [-2, 2], [2, 1, 1]],
        medium: [[1, 1, 2], [2, 1, 1], [1.5, 0.5, 1, 1], [1, 0.5, 0.5, 2], [-1, 1, 1, 1], [0.5, 0.5, 1, 2], [1, 1, 1, 1], [3, 1], [1.5, 0.5, 2]],
        dense: [[0.5, 0.5, 0.5, 0.5, 1, 1], [1, 0.5, 0.5, 1, 1], [0.75, 0.25, 0.5, 0.5, 2], [0.5, 0.5, 1, 0.5, 0.5, 1], [-0.5, 0.5, 0.5, 0.5, 1, 1], [1, 1, 0.5, 0.5, 1], [1.5, 0.5, 1, 1]],
    },
    3: {
        sparse: [[3], [2, 1], [-1, 2], [1.5, 0.5, 1], [2, 1]],
        medium: [[1, 1, 1], [2, 1], [1.5, 0.5, 1], [1, 2], [-1, 1, 1], [0.5, 0.5, 2]],
        dense: [[0.5, 0.5, 0.5, 0.5, 1], [1, 0.5, 0.5, 1], [0.5, 0.5, 1, 1], [0.75, 0.25, 1, 1], [1, 1, 0.5, 0.5]],
    },
});

/** Arpeggio patterns: rate (beats per note) and chord-tone indices (-1 = rest). */
const ARPS = Object.freeze({
    up8: { rate: 0.5, seq: [0, 1, 2, 3, 0, 1, 2, 3] },
    updown8: { rate: 0.5, seq: [0, 1, 2, 3, 4, 3, 2, 1] },
    alberti16: { rate: 0.25, seq: [0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2] },
    harp16: { rate: 0.25, seq: [0, 1, 2, 3, 4, 5, 4, 3, 2, 3, 4, 5, 6, 5, 4, 3] },
    rolling: { rate: 0.5, seq: [0, 2, 3, 4, 3, 2] },
    sparse: { rate: 1, seq: [0, -1, 2, 3, -1, 1, -1, 4] },
    pulse8: { rate: 0.5, seq: [0, 0, 2, 0, 0, 2, 0, 3] },
    ostinato8: { rate: 0.5, seq: [0, 1, 0, 2, 0, 1, 0, 3] },
    ostinato16: { rate: 0.25, seq: [0, 0, 0, 0, 2, 2, 0, 0, 1, 1, 0, 0, 2, 2, 3, 3] },
});

/** Bass patterns per meter: [beat, beats, tone] tone: R root, 5 fifth, O octave, S step up, A approach, T tonic pedal. */
const BASS = Object.freeze({
    root: { 4: [[0, 4, 'R']], 3: [[0, 3, 'R']] },
    root2: { 4: [[0, 2, 'R'], [2, 2, 'R']], 3: [[0, 2, 'R'], [2, 1, '5']] },
    rootFifth: { 4: [[0, 2, 'R'], [2, 2, '5']], 3: [[0, 1.5, 'R'], [2, 1, '5']] },
    walk: { 4: [[0, 1, 'R'], [1, 1, 'S'], [2, 1, '5'], [3, 1, 'A']], 3: [[0, 1, 'R'], [1, 1, '5'], [2, 1, 'A']] },
    pulse8: { 4: [[0, 0.5, 'R'], [0.5, 0.5, 'R'], [1, 0.5, 'R'], [1.5, 0.5, 'O'], [2, 0.5, 'R'], [2.5, 0.5, 'R'], [3, 0.5, '5'], [3.5, 0.5, 'O']], 3: [[0, 0.5, 'R'], [0.5, 0.5, 'R'], [1, 0.5, 'R'], [1.5, 0.5, 'O'], [2, 0.5, 'R'], [2.5, 0.5, '5']] },
    gallop: { 4: [[0, 0.5, 'R'], [0.75, 0.25, 'R'], [1, 0.5, 'R'], [1.75, 0.25, 'R'], [2, 0.5, 'R'], [2.75, 0.25, 'R'], [3, 0.5, '5'], [3.75, 0.25, 'R']], 3: [[0, 0.5, 'R'], [0.75, 0.25, 'R'], [1, 0.5, 'R'], [1.75, 0.25, 'R'], [2, 1, '5']] },
    pedal: { 4: [[0, 4, 'T']], 3: [[0, 3, 'T']] },
    arpBass: { 4: [[0, 0.5, 'R'], [0.5, 0.5, '5'], [1, 0.5, 'O'], [1.5, 0.5, '5'], [2, 0.5, 'R'], [2.5, 0.5, '5'], [3, 0.5, 'O'], [3.5, 0.5, 'A']], 3: [[0, 0.5, 'R'], [0.5, 0.5, '5'], [1, 0.5, 'O'], [1.5, 0.5, '5'], [2, 0.5, 'R'], [2.5, 0.5, 'A']] },
});

/**
 * Drum grooves per family and meter: role -> 16th-step string ('X' accent, 'x' normal, 'o' ghost).
 * Each family has several grooves (A sections take the lighter ones, B the busier) and fills.
 */
const GROOVES = Object.freeze({
    folk: {
        4: [
            { low: 'X.......x.......', mid: '....x.......x...', high: 'x.x.x.x.x.x.x.x.' },
            { low: 'X..x....X.......', mid: '....x.......x..o', high: '..x...x...x...x.' },
            { low: 'X.......X..x....', mid: '....x.o.....x...', high: 'x.xxx.x.x.xxx.x.', perc: '..............x.' },
        ],
        3: [
            { low: 'X...........', mid: '....x...x...', high: 'x.x.x.x.x.x.' },
            { low: 'X.....x.....', mid: '....o...x...', high: '..x...x...x.' },
        ],
        fill: { 4: { low: 'X.......x.......', mid: '....x...x.xxoxxx', perc: '............x.x.' }, 3: { low: 'X...........', mid: '....x...xxxx' } },
    },
    dance: {
        4: [
            { low: 'X...x...X...x...', mid: '....x.......x...', high: 'x.xxx.xxx.xxx.xx' },
            { low: 'X..xx...X..x....', mid: '....x..o....x.o.', high: 'xxx.xxx.xxx.xxx.', perc: '......x.......x.' },
        ],
        3: [
            { low: 'X.....x.....', mid: '....x.....x.', high: 'x.xxx.xxx.xx' },
            { low: 'X..x..X.....', mid: '....x...x.x.', high: 'xxx.xxx.xxx.' },
        ],
        fill: { 4: { low: 'X...x...X...x...', mid: '........xoxoxxxX', perc: '....x...x...x...' }, 3: { low: 'X.....x.....', mid: '......xoxoxX' } },
    },
    march: {
        4: [
            { low: 'X.......X.......', mid: '....x.......x.o.', high: 'x...x...x...x...' },
            { low: 'X.......X..x....', mid: '..o.x.o...o.x.oo', high: 'x.x.x.x.x.x.x.x.' },
        ],
        3: [
            { low: 'X...........', mid: '....x...x.o.', high: 'x...x...x...' },
            { low: 'X.....x.....', mid: '..o.x.o.x.oo', high: 'x.x.x.x.x.x.' },
        ],
        fill: { 4: { low: 'X.......X.......', mid: '....x...xoxoxxxx' }, 3: { low: 'X...........', mid: '....xoxoxxxx' } },
    },
    hush: {
        4: [{ high: '..o...o...o...o.', perc: 'x...............' }, { high: '....o.......o...', low: 'o.......o.......' }],
        3: [{ high: '..o...o...o.', perc: 'x...........' }, { high: '....o...o...', low: 'o...........' }],
        fill: { 4: { high: '..o...o...o.oooo' }, 3: { high: '....o...oooo' } },
    },
    tide: {
        4: [{ low: 'x.......o.......', high: '......o.......o.' }, { low: 'x...........o...', high: '..o...o...o...o.' }],
        3: [{ low: 'x...........', high: '....o.....o.' }, { low: 'x.....o.....', high: '..o...o...o.' }],
        fill: { 4: { low: 'x.......o...o.o.', high: '......o...oooooo' }, 3: { low: 'x.....o...o.', high: '....o..ooooo' } },
    },
    pulse: {
        4: [
            { low: 'X.......x.......', high: 'o.o.o.o.o.o.o.o.' },
            { low: 'X..x....x..x....', mid: '............x...', high: 'o.o.o.o.o.o.o.o.' },
        ],
        3: [{ low: 'X.....x.....', high: 'o.o.o.o.o.o.' }],
        fill: { 4: { low: 'X.......x.......', mid: '........o.o.xxxX', perc: '............x.x.' }, 3: { low: 'X.....x.....', mid: '......o.oxxX' } },
    },
    battle: {
        4: [
            { low: 'X..x..x.X..x..x.', mid: '....X.......X...', high: 'x.x.x.x.x.x.x.x.', perc: '..............x.' },
            { low: 'X.xx..x.X.xx..x.', mid: '....X..o....X.oo', high: 'xxxxxxxxxxxxxxxx', perc: 'x.......x.......' },
            { low: 'X...X...X...X...', mid: '..o.X.o...o.X.o.', high: 'x.x.x.x.x.x.x.x.', perc: '......x.......x.' },
        ],
        3: [{ low: 'X..x..X..x..', mid: '....X.....X.', high: 'x.x.x.x.x.x.' }],
        fill: { 4: { low: 'X..x..x.X.xxxxxx', mid: '....X...xoxoXXXX', perc: '........x.x.x.xX' }, 3: { low: 'X..x..X.xxxx', mid: '....X...xXXX' } },
    },
    doom: {
        4: [
            { low: 'X...............', perc: '........x.......' },
            { low: 'X.......X.......', perc: '............x...', high: '..o...o...o...o.' },
        ],
        3: [{ low: 'X...........', perc: '......x.....' }],
        fill: { 4: { low: 'X.......X.x.xxXX', perc: '........x.x.x.x.' }, 3: { low: 'X.....x.xxXX' } },
    },
    none: { 4: [{}], 3: [{}], fill: { 4: {}, 3: {} } },
});

/** Song templates per form family. */
const SONG_FORMS = Object.freeze({
    calm: [
        ['intro', 'A', 'A2', 'B', 'A', 'outro', 'breath'],
        ['intro', 'A', 'B', 'breakdown', 'A2', 'outro', 'breath'],
        ['intro', 'A', 'A2', 'bridge', 'A', 'outro', 'breath'],
        ['intro', 'A', 'B', 'A2', 'outro', 'breath'],
    ],
    epic: [
        ['intro', 'A', 'B', 'A2', 'bridge', 'B2', 'outro', 'breath'],
        ['intro', 'A', 'A2', 'B', 'breakdown', 'B2', 'outro', 'breath'],
    ],
    drive: [
        ['intro', 'A', 'B', 'A2', 'breakdown', 'B2'],
        ['intro', 'A', 'A2', 'B', 'bridge', 'B2'],
    ],
    dance: [
        ['intro', 'A', 'A2', 'B', 'A', 'B2', 'outro'],
        ['intro', 'A', 'B', 'A2', 'bridge', 'B2', 'outro'],
    ],
    lament: [
        ['intro', 'A', 'breakdown', 'A2', 'outro', 'breath'],
        ['intro', 'A', 'B', 'outro', 'breath'],
    ],
    dread: [
        ['intro', 'A', 'B', 'breakdown', 'A2', 'B2'],
        ['intro', 'A', 'A2', 'bridge', 'B'],
    ],
});

const PHRASE_FORMS = Object.freeze(['AABA', 'ABAC', 'AABC', 'ABAB', 'ABAC']);

// =============================================================================================
// Helpers
// =============================================================================================

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];

function pickNot(rng, arr, avoid) {
    if (arr.length < 2) return arr[0];
    for (let i = 0; i < 6; i++) {
        const v = pick(rng, arr);
        if (v !== avoid) return v;
    }
    return arr.find((v) => v !== avoid) ?? arr[0];
}

/** Chord-tone check in degree space: deg belongs to the chord on `root` (triad, +7th when `seventh`). */
function isChordTone(deg, chord) {
    const r = mod(deg - chord.deg, 7);
    return r === 0 || r === 2 || r === 4 || (chord.seventh && r === 6);
}

/** Chord tone of `chord` nearest to degree `deg` (dir: preferred direction on ties). */
function nearestChordTone(deg, chord, dir = 1) {
    if (isChordTone(deg, chord)) return deg;
    for (let k = 1; k < 4; k++) {
        const a = deg + k * dir;
        const b = deg - k * dir;
        if (isChordTone(a, chord)) return a;
        if (isChordTone(b, chord)) return b;
    }
    return deg;
}

/** Centre MIDI note of a role for an instrument (preferred centre clamped inside its range). */
function roleCenter(inst, pref) {
    const r = INSTRUMENTS[inst]?.range ?? [36, 96];
    return clamp(pref, r[0] + 6, r[1] - 6);
}

function fitRange(inst, midi) {
    const def = INSTRUMENTS[inst];
    // percussion is only retuned a little around its root
    const r = def?.range ?? (def?.kind === 'perc' ? [def.roots[0] - 7, def.roots[0] + 7] : [24, 108]);
    let m = midi;
    while (m < r[0]) m += 12;
    while (m > r[1]) m -= 12;
    return m;
}

/** Applies swing (fraction of an eighth) to a beat position. */
function swingBeat(t, swing) {
    if (!swing) return t;
    const b = Math.floor(t);
    const p = t - b;
    return b + (p < 0.5 ? p * (1 + swing) : 0.5 * (1 + swing) + (p - 0.5) * (1 - swing));
}

const VEL = { X: 1, x: 0.72, o: 0.42 };

/**
 * Chooses instruments for every role. Candidates: race preference ∩ scene colour ∩ era palette, each
 * filtered by what the era allows; the first non-empty list wins and rng picks inside it.
 */
export function arrange(scene, era, race, rng = Math.random, prev = null) {
    const sc = SCENES[scene] ?? SCENES.day;
    const e = clamp(Math.round(era) || 1, 1, 6);
    const pal = ERA_PALETTES[e];
    const fl = RACE_FLAVORS[race] ?? RACE_FLAVORS.wild;
    const ok = (list) => (list ?? []).filter((i) => eraAllows(e, i));
    // weighted pool: the scene's colour, the race's taste and the era's band all vote (earlier entries
    // weigh more), so an instrument they share is likely but never certain; the previous song's pick
    // is damped so consecutive songs change colour
    const choose = (role, fallback) => {
        const w = new Map();
        const vote = (list, base) => ok(list).forEach((i, k) => w.set(i, (w.get(i) ?? 0) + base * Math.max(0.3, 1 - k * 0.15)));
        vote(sc.color?.[role], 3);
        if (!(role === 'lead' && sc.boldLead && w.size)) {
            vote(fl.prefer?.[role], 2.5);
            vote(pal[role], 2.2);
        }
        if (!w.size) return fallback;
        const last = prev?.[role];
        if (last && w.size > 1 && w.has(last)) w.set(last, w.get(last) * 0.3);
        let total = 0;
        for (const v of w.values()) total += v;
        let r = rng() * total;
        for (const [i, v] of w) if ((r -= v) <= 0) return i;
        return w.keys().next().value;
    };
    const out = {
        lead: choose('lead', 'flute'),
        counter: choose('counter', 'flute'),
        arp: choose('arp', 'harp'),
        bass: choose('bass', 'pluckBass'),
        pad: choose('pad', 'choirOo'),
        pad2: choose('pad2', 'choirOo'),
        drone: choose('drone', 'choirOo'),
        kit: { ...pal.kit },
    };
    if (out.counter === out.lead) out.counter = ok(pal.counter).find((i) => i !== out.lead) ?? out.counter;
    for (const [role, inst] of Object.entries(fl.kit ?? {})) if (eraAllows(e, inst)) out.kit[role] = inst;
    if ((scene === 'battle' || scene === 'cataclysm') && e <= 4) out.kit.low = 'taiko';
    if (scene === 'battle' && e >= 5) out.kit.perc = 'taiko';
    if (scene === 'cataclysm' && eraAllows(e, 'timpani')) out.kit.perc = 'timpani';
    out.leadCenter = roleCenter(out.lead, 72 + (fl.register ?? 0));
    out.counterCenter = roleCenter(out.counter, 64 + Math.round((fl.register ?? 0) / 2));
    out.arpCenter = roleCenter(out.arp, scene === 'battle' || scene === 'tension' || scene === 'cataclysm' ? 52 : 67);
    out.padCenter = roleCenter(out.pad, 60);
    out.bassCenter = roleCenter(out.bass, 40);
    return out;
}

/**
 * Every instrument arrange() may pick for an era and race, in any scene: `core` (lead, arp, bass, pad
 * and the main kit) and `extra` (counter, second pad, drone, percussion, crash, timpani). Used to
 * render a palette ahead of time so a new song or scene never opens on missing samples.
 */
export function arrangeCandidates(era, race) {
    const e = clamp(Math.round(era) || 1, 1, 6);
    const pal = ERA_PALETTES[e];
    const fl = RACE_FLAVORS[race] ?? RACE_FLAVORS.wild;
    const core = new Set();
    const extra = new Set();
    const add = (set, list) => {
        for (const i of list ?? []) if (i && INSTRUMENTS[i] && eraAllows(e, i)) set.add(i);
    };
    for (const role of ['lead', 'arp', 'bass', 'pad', 'counter', 'pad2', 'drone']) {
        const set = ['lead', 'arp', 'bass', 'pad'].includes(role) ? core : extra;
        add(set, pal[role]);
        add(set, fl.prefer?.[role]);
        for (const sc of Object.values(SCENES)) add(set, sc.color?.[role]);
    }
    const kit = { ...pal.kit };
    for (const [role, inst] of Object.entries(fl.kit ?? {})) if (eraAllows(e, inst)) kit[role] = inst;
    // battle / cataclysm (urgent, no fill bar to render in) swap the low drum to taiko up to T4
    add(core, [kit.low, kit.mid, kit.high, e <= 4 ? 'taiko' : null]);
    add(extra, [kit.perc, kit.crash, kit.timp, 'swell', 'taiko', eraAllows(e, 'timpani') ? 'timpani' : null]);
    for (const i of core) extra.delete(i);
    return { core: [...core], extra: [...extra] };
}

// =============================================================================================
// Composer
// =============================================================================================

/** Intensity of each section type inside a scene's [lo, hi] range. */
function sectionIntensity(type, lo, hi) {
    const mid = Math.round((lo + hi) / 2);
    switch (type) {
        case 'intro': return lo;
        case 'A': return mid;
        case 'A2': return mid;
        case 'B': case 'B2': return hi;
        case 'bridge': return mid;
        case 'breakdown': return Math.max(0, lo - 1);
        case 'outro': return lo;
        default: return -1; // breath
    }
}

function sectionBars(type, scene) {
    if (type === 'intro') return scene === 'battle' ? 2 : 4;
    if (type === 'breakdown' || type === 'outro') return 4;
    if (type === 'breath') return 2;
    return 8;
}

export class Composer {
    /**
     * @param {object} opts { scene, era 1..6, race, rng () => [0,1), key { tonic, mode } to continue in }
     */
    constructor(opts = {}) {
        this.rng = opts.rng ?? Math.random;
        this.scene = SCENES[opts.scene] ? opts.scene : 'day';
        this.era = clamp(Math.round(opts.era ?? 1), 1, 6);
        this.race = RACE_FLAVORS[opts.race] ? opts.race : 'wild';
        this.prevKey = opts.key ?? null;
        this.intensityBias = 0;
        this.intensityCap = 3;
        this.intensityOverride = null;
        this.barCount = 0;
        this.songCount = 0;
        this.song = null;
        this.section = null;
        this.sectionIdx = 0;
        this.barInSection = 0;
        this.phrase = null;
        this.barInPhrase = 0;
        this.phraseSigs = [];
        this.lastPhraseSig = '';
        this._pendingCtx = null;
        this._pendingScene = null;
        this._prevVoicing = null;
        this._prevProg = null;
        this._newSong();
    }

    /** Era / race of the realms in view; applied at the next song (or section when the era jumps). */
    setContext({ era, race } = {}) {
        const e = clamp(Math.round(era ?? this.era), 1, 6);
        const r = RACE_FLAVORS[race] ? race : 'wild';
        if (e === this.era && r === this.race) {
            this._pendingCtx = null;
            return;
        }
        this._pendingCtx = { era: e, race: r };
    }

    /**
     * Game-driven intensity shift (-2..+2) and cap (0..3) on top of the section plan; `override`
     * (0..3, dev page) replaces the planned intensity outright (breaths still breathe).
     */
    setIntensity(bias = 0, cap = 3, override = null) {
        this.intensityBias = clamp(Math.round(bias), -2, 2);
        this.intensityCap = clamp(Math.round(cap), 0, 3);
        this.intensityOverride = override === null || override === undefined ? null : clamp(Math.round(override), 0, 3);
    }

    /** Same song, another hour of the day: takes effect at the next section line; key, tune and form stay. */
    setScene(scene) {
        if (!SCENES[scene]) return;
        this._pendingScene = scene === this.scene ? null : scene;
    }

    /** Re-orchestrates the rest of the running song for the pending scene. */
    _redress() {
        const rng = this.rng;
        const song = this.song;
        this.scene = this._pendingScene;
        this._pendingScene = null;
        const sc = SCENES[this.scene];
        const [lo, hi] = sc.intensity;
        song.arr = arrange(this.scene, this.era, this.race, rng, song.arr);
        song.bpm = Math.round(((sc.bpm[0] + sc.bpm[1]) / 2) * RACE_FLAVORS[this.race].tempo);
        song.swing = song.meter === 3 ? sc.swing * 0.5 : sc.swing;
        song.homes = {};
        for (const s of song.sections.slice(this.sectionIdx)) {
            s.intensity = sectionIntensity(s.type, lo, hi);
            s.hr = pick(rng, sc.hr) * (s.type === 'breakdown' ? 2 : 1);
            s.bass = pick(rng, sc.bass);
            s.arp = pick(rng, sc.arp);
        }
    }

    get key() {
        return this.song?.key ?? null;
    }

    get bpm() {
        return this.song?.bpm ?? 80;
    }

    /** Seconds per beat right now. */
    get beatSec() {
        return 60 / this.bpm;
    }

    _newSong() {
        const rng = this.rng;
        if (this._pendingScene) {
            this.scene = this._pendingScene;
            this._pendingScene = null;
        }
        if (this._pendingCtx) {
            this.era = this._pendingCtx.era;
            this.race = this._pendingCtx.race;
            this._pendingCtx = null;
        }
        const sc = SCENES[this.scene];
        const fl = RACE_FLAVORS[this.race];
        const modes = fl.modes[sc.mood] ?? fl.modes.bright;
        const prev = this.song?.key ?? this.prevKey;
        let mode = pick(rng, modes);
        let tonic;
        if (!prev) tonic = pick(rng, [0, 2, 4, 5, 7, 9, 10]);
        else if (this.songCount === 0 || rng() < 0.5) tonic = prev.tonic; // continue in the same key
        else tonic = mod(prev.tonic + pick(rng, [5, 7, -2, 2, 3, -3]), 12); // a related key
        if (prev && this.songCount > 0 && mode === prev.mode && tonic === prev.tonic && modes.length > 1) mode = pickNot(rng, modes, prev.mode);
        const meter = pick(rng, sc.meters);
        const bpm = Math.round((sc.bpm[0] + rng() * (sc.bpm[1] - sc.bpm[0])) * fl.tempo);
        const form = pick(rng, SONG_FORMS[sc.form]);
        const arr = arrange(this.scene, this.era, this.race, rng, this.song?.arr ?? null);
        const progs = PROGRESSIONS[mode];
        const pA = pickNot(rng, progs, this._prevProg);
        const pB = pickNot(rng, progs.filter((p) => p !== pA), null) ?? pA;
        const pC = pickNot(rng, progs.filter((p) => p !== pA && p !== pB), null) ?? pB;
        this._prevProg = pA;
        const density = sc.density;
        const motifs = {
            // the calm scenes and the title share one tune, so the game has a theme to remember
            A: sc.family === 'calm' || this.scene === 'title' ? themeMotif(meter) : makeMotif(rng, meter, density),
            B: makeMotif(rng, meter, density),
            C: makeMotif(rng, meter, density === 'sparse' ? 'medium' : density),
            D: makeMotif(rng, meter, density),
            E: makeMotif(rng, meter, density === 'dense' ? 'medium' : 'sparse'),
        };
        const [lo, hi] = sc.intensity;
        const sections = form.map((type) => ({
            type,
            bars: sectionBars(type, this.scene),
            intensity: sectionIntensity(type, lo, hi),
            prog: type === 'B' || type === 'B2' ? pB : type === 'bridge' ? pC : pA,
            hr: pick(rng, sc.hr) * (type === 'breakdown' ? 2 : 1),
            groove: type === 'B' || type === 'B2' ? 1 : 0,
            bass: pick(rng, sc.bass),
            arp: pick(rng, sc.arp),
            // B2 in the grander forms lifts a whole step; a bridge visits the subdominant key
            shift: (type === 'B2' && (sc.form === 'epic' || sc.form === 'dance') && rng() < 0.6) ? 2 : type === 'bridge' && rng() < 0.5 ? 5 : 0,
        }));
        this.song = {
            index: this.songCount++,
            key: { tonic, mode },
            meter,
            bpm,
            swing: meter === 3 ? sc.swing * 0.5 : sc.swing,
            arr,
            sections,
            motifs,
            homes: {},
        };
        this.sectionIdx = 0;
        this.section = sections[0];
        this.barInSection = 0;
        this.phrase = null;
        this.barInPhrase = 0;
    }

    _advanceSection() {
        this.sectionIdx++;
        if (this.sectionIdx >= this.song.sections.length) {
            this._newSong();
            return;
        }
        // a big era jump (stinger) re-dresses the band at the next section instead of the next song
        if (this._pendingCtx && Math.abs(this._pendingCtx.era - this.era) >= 1 && this.section.type !== 'intro') {
            this.era = this._pendingCtx.era;
            this.race = this._pendingCtx.race;
            this._pendingCtx = null;
            this.song.arr = arrange(this.scene, this.era, this.race, this.rng, this.song.arr);
        }
        if (this._pendingScene) this._redress();
        this.section = this.song.sections[this.sectionIdx];
        this.barInSection = 0;
        this.phrase = null;
        this.barInPhrase = 0;
    }

    /** Key of the current section (B2 / bridge may sit in a shifted key). */
    _sectionKey() {
        const k = this.song.key;
        return this.section.shift ? { tonic: mod(k.tonic + this.section.shift, 12), mode: k.mode } : k;
    }

    // ----------------------------------------------------------------------------------------
    // Phrase planning
    // ----------------------------------------------------------------------------------------

    _planPhrase() {
        const rng = this.rng;
        const song = this.song;
        const sec = this.section;
        const meter = song.meter;
        const sc = SCENES[this.scene];
        const key = this._sectionKey();
        const bars = Math.min(sec.type === 'breath' ? sec.bars : 8, sec.bars - this.barInSection);
        const lastOfSection = this.barInSection + bars >= sec.bars;
        const beats = bars * meter;

        // ---- harmony: chord slots of hr bars, the progression cycling
        const chords = [];
        const hr = Math.max(1, Math.min(sec.hr, bars));
        const slots = Math.max(1, Math.floor(bars / hr));
        let prog = sec.prog;
        if (sec.type === 'intro') prog = rng() < 0.5 ? [0, 0, 0, 0] : [0, sec.prog[1], 0, sec.prog[1]];
        if (sec.type === 'breath') prog = [0];
        for (let i = 0; i < slots; i++) {
            let deg = prog[i % prog.length];
            // second pass through a short progression on 1-bar chords: vary the last chord
            if (i === slots - 1 && slots > 4 && !lastOfSection) deg = HALF_CADENCE[key.mode];
            chords.push({ start: i * hr * meter, beats: hr * meter, deg, seventh: rng() < sc.sevenths });
        }
        // a section ends on the tonic: split the last slot so the cadence lands
        if (lastOfSection && sec.type !== 'breath') {
            const last = chords[chords.length - 1];
            if (last.deg !== 0) {
                if (last.beats >= 2 * meter) {
                    last.beats -= meter;
                    chords.push({ start: last.start + last.beats, beats: meter, deg: 0, seventh: false });
                } else if (chords.length > 1) {
                    chords.push({ start: last.start + last.beats / 2, beats: last.beats / 2, deg: 0, seventh: false });
                    last.beats /= 2;
                }
            }
        }
        // voice-led pad voicings
        for (const c of chords) {
            c.voicing = voiceChord(key, c, this._prevVoicing, song.arr.padCenter);
            this._prevVoicing = c.voicing;
            c.name = chordName(key.mode, c.deg);
        }

        // ---- melody
        const hasMelody = ['A', 'A2', 'B', 'B2', 'bridge'].includes(sec.type);
        const melody = [];
        let form = '';
        if (hasMelody) {
            form = pick(rng, PHRASE_FORMS);
            const letters = sec.type === 'B' || sec.type === 'B2' ? { A: 'C', B: 'D', C: 'B' } : sec.type === 'bridge' ? { A: 'E', B: 'E', C: 'D' } : { A: 'A', B: 'B', C: 'C' };
            const segBeats = 2 * meter;
            const nSeg = Math.max(1, Math.floor(beats / segBeats));
            const center = midiToDeg(key, sec.type === 'bridge' ? song.arr.counterCenter : song.arr.leadCenter);
            let prevDeg = center;
            for (let s = 0; s < nSeg; s++) {
                const letter = form[s % form.length];
                const motifId = letters[letter];
                const motif = song.motifs[motifId];
                const first = form.indexOf(letter) === s;
                let variant = first ? 'none' : pick(rng, ['none', 'none', 'seq', 'rhythm', 'tail', 'orn']);
                if (sec.type === 'A2' || sec.type === 'B2') variant = pick(rng, ['seq', 'rhythm', 'tail', 'orn', 'inv']);
                const cadence = s === nSeg - 1 ? (lastOfSection ? 'full' : 'half') : null;
                const homeKey = `${motifId}`;
                const notes = realizeSegment({
                    motif, variant, start: s * segBeats, chords, key, meter, rng, cadence,
                    home: song.homes[homeKey] ?? nearestChordTone(center, chordAtBeat(chords, s * segBeats)),
                    prevDeg, inst: sec.type === 'bridge' ? song.arr.counter : song.arr.lead,
                });
                if (song.homes[homeKey] === undefined && notes.length) song.homes[homeKey] = notes[0].deg;
                for (const n of notes) melody.push(n);
                if (notes.length) prevDeg = notes[notes.length - 1].deg;
            }
        }

        // no two consecutive phrases may be identical
        let sig = phraseSig(chords, melody, sec, this.scene);
        if (sig === this.lastPhraseSig && melody.length) {
            varyMelody(melody, chords, rng, key, sec.type === 'bridge' ? song.arr.counter : song.arr.lead);
            sig = phraseSig(chords, melody, sec, this.scene);
        }
        if (sig === this.lastPhraseSig) sig += '*';
        this.lastPhraseSig = sig;
        this.phraseSigs.push(sig);
        if (this.phraseSigs.length > 16) this.phraseSigs.shift();

        // ---- countermelody (slow line, contrary motion, never doubling the melody)
        const counter = counterLine(chords, melody, key, song.arr.counter, song.arr.counterCenter, meter, beats, rng);

        this.phrase = { bars, beats, chords, melody, counter, form, key, sig, lastOfSection };
        this.barInPhrase = 0;
    }

    // ----------------------------------------------------------------------------------------
    // Bars
    // ----------------------------------------------------------------------------------------

    /**
     * Plans the next bar. opts.fill forces a drum fill / turnaround (transition out of a scene).
     * Returns { beats, bpm, swing, events, info }.
     */
    nextBar(opts = {}) {
        if (this.barInSection >= this.section.bars) this._advanceSection();
        if (!this.phrase || this.barInPhrase >= this.phrase.bars) this._planPhrase();
        const rng = this.rng;
        const song = this.song;
        const sec = this.section;
        const ph = this.phrase;
        const meter = song.meter;
        const sc = SCENES[this.scene];
        const arr = song.arr;
        const key = ph.key;
        const bar0 = this.barInPhrase * meter;
        const bar1 = bar0 + meter;
        const breath = sec.type === 'breath';
        const intensity = breath ? -1 : this.intensityOverride != null ? this.intensityOverride : clamp(sec.intensity + this.intensityBias, 0, this.intensityCap);
        const lastBarOfPhrase = this.barInPhrase === ph.bars - 1;
        const lastBarOfSection = this.barInSection === sec.bars - 1;
        const fill = Boolean(opts.fill) || (lastBarOfPhrase && intensity >= 2 && (lastBarOfSection || rng() < 0.4));
        const ev = [];
        const push = (e) => {
            if (e.vel > 0.01 && e.t >= 0 && e.t < meter + 1e-6) ev.push(e);
        };
        const humanVel = (v) => clamp(v * (0.92 + rng() * 0.16), 0.05, 1);
        const intVel = [0.55, 0.7, 0.86, 1][Math.max(0, intensity)] ?? 0.5;
        // the phrase swells toward its fifth and sixth bars and eases into the cadence
        const swell = 1 + 0.15 * Math.max(0, 1 - Math.abs((this.barInPhrase + 0.5) / ph.bars - 0.65) / 0.65);
        const leadOn = !breath && ph.melody.length && (intensity >= 2 || (intensity === 1 && (sec.type === 'A' || sec.type === 'bridge')));
        const under = leadOn ? 0.8 : 1; // pads and arpeggios make room for the tune

        // ---- pads (chord onsets inside this bar; held for the chord)
        for (const c of ph.chords) {
            if (c.start < bar0 || c.start >= bar1) continue;
            const t = c.start - bar0;
            if (breath) {
                // the breath: one soft low chord, then silence
                if (this.barInSection === 0) for (const m of c.voicing.slice(0, 2)) push({ t, d: meter * 1.5, inst: arr.pad, midi: fitRange(arr.pad, m), vel: 0.28, layer: 'pad' });
                continue;
            }
            const padVel = intensity === 0 ? 0.62 : 0.7;
            for (const m of c.voicing) push({ t, d: c.beats, inst: arr.pad, midi: fitRange(arr.pad, m), vel: humanVel(padVel * intVel * under), layer: 'pad' });
            if (intensity >= 3 && arr.pad2) {
                for (const m of c.voicing.slice(-2)) push({ t, d: c.beats, inst: arr.pad2, midi: fitRange(arr.pad2, m + 12), vel: humanVel(0.55 * under), layer: 'pad2' });
            }
            if (sc.drone && intensity >= 1 && c.start === 0) {
                const root = degToMidi(key, 0) - 24;
                for (const m of [root, root + 7]) push({ t, d: ph.beats, inst: arr.drone, midi: fitRange(arr.drone, m), vel: 0.5, layer: 'drone' });
            }
        }

        // ---- bass
        if (!breath && intensity >= 1 && !(intensity === 1 && sc.density === 'sparse' && sec.bass === 'walk')) {
            const pat = BASS[sec.bass]?.[meter] ?? BASS.root[meter];
            for (const [b, d, tone] of pat) {
                const beat = bar0 + b;
                const c = chordAtBeat(ph.chords, beat);
                const next = chordAtBeat(ph.chords, beat + d);
                const midi = bassNote(key, c, next, tone, arr.bassCenter);
                push({ t: b, d: d * 0.95, inst: arr.bass, midi: fitRange(arr.bass, midi), vel: humanVel((b === 0 ? 0.9 : 0.72) * intVel), layer: 'bass' });
            }
        }

        // ---- arpeggio
        const arpOn = !breath && (intensity >= 1 || (intensity === 0 && (sc.density === 'sparse') && sec.type !== 'breakdown'));
        if (arpOn) {
            const style = intensity === 0 || (intensity === 1 && sc.density === 'sparse') ? 'sparse' : sec.arp;
            const pat = ARPS[style] ?? ARPS.up8;
            const n = Math.round(meter / pat.rate);
            for (let i = 0; i < n; i++) {
                const idx = pat.seq[i % pat.seq.length];
                if (idx < 0) continue;
                const b = i * pat.rate;
                const c = chordAtBeat(ph.chords, bar0 + b);
                const midi = arpNote(key, c, idx, arr.arpCenter);
                const accent = b % 1 === 0 ? 1 : 0.8;
                push({ t: b, d: pat.rate * (style === 'sparse' ? 3 : 1.6), inst: arr.arp, midi: fitRange(arr.arp, midi), vel: humanVel(0.62 * accent * intVel * under), layer: 'arp', pan: i % 2 === 0 ? -0.35 : 0.2 });
            }
        }

        // ---- melody (lead or, in a bridge, the counter instrument)
        if (leadOn) {
            const inst = sec.type === 'bridge' ? arr.counter : arr.lead;
            for (const n of ph.melody) {
                if (n.t < bar0 || n.t >= bar1) continue;
                const strong = (n.t - bar0) % (meter === 4 ? 2 : 3) === 0;
                push({ t: n.t - bar0, d: n.d, inst, midi: fitRange(inst, n.midi), vel: humanVel((strong ? 0.86 : 0.72) * intVel * swell), layer: 'lead' });
            }
        }
        // ---- countermelody
        if (!breath && (intensity >= 3 || (sec.type === 'B2' && intensity >= 2)) && sec.type !== 'bridge') {
            for (const n of ph.counter) {
                if (n.t < bar0 || n.t >= bar1) continue;
                push({ t: n.t - bar0, d: n.d, inst: arr.counter, midi: fitRange(arr.counter, n.midi), vel: humanVel(0.6 * intVel), layer: 'counter' });
            }
        }

        // ---- drums
        const fam = GROOVES[sc.drums] ?? GROOVES.none;
        if (!breath && intensity >= 1 && sc.drums !== 'none') {
            const steps = meter * 4;
            const list = fam[meter] ?? fam[4];
            let g = list[Math.min(list.length - 1, sec.groove + (intensity >= 3 && list.length > 2 ? 1 : 0))];
            if (fill) g = { ...g, ...(fam.fill?.[meter] ?? {}) };
            const roles = intensity === 1 ? ['high', 'perc'] : intensity === 2 ? ['low', 'mid', 'high'] : ['low', 'mid', 'high', 'perc'];
            if (fill && !roles.includes('perc')) roles.push('perc');
            if (fill && !roles.includes('mid')) roles.push('mid');
            for (const role of roles) {
                const str = g[role];
                const inst = arr.kit[role];
                if (!str || !inst) continue;
                for (let s = 0; s < steps && s < str.length; s++) {
                    const v = VEL[str[s]];
                    if (!v) continue;
                    const crescendo = fill && s >= steps / 2 ? 0.75 + (0.25 * (s - steps / 2)) / (steps / 2) : 1;
                    push({ t: s / 4, d: 0.25, inst, midi: INSTRUMENTS[inst]?.roots[0] ?? 60, vel: humanVel(v * crescendo * (0.7 + 0.1 * intensity)), layer: 'drums', pan: DRUM_PAN[role] });
                }
            }
            // crash on a strong section downbeat
            if (this.barInSection === 0 && intensity >= 3 && arr.kit.crash && sec.type !== 'intro') {
                push({ t: 0, d: meter, inst: arr.kit.crash, midi: 84, vel: 0.55, layer: 'drums', pan: 0.3 });
            }
        }
        // ---- timpani (pitched): root on 1, fifth on 3, a roll into section ends
        if (!breath && sc.timp && intensity >= 2 && arr.kit.timp) {
            const inst = arr.kit.timp;
            const root = fitRange(inst, degToMidi(key, chordAtBeat(ph.chords, bar0).deg) - 24);
            if (fill || lastBarOfSection) {
                for (let s = 0; s < meter * 4; s++) {
                    if (s < meter * 2) continue;
                    push({ t: s / 4, d: 0.25, inst, midi: root, vel: 0.3 + (0.55 * (s - meter * 2)) / (meter * 2), layer: 'timp' });
                }
            } else {
                push({ t: 0, d: 1, inst, midi: root, vel: humanVel(0.8), layer: 'timp' });
                if (meter === 4) push({ t: 2, d: 1, inst, midi: fitRange(inst, root + 7), vel: humanVel(0.6), layer: 'timp' });
            }
        }
        // ---- reverse cymbal into a big section start
        const nextSec = lastBarOfSection ? this.song.sections[this.sectionIdx + 1] : null;
        if (!breath && nextSec && (nextSec.type === 'B' || nextSec.type === 'B2') && intensity >= 2 && eraAllows(this.era, 'swell')) {
            const swellBeats = 2 / this.beatSec; // the swell sample is 2 s long
            if (swellBeats < meter) push({ t: meter - swellBeats, d: swellBeats, inst: 'swell', midi: 84, vel: 0.6, layer: 'fx' });
        }

        // ---- order, swing, and the per-step voice cap
        for (const e of ev) e.t = swingBeat(e.t, song.swing);
        ev.sort((a, b) => a.t - b.t || LAYER_RANK[a.layer] - LAYER_RANK[b.layer]);
        const events = capOnsets(ev);

        const info = {
            scene: this.scene,
            era: this.era,
            race: this.race,
            song: song.index,
            section: sec.type,
            sectionIndex: this.sectionIdx,
            barInSection: this.barInSection,
            barInPhrase: this.barInPhrase,
            phraseBars: ph.bars,
            form: ph.form,
            key: { ...key },
            chord: chordAtBeat(ph.chords, bar0).name,
            intensity,
            fill,
            arr: { lead: arr.lead, counter: arr.counter, arp: arr.arp, bass: arr.bass, pad: arr.pad, kit: arr.kit.low },
        };
        this.barInPhrase++;
        this.barInSection++;
        this.barCount++;
        return { beats: meter, bpm: opts.bpm ?? song.bpm, swing: song.swing, events, info };
    }
}

const DRUM_PAN = Object.freeze({ low: 0, mid: -0.12, high: 0.32, perc: -0.34 });
const LAYER_RANK = Object.freeze({ drums: 0, bass: 1, lead: 2, pad: 3, timp: 4, arp: 5, counter: 6, fx: 7, drone: 8, pad2: 9, stinger: 10 });

/** Drops the least important note-ons of any sixteenth that holds more than MAX_ONSETS_PER_STEP. */
function capOnsets(ev) {
    const byStep = new Map();
    for (const e of ev) {
        const s = Math.round(e.t * 4);
        if (!byStep.has(s)) byStep.set(s, []);
        byStep.get(s).push(e);
    }
    const keep = new Set();
    for (const list of byStep.values()) {
        list.sort((a, b) => LAYER_RANK[a.layer] - LAYER_RANK[b.layer]);
        for (let i = 0; i < Math.min(list.length, MAX_ONSETS_PER_STEP); i++) keep.add(list[i]);
    }
    return ev.filter((e) => keep.has(e));
}

/** Chord sounding at beat `b` of a phrase. */
function chordAtBeat(chords, b) {
    let c = chords[0];
    for (const x of chords) if (x.start <= b + 1e-9) c = x;
    return c;
}

/**
 * Voices a chord near the previous voicing (smallest total motion), close or open position, 3-4 notes
 * around `center`. Returns MIDI notes ascending.
 */
function voiceChord(key, chord, prev, center) {
    const degs = [chord.deg, chord.deg + 2, chord.deg + 4];
    if (chord.seventh) degs.push(chord.deg + 6);
    const pcs = degs.map((d) => mod(degToMidi(key, d), 12));
    const cands = [];
    for (let base = center - 9; base <= center + 3; base++) {
        if (!pcs.includes(mod(base, 12))) continue;
        // close position starting on `base`, every chord tone once, ascending
        const start = pcs.indexOf(mod(base, 12));
        const v = [base];
        for (let i = 1; i < pcs.length; i++) {
            const pc = pcs[(start + i) % pcs.length];
            let m = v[v.length - 1] + 1;
            while (mod(m, 12) !== pc) m++;
            v.push(m);
        }
        cands.push(v);
        if (v.length >= 3) {
            // drop-2 (open) voicing
            const o = [...v];
            const k = o.length - 2;
            o[k] -= 12;
            o.sort((a, b) => a - b);
            if (o[0] >= center - 14) cands.push(o);
        }
    }
    let best = cands[0];
    let bestCost = Infinity;
    for (const v of cands) {
        let cost = 0;
        const mean = v.reduce((s, x) => s + x, 0) / v.length;
        cost += Math.abs(mean - center) * 0.6;
        if (prev && prev.length) {
            for (const n of v) {
                let dmin = Infinity;
                for (const p of prev) dmin = Math.min(dmin, Math.abs(n - p));
                cost += dmin;
            }
        }
        if (cost < bestCost) {
            bestCost = cost;
            best = v;
        }
    }
    return best;
}

/** Bass note for a pattern tone ('R','5','O','S','A','T') in the bass register. */
function bassNote(key, chord, next, tone, center) {
    const rootDeg = chord.deg;
    const place = (deg) => {
        let m = degToMidi(key, deg);
        while (m > center + 6) m -= 12;
        while (m < center - 6) m += 12;
        return m;
    };
    switch (tone) {
        case '5': return place(rootDeg + 4);
        case 'O': return place(rootDeg) + 12;
        case 'S': return place(rootDeg + 1);
        case 'A': {
            const target = place(next.deg);
            const r = place(rootDeg);
            // diatonic step into the next root, from above or below
            const below = degToMidi(key, midiToDeg(key, target) - 1);
            const above = degToMidi(key, midiToDeg(key, target) + 1);
            return Math.abs(below - r) <= Math.abs(above - r) ? below : above;
        }
        case 'T': return place(0);
        default: return place(rootDeg);
    }
}

/** Arpeggio note: chord tone index (0 = root, 1 = third, ... over octaves) from the arp register. */
function arpNote(key, chord, idx, center) {
    const tones = chord.seventh ? [0, 2, 4, 6] : [0, 2, 4];
    const oct = Math.floor(idx / tones.length);
    const deg = chord.deg + tones[idx % tones.length] + 7 * oct;
    let m = degToMidi(key, deg);
    const baseShift = Math.round((center - 4 - degToMidi(key, chord.deg)) / 12) * 12;
    return m + baseShift;
}

// =============================================================================================
// Melody
// =============================================================================================

/** The game's theme, two bars as [beat, length, scale step]: a rise to the sixth and home again. */
const THEME = Object.freeze({
    4: [[0, 1, 0], [1, 0.5, 2], [1.5, 0.5, 3], [2, 2, 4], [4, 1, 5], [5, 1, 4], [6, 2, 2]],
    3: [[0, 1, 0], [1, 1, 2], [2, 1, 3], [3, 2, 4], [5, 1, 2]],
});
const themeMotif = (meter) => ({ notes: THEME[meter].map(([t, d, step]) => ({ t, d, step })), beats: 2 * meter });

/** A two-bar motif: rhythm from cells and a stepwise contour (scale steps from its first note). */
function makeMotif(rng, meter, density) {
    const cells = RHYTHM_CELLS[meter][density] ?? RHYTHM_CELLS[meter].medium;
    const c1 = pick(rng, cells);
    let c2 = pick(rng, cells);
    for (let i = 0; i < 5 && Math.abs(c2[c2.length - 1]) < 1; i++) c2 = pick(rng, cells); // end on a longer note
    const notes = [];
    let t = 0;
    let step = 0;
    let prev = 0;
    for (const d of [...c1, ...c2]) {
        if (d < 0) {
            t += -d;
            continue;
        }
        if (notes.length) {
            const iv = chooseInterval(rng, prev, step);
            step += iv;
            prev = iv;
        }
        notes.push({ t, d, step });
        t += d;
    }
    if (!notes.length) notes.push({ t: 0, d: meter, step: 0 });
    return { notes, beats: 2 * meter };
}

function chooseInterval(rng, prev, step) {
    if (Math.abs(prev) >= 3 && rng() < 0.8) return -Math.sign(prev) * (rng() < 0.7 ? 1 : 2); // gap fill
    const r = rng();
    const size = r < 0.12 ? 0 : r < 0.78 ? 1 : r < 0.93 ? 2 : r < 0.98 ? 3 : 4; // mostly steps: singable
    let dir = rng() < 0.5 ? -1 : 1;
    if (step >= 4) dir = -1;
    else if (step <= -3) dir = 1;
    return size * dir;
}

/** Places a motif in a segment: variation, anchoring on a chord tone, consonant strong beats, cadence. */
function realizeSegment({ motif, variant, start, chords, key, meter, rng, cadence, home, prevDeg, inst }) {
    let notes = motif.notes.map((n) => ({ ...n }));
    let anchor = home;
    const c0 = chordAtBeat(chords, start);
    if (variant === 'seq') anchor = nearestChordTone(home + (rng() < 0.5 ? 2 : -2), c0);
    else anchor = nearestChordTone(anchor, c0);
    // keep close to the previous phrase note (no leaps of more than an octave between segments)
    while (anchor - prevDeg > 7) anchor -= 7;
    while (prevDeg - anchor > 7) anchor += 7;
    if (variant === 'rhythm') notes = varyRhythm(notes, rng);
    else if (variant === 'tail' && notes.length > 2) {
        const k = notes.length - 1 - Math.floor(rng() * 2);
        notes[k].step += rng() < 0.5 ? 1 : -1;
    } else if (variant === 'orn' && notes.length) {
        const i = notes.findIndex((n) => n.d >= 1);
        if (i >= 0) {
            const n = notes[i];
            const half = n.d >= 2 ? 0.5 : 0.25;
            notes.splice(i, 1, { t: n.t, d: half, step: n.step + 1 }, { t: n.t + half, d: n.d - half, step: n.step });
        }
    } else if (variant === 'inv') {
        notes = notes.map((n) => ({ ...n, step: -n.step }));
    }
    const out = [];
    const strongEvery = meter === 4 ? 2 : 3;
    for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const beat = start + n.t;
        const c = chordAtBeat(chords, beat);
        let deg = anchor + n.step;
        const prev = out.length ? out[out.length - 1].deg : prevDeg;
        if (n.t % strongEvery === 0) {
            // the chord tone nearest the previous note, so the harmony does not break the line
            const up = nearestChordTone(deg, c, 1);
            const down = nearestChordTone(deg, c, -1);
            deg = Math.abs(up - prev) <= Math.abs(down - prev) ? up : down;
        }
        out.push({ t: beat, d: n.d, deg });
    }
    if (cadence && out.length) {
        const segEnd = start + motif.beats;
        const last = out[out.length - 1];
        const c = chordAtBeat(chords, last.t);
        const targetRoot = cadence === 'full' ? 0 : c.deg;
        // nearest degree with the target's pitch class
        let target = last.deg;
        for (let k = 0; k < 7; k++) {
            if (mod(last.deg + k - targetRoot, 7) === 0) { target = last.deg + k; break; }
            if (mod(last.deg - k - targetRoot, 7) === 0) { target = last.deg - k; break; }
        }
        if (cadence === 'half' && !isChordTone(target, c)) target = nearestChordTone(target, c);
        last.deg = target;
        last.d = Math.max(last.d, segEnd - last.t);
        if (out.length > 1) {
            const pen = out[out.length - 2];
            if (Math.abs(pen.deg - target) > 2) pen.deg = target + (pen.deg > target ? 1 : -1);
        }
    }
    // register: keep the line inside the instrument
    const range = INSTRUMENTS[inst]?.range ?? [55, 91];
    for (const n of out) {
        n.midi = degToMidi(key, n.deg);
        while (n.midi < range[0]) {
            n.deg += 7;
            n.midi = degToMidi(key, n.deg);
        }
        while (n.midi > range[1]) {
            n.deg -= 7;
            n.midi = degToMidi(key, n.deg);
        }
    }
    return out;
}

/** Splits one long note in two or merges two short ones. */
function varyRhythm(notes, rng) {
    const out = notes.map((n) => ({ ...n }));
    if (rng() < 0.55) {
        const i = out.findIndex((n) => n.d >= 1);
        if (i >= 0) {
            const n = out[i];
            const a = n.d / 2;
            out.splice(i, 1, { t: n.t, d: a, step: n.step }, { t: n.t + a, d: n.d - a, step: n.step + (rng() < 0.5 ? 1 : -1) });
            return out;
        }
    }
    for (let i = 0; i < out.length - 1; i++) {
        if (out[i].d <= 0.5 && out[i + 1].t === out[i].t + out[i].d) {
            out[i].d += out[i + 1].d;
            out.splice(i + 1, 1);
            return out;
        }
    }
    return out;
}

/** Forces a difference into a phrase that came out identical to the previous one. */
function varyMelody(melody, chords, rng, key, inst) {
    const i = Math.min(melody.length - 2, Math.max(0, Math.floor(melody.length / 2 + rng() * 2)));
    if (i < 0) return;
    const n = melody[i];
    const c = chordAtBeat(chords, n.t);
    let deg = nearestChordTone(n.deg + 2, c);
    if (deg === n.deg) deg = n.deg + 2;
    const range = INSTRUMENTS[inst]?.range ?? [55, 91];
    if (degToMidi(key, deg) > range[1]) deg = nearestChordTone(n.deg - 2, c);
    if (deg === n.deg) deg = n.deg - 1;
    n.deg = deg;
    n.midi = degToMidi(key, deg);
}

function phraseSig(chords, melody, sec, scene) {
    return `${scene}|${sec.type}|${chords.map((c) => `${c.deg}:${c.beats}`).join(',')}|${melody.map((n) => `${n.t}:${n.d}:${n.deg}`).join(',')}`;
}

/** Slow countermelody: chord tones on half / whole notes, smooth, contrary to the melody, no unisons. */
function counterLine(chords, melody, key, inst, center, meter, beats, rng) {
    const out = [];
    const rhythms = meter === 4 ? [[2, 2], [4], [3, 1], [2, 1, 1]] : [[3], [2, 1]];
    let prev = midiToDeg(key, center);
    let prevMel = null;
    let repeats = 0;
    for (let bar = 0; bar * meter < beats; bar++) {
        const r = pick(rng, rhythms);
        let t = bar * meter;
        for (const d of r) {
            const c = chordAtBeat(chords, t);
            const mel = melodyAt(melody, t);
            const dir = mel && prevMel ? -Math.sign(mel.deg - prevMel.deg) : 0;
            let best = prev;
            let bestCost = Infinity;
            for (let deg = prev - 4; deg <= prev + 4; deg++) {
                if (!isChordTone(deg, c)) continue;
                const step = Math.abs(deg - prev);
                // a line that moves: steps and thirds are cheapest, a held common tone soon gets dull
                let cost = step === 0 ? 0.8 + repeats * 1.6 : step <= 2 ? step * 0.6 : step * 1.1;
                if (dir && Math.sign(deg - prev) !== dir && deg !== prev) cost += 1.2;
                cost += rng() * 0.4;
                if (mel) {
                    const gap = mel.deg - deg;
                    if (mod(gap, 7) === 0) cost += 4; // unison / octave with the melody
                    if (gap === 2 || gap === 5) cost -= 0.8; // a third or sixth below
                    if (gap < 0) cost += 2; // stay under the melody
                }
                cost += Math.abs(degToMidi(key, deg) - center) * 0.08;
                if (cost < bestCost) {
                    bestCost = cost;
                    best = deg;
                }
            }
            out.push({ t, d, deg: best, midi: degToMidi(key, best) });
            repeats = best === prev ? repeats + 1 : 0;
            prev = best;
            prevMel = mel;
            t += d;
        }
    }
    return out;
}

function melodyAt(melody, t) {
    let m = null;
    for (const n of melody) if (n.t <= t + 1e-9 && n.t + n.d > t) m = n;
    return m;
}

// =============================================================================================
// Scene selection (hysteresis)
// =============================================================================================

/**
 * Per scene: on / off thresholds of its signal (enter at `on`, stay while above `off`), seconds the
 * want must persist before switching in (`confirm`), and seconds held before it may be left (`hold`)
 * unless a higher-priority urgent scene takes over. Order = priority.
 */
export const SCENE_RULES = Object.freeze([
    { scene: 'title', signal: 'title', on: 0.5, off: 0.5, confirm: 0, hold: 0, urgent: true },
    { scene: 'cataclysm', signal: 'cataclysm', on: 0.6, off: 0.25, confirm: 0.6, hold: 16, urgent: true },
    { scene: 'battle', signal: 'battle', on: 0.5, off: 0.2, confirm: 1.2, hold: 14, urgent: true },
    { scene: 'mourning', signal: 'mourning', on: 0.6, off: 0.3, confirm: 4, hold: 22 },
    { scene: 'tension', signal: 'war', on: 0.55, off: 0.3, confirm: 4, hold: 18 },
    { scene: 'festival', signal: 'festival', on: 0.6, off: 0.3, confirm: 3, hold: 18 },
    { scene: 'sea', signal: 'water', on: 0.82, off: 0.62, confirm: 5, hold: 20 },
    { scene: 'winter', signal: 'winter', on: 0.6, off: 0.4, confirm: 5, hold: 20 },
    { scene: 'night', signal: 'night', on: 0.5, off: 0.22, confirm: 4, hold: 18 },
    { scene: 'dawn', signal: 'dawn', on: 0.6, off: 0.3, confirm: 3, hold: 14 },
    { scene: 'day', signal: null, on: 0, off: 0, confirm: 4, hold: 18 },
]);

const RULE_OF = Object.freeze(Object.fromEntries(SCENE_RULES.map((r, i) => [r.scene, { ...r, rank: i }])));

/** The scene the state asks for right now (thresholds depend on the current scene: hysteresis). */
export function desiredScene(state, current) {
    for (const r of SCENE_RULES) {
        if (!r.signal) return r.scene;
        const v = r.signal === 'title' ? (state?.title ? 1 : 0) : Number(state?.[r.signal]) || 0;
        const th = r.scene === current ? r.off : r.on;
        if (v >= th && v > 0) return r.scene;
    }
    return 'day';
}

export class SceneSelector {
    constructor(initial = 'day') {
        this.scene = RULE_OF[initial] ? initial : 'day';
        this.held = 0;
        this.candidate = null;
        this.candidateFor = 0;
        this.forced = null;
    }

    /** Forces a scene (dev page); null returns to the game state. */
    force(scene) {
        this.forced = RULE_OF[scene] ? scene : null;
        if (this.forced) {
            this.scene = this.forced;
            this.held = 0;
        }
    }

    /** Advances by dt seconds with the game state; returns the scene to play. */
    update(dt, state) {
        this.held += dt;
        if (this.forced) return this.scene;
        const want = desiredScene(state, this.scene);
        if (want === this.scene) {
            this.candidate = null;
            this.candidateFor = 0;
            return this.scene;
        }
        if (want !== this.candidate) {
            this.candidate = want;
            this.candidateFor = 0;
        }
        this.candidateFor += dt;
        const cur = RULE_OF[this.scene];
        const next = RULE_OF[want];
        const outranks = next.urgent && next.rank < cur.rank;
        const leaving = this.scene === 'title' || this.held >= cur.hold || outranks;
        const confirm = this.scene === 'title' ? 0.5 : next.confirm;
        if (leaving && this.candidateFor >= confirm) {
            this.scene = want;
            this.held = 0;
            this.candidate = null;
            this.candidateFor = 0;
        }
        return this.scene;
    }
}

/** Hours of one day: they share a song, re-orchestrated, instead of starting a new one each time. */
export const DAY_SCENES = new Set(['day', 'dawn', 'night']);

/** Scene family: scenes of one family share the key across a switch. */
export function sceneFamily(scene) {
    return SCENES[scene]?.family ?? 'calm';
}

// =============================================================================================
// World events -> music
// =============================================================================================

/** World events that fire a stinger (kind). */
export const STINGER_EVENTS = Object.freeze({
    'event.tech': 'era',
    'event.age': 'age',
    'event.war': 'war',
    'event.warForLand': 'war',
    'event.warForGold': 'war',
    'event.warForOre': 'war',
    'event.warForHarbour': 'war',
    'event.warRevenge': 'war',
    'event.warOpportunity': 'war',
    'event.independenceWar': 'war',
    'event.peace': 'peace',
    'event.peaceWhite': 'peace',
    'event.peaceTribute': 'peace',
    'event.peaceCession': 'peace',
    'event.feudEnded': 'peace',
    'event.succession': 'coronation',
    'event.goldenRuler': 'coronation',
    'event.government': 'coronation',
    'event.blessed': 'coronation',
    'event.conquest': 'conquest',
    'event.annexed': 'conquest',
    'event.nuke': 'disaster',
    'event.crabzilla': 'disaster',
    'event.ufo': 'disaster',
    'event.village': 'founded',
    'event.homeland': 'founded',
    'event.colonize': 'founded',
    'event.stateFuneral': 'funeral', // a great ruler only: lesser rulers die every few minutes
});

/** Stinger kinds heard from anywhere (the rest only when the event is in or near the view). */
export const GLOBAL_STINGERS = Object.freeze(['age', 'disaster']);

/**
 * World events that raise a scene signal to at least `amount` (then it decays, half-life 30 s; pulses
 * do not add up). Scenes start at 0.6: a festival, a state funeral, a disaster in view starts one;
 * routine life (weddings every few seconds in a big town, successions, a minor ruler's death) never
 * does on its own.
 */
export const PULSE_EVENTS = Object.freeze({
    'event.festival': { festival: 0.75 },
    'event.marketDay': { festival: 0.4 },
    'event.marriage': { festival: 0.04 },
    'event.groveSinging': { festival: 0.3 },
    'event.goldenRuler': { festival: 0.5 },
    'event.succession': { festival: 0.15 },
    'event.peace': { festival: 0.35 },
    'event.rulerDied': { mourning: 0.25 },
    'event.stateFuneral': { mourning: 0.7 },
    'event.exodus': { mourning: 0.3 },
    'event.ruin': { mourning: 0.3 },
    'event.nuke': { cataclysm: 1 },
    'event.crabzilla': { cataclysm: 0.9 },
    'event.ufo': { cataclysm: 0.7 },
    'event.rebellion': { war: 0.45 },
    'event.uprising': { war: 0.45 },
    'event.coup': { war: 0.35 },
    'event.betrayal': { war: 0.4 },
    'event.callToArms': { war: 0.35 },
});

export const STINGER_KINDS = Object.freeze(['era', 'age', 'war', 'peace', 'coronation', 'conquest', 'disaster', 'founded', 'funeral']);

/** Stinger priority (a stronger one may cut in during another's cooldown). */
export const STINGER_PRIORITY = Object.freeze({ disaster: 5, age: 4, era: 3, war: 3, conquest: 3, coronation: 2, peace: 2, funeral: 2, founded: 1 });

/**
 * A short composed phrase for a big moment, in the current tonic. ctx: { key, era }.
 * Returns { bpm, beats, events, key } (events in beats, layer 'stinger').
 */
export function planStinger(kind, ctx = {}, rng = Math.random) {
    const era = clamp(Math.round(ctx.era ?? 3), 1, 6);
    const tonic = ctx.key?.tonic ?? 2;
    const major = { tonic, mode: 'ionian' };
    const minor = { tonic, mode: 'aeolian' };
    const ok = (list, fb) => list.find((i) => eraAllows(era, i)) ?? fb;
    const fanfare = ok(['brass', 'strings'], 'ocarina');
    const melodic = ok(['flute', 'ocarina'], 'flute');
    const pluck = ok(['harp', 'lute', 'kalimba'], 'kalimba');
    const pad = ok(['strings', 'choirOo'], 'choirOo');
    const choir = 'choir';
    const drum = ok(['timpani', 'taiko'], 'taiko');
    const big = ok(['taiko'], 'taiko');
    const bell = ok(['bell', 'celesta', 'kalimba'], 'kalimba');
    const crash = eraAllows(era, 'cymbal') ? 'cymbal' : null;
    const ev = [];
    const note = (key, t, d, inst, deg, vel, oct = 0, chroma = false) => {
        let midi = degToMidi(key, deg) + oct * 12;
        midi = fitRange(inst, midi);
        ev.push({ t, d, inst, midi, vel, layer: 'stinger', ...(chroma ? { chroma: true } : {}) });
    };
    const chord = (key, t, d, inst, degs, vel, oct = 0) => degs.forEach((g) => note(key, t, d, inst, g, vel, oct));
    const hit = (t, inst, vel, midi = null) => ev.push({ t, d: 0.5, inst, midi: midi ?? (INSTRUMENTS[inst]?.roots[0] ?? 48), vel, layer: 'stinger' });
    let bpm = 96;
    let beats = 6;
    let key = major;
    switch (kind) {
        case 'era': {
            bpm = 100; beats = 7;
            [0, 1 / 3, 2 / 3].forEach((t) => note(key, t, 0.3, fanfare, 4, 0.7, -1));
            note(key, 1, 1, fanfare, 0, 0.9);
            note(key, 2, 0.5, fanfare, 4, 0.8);
            note(key, 2.5, 0.5, fanfare, 5, 0.8);
            note(key, 3, 3, fanfare, 7, 0.95);
            chord(key, 1, 2, pad, [0, 2, 4], 0.55, -1);
            chord(key, 3, 4, pad, [3, 5, 7], 0.5, -1);
            chord(key, 3, 4, choir, [0, 2, 4], 0.45);
            for (let i = 0; i < 8; i++) note(key, 1 + i * 0.25, 1.5, pluck, i, 0.5 + i * 0.04);
            for (let i = 0; i < 4; i++) ev.push({ t: i * 0.25, d: 0.25, inst: drum, midi: fitRange(drum, degToMidi(key, 0) - 24), vel: 0.35 + i * 0.12, layer: 'stinger' });
            ev.push({ t: 1, d: 1, inst: drum, midi: fitRange(drum, degToMidi(key, 0) - 24), vel: 0.9, layer: 'stinger' });
            ev.push({ t: 3, d: 1, inst: drum, midi: fitRange(drum, degToMidi(key, 4) - 24), vel: 0.8, layer: 'stinger' });
            if (crash) hit(3, crash, 0.55, 84);
            break;
        }
        case 'age': {
            bpm = 72; beats = 6;
            key = { tonic, mode: 'lydian' };
            chord(key, 0, 6, choir, [0, 2, 4], 0.45);
            chord(key, 0, 6, pad, [0, 4], 0.4, -1);
            const cel = ok(['celesta', 'harp', 'kalimba'], 'kalimba');
            [0, 2, 4, 6, 8, 7, 4, 3].forEach((g, i) => note(key, i * 0.5, 2, cel, g, 0.55));
            note(key, 0, 4, bell, 0, 0.6);
            note(key, 3, 3, bell, 1, 0.4);
            break;
        }
        case 'war': {
            bpm = 112; beats = 6;
            key = minor;
            [0, 0.75, 1.5].forEach((t, i) => hit(t, big, 0.95 - i * 0.1));
            chord(key, 0, 0.7, fanfare, [0, 2, 4], 0.85, -1);
            chord(key, 1.5, 0.9, fanfare, [5, 7, 9], 0.8, -1);
            chord(key, 2.5, 0.5, fanfare, [6, 8, 10], 0.8, -1);
            chord(key, 3, 3, fanfare, [0, 2, 4], 0.9, -1);
            chord(key, 3, 3, pad, [0, 4, 7], 0.5, -2);
            for (let i = 0; i < 4; i++) ev.push({ t: 2 + i * 0.25, d: 0.25, inst: ok(['snare', 'tabor', 'frameSlap'], 'frameSlap'), midi: 62, vel: 0.4 + i * 0.12, layer: 'stinger' });
            hit(3, big, 1);
            if (crash) hit(3, crash, 0.5, 84);
            break;
        }
        case 'peace': {
            bpm = 80; beats = 7;
            for (let i = 0; i < 6; i++) note(key, i * 0.25, 2, pluck, [0, 2, 4, 7, 9, 11][i], 0.5);
            [4, 3, 2, 1, 0].forEach((g, i) => note(key, 1.5 + i * (i === 4 ? 0.75 : 0.75), i === 4 ? 3 : 0.75, melodic, g + 7, 0.7));
            chord(key, 1.5, 2, pad, [3, 5, 7], 0.5, -1);
            chord(key, 3.5, 3.5, pad, [0, 2, 4], 0.55, -1);
            chord(key, 3.5, 3.5, ok(['choirOo'], 'choirOo'), [0, 4], 0.35);
            break;
        }
        case 'coronation': {
            bpm = 92; beats = 7;
            [0, 1 / 3, 2 / 3].forEach((t) => note(key, t, 0.3, fanfare, 0, 0.7));
            const seq = [[1, [0, 2, 4]], [2, [3, 5, 7]], [3, [4, 6, 8]], [4, [0, 2, 4]]];
            for (const [t, degs] of seq) {
                chord(key, t, t === 4 ? 3 : 0.9, fanfare, degs, 0.75, -1);
                ev.push({ t, d: 1, inst: drum, midi: fitRange(drum, degToMidi(key, degs[0]) - 24), vel: 0.75, layer: 'stinger' });
            }
            [4, 3, 4, 7].forEach((g, i) => note(key, 1 + i, i === 3 ? 3 : 0.9, fanfare, g, 0.85));
            note(key, 4, 3, bell, 0, 0.55);
            note(key, 4.5, 2.5, bell, 4, 0.4);
            chord(key, 4, 3, choir, [0, 2, 4], 0.4);
            if (crash) hit(4, crash, 0.5, 84);
            break;
        }
        case 'conquest': {
            bpm = 100; beats = 7;
            key = minor;
            const seq = [[0, [0, 2, 4]], [1, [5, 7, 9]], [2, [6, 8, 10]]];
            for (const [t, degs] of seq) {
                chord(key, t, 0.9, fanfare, degs, 0.8, -1);
                hit(t, big, 0.85);
            }
            // a Picardy third: the final chord turns major (intended chromatic note)
            note(key, 3, 4, fanfare, 0, 0.9, -1);
            note(key, 3, 4, fanfare, 4, 0.85, -1);
            ev.push({ t: 3, d: 4, inst: fanfare, midi: fitRange(fanfare, degToMidi(key, 0) - 12 + 4), vel: 0.8, layer: 'stinger', chroma: true });
            chord(key, 3, 4, choir, [0, 4], 0.4);
            hit(3, big, 1);
            if (crash) hit(3, crash, 0.55, 84);
            break;
        }
        case 'disaster': {
            bpm = 70; beats = 7;
            key = { tonic, mode: 'phrygian' };
            const swellBeats = 2 * (bpm / 60);
            if (eraAllows(era, 'swell')) ev.push({ t: 0, d: swellBeats, inst: 'swell', midi: 84, vel: 0.75, layer: 'stinger' });
            const hitT = eraAllows(era, 'swell') ? swellBeats : 0;
            hit(hitT, big, 1);
            ev.push({ t: hitT, d: 2, inst: drum, midi: fitRange(drum, degToMidi(key, 0) - 24), vel: 0.9, layer: 'stinger' });
            chord(key, hitT, 4.5, ok(['brass', 'strings'], 'choir'), [0, 1, 4], 0.75, -2); // tonic + flat second cluster (phrygian)
            chord(key, hitT, 4.5, choir, [0, 2, 4], 0.5);
            note(key, hitT, 4, bell, 0, 0.5, -1);
            if (crash) hit(hitT, crash, 0.6, 84);
            beats = hitT + 4.5;
            break;
        }
        case 'founded': {
            bpm = 96; beats = 5;
            const inst = ok(['lute', 'harp', 'kalimba'], 'kalimba');
            [0, 2, 4, 5, 4].forEach((g, i) => note(key, i * 0.5, i === 4 ? 2.5 : 0.5, inst, g + 7, 0.65));
            note(key, 2, 3, bell, 7, 0.45);
            chord(key, 0, 4.5, ok(['choirOo', 'strings'], 'choirOo'), [0, 2, 4], 0.35, -1);
            break;
        }
        case 'funeral':
        default: {
            bpm = 60; beats = 8;
            key = minor;
            [0, 2, 4].forEach((t) => note(key, t, 2, bell, 0, 0.6, -1));
            chord(key, 0, 7, choir, [0, 2, 4], 0.45);
            [4, 3, 2, 1, 0].forEach((g, i) => note(key, 1 + i, i === 4 ? 3 : 1, melodic, g + 7, 0.55));
            chord(key, 4, 4, pad, [5, 7, 9], 0.35, -1);
            break;
        }
    }
    ev.sort((a, b) => a.t - b.t);
    return { kind, bpm, beats, events: ev, key };
}
