// SFX lab (tools/sfx-lab.html): audition every cue variant, test spatial placement through the real
// AudioEngine, download WAVs. Dev only, not linked from the game. Serve the repo root and open
// /tools/sfx-lab.html.
import { AudioEngine, SFX_ROUTE } from '../js/audio.js';
import { CUE_IDS, SFX_CUES, CATEGORIES, renderCue } from '../js/sfxBank.js';
import { encodeWav, peak, loudness, gainToDb } from '../js/audioDsp.js';

const engine = new AudioEngine();
engine.muted = false; // the game's saved mute state must not silence the lab (and is never written back)
const $ = (id) => document.getElementById(id);
const rendered = new Map(); // `${id}#${v}` → { data, sr, ms }
let selected = null; // { id, v }

const routeOf = (id) => (SFX_ROUTE[id] ? id : id.split('.')[0]);

function render(id, v) {
    const key = `${id}#${v}`;
    if (!rendered.has(key)) {
        const t0 = performance.now();
        const data = renderCue(id, v);
        rendered.set(key, { data, sr: SFX_CUES[id].rate, ms: performance.now() - t0 });
    }
    return rendered.get(key);
}

function ensureAudio() {
    if (!engine.ctx) engine.unlock();
    engine.ctx?.resume?.();
    return engine.ctx && engine.ctx.state !== 'closed';
}

/** Plays one exact variant on the engine buses (dry + route reverb send), centred. */
function playVariant(id, v) {
    if (!ensureAudio()) return;
    const ctx = engine.ctx;
    const { data, sr } = render(id, v);
    const buf = ctx.createBuffer(1, data.length, sr);
    buf.copyToChannel(data, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = $('gameLevel').checked ? SFX_CUES[id].mix : 1;
    src.connect(g);
    g.connect(engine.sfxBus);
    const r = SFX_ROUTE[routeOf(id)];
    if ($('wet').checked && r?.reverb) {
        const s = ctx.createGain();
        s.gain.value = r.reverb;
        g.connect(s);
        s.connect(engine.reverbSend);
    }
    src.start();
    select(id, v);
}

function downloadWav(id, v) {
    const { data, sr } = render(id, v);
    const blob = new Blob([encodeWav([data], sr)], { type: 'audio/wav' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${id}_v${v}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function drawWave(canvas, data) {
    const w = (canvas.width = 320);
    const h = (canvas.height = 56);
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#e0b25a';
    const step = data.length / w;
    for (let x = 0; x < w; x++) {
        let mx = 0;
        const a = Math.floor(x * step);
        const b = Math.min(data.length, Math.floor((x + 1) * step));
        for (let i = a; i < b; i++) mx = Math.max(mx, Math.abs(data[i]));
        const y = mx * (h / 2) * 1.1;
        c.fillRect(x, h / 2 - y, 1, Math.max(1, 2 * y));
    }
}

function select(id, v) {
    selected = { id, v };
    const info = SFX_CUES[id];
    const { data, sr, ms } = render(id, v);
    const r = SFX_ROUTE[routeOf(id)];
    $('status').textContent =
        `${id}  variant ${v}/${info.variants}\n` +
        `category ${info.cat}  route ${routeOf(id)}\n` +
        `rate ${sr} Hz  length ${(data.length / sr).toFixed(2)} s\n` +
        `peak ${gainToDb(peak(data)).toFixed(1)} dBFS  loudness ${gainToDb(loudness(data, sr)).toFixed(1)} dB (target ${info.loud})\n` +
        `in game ${(info.loud + gainToDb(info.mix)).toFixed(1)} dB  pitch ±${(info.pitchVar * 100).toFixed(0)}%\n` +
        `gap ${r?.gap} ms  priority ${r?.priority}  reverb ${r?.reverb ?? 0}\n` +
        `render ${ms.toFixed(1)} ms (main thread)`;
    for (const b of document.querySelectorAll('button.sel')) b.classList.remove('sel');
    document.querySelector(`button[data-cue="${id}"][data-v="${v}"]`)?.classList.add('sel');
    const cv = document.querySelector(`canvas[data-cue="${id}"]`);
    if (cv) drawWave(cv, data);
}

function buildBank() {
    const byCat = new Map();
    for (const id of CUE_IDS) {
        const cat = SFX_CUES[id].cat;
        if (!byCat.has(cat)) byCat.set(cat, []);
        byCat.get(cat).push(id);
    }
    const root = $('bank');
    for (const cat of Object.keys(CATEGORIES)) {
        const ids = byCat.get(cat) ?? [];
        const sec = document.createElement('section');
        const h = document.createElement('h2');
        h.textContent = `${cat} (${ids.length})`;
        const all = document.createElement('button');
        all.textContent = 'play all';
        all.onclick = () => playSequence(ids);
        h.append(all);
        sec.append(h);
        const table = document.createElement('table');
        for (const id of ids) {
            const info = SFX_CUES[id];
            const tr = document.createElement('tr');
            tr.dataset.cue = id;
            const tdId = document.createElement('td');
            tdId.className = 'id';
            tdId.textContent = id;
            const tdVars = document.createElement('td');
            const vars = document.createElement('div');
            vars.className = 'vars';
            for (let v = 0; v < info.variants; v++) {
                const b = document.createElement('button');
                b.textContent = `v${v}`;
                b.dataset.cue = id;
                b.dataset.v = v;
                b.onclick = () => playVariant(id, v);
                vars.append(b);
            }
            const rrb = document.createElement('button');
            rrb.textContent = 'engine';
            rrb.title = 'round-robin pick + pitch variation through AudioEngine (needs warm-up)';
            rrb.onclick = () => {
                if (!ensureAudio()) return;
                engine._lastPlay.clear();
                const ok = engine._sfx(id, routeOf(id));
                rrb.textContent = ok ? 'engine' : 'warming';
                select(id, engine.sfx.last.get(id) ?? 0);
            };
            const wav = document.createElement('button');
            wav.textContent = 'WAV';
            wav.title = 'download the selected (or first) variant';
            wav.onclick = () => downloadWav(id, selected?.id === id ? selected.v : 0);
            vars.append(rrb, wav);
            tdVars.append(vars);
            const tdWave = document.createElement('td');
            const cv = document.createElement('canvas');
            cv.className = 'wave';
            cv.dataset.cue = id;
            tdWave.append(cv);
            const tdMeta = document.createElement('td');
            tdMeta.className = 'meta';
            tdMeta.textContent = `${info.dur.toFixed(2)} s  ${info.rate / 1000}k${info.lazy ? '  lazy' : ''}`;
            tr.append(tdId, tdVars, tdWave, tdMeta);
            table.append(tr);
        }
        sec.append(table);
        root.append(sec);
    }
}

async function playSequence(ids) {
    for (const id of ids) {
        playVariant(id, 0);
        await new Promise((r) => setTimeout(r, Math.min(3000, SFX_CUES[id].dur * 1000 + 250)));
    }
}

// --- spatial pad: the box in the middle is the screen; outside it sounds fade and get culled ---
const VIEW = { x: 0, y: 0, halfW: 400, halfH: 300, zoom: 1, tileSize: 16 };
const PAD_SCALE = 2.5; // pad spans 2.5 screens each way
function drawPad(mark) {
    const cv = $('pad');
    const c = cv.getContext('2d');
    const { width: w, height: h } = cv;
    c.clearRect(0, 0, w, h);
    c.strokeStyle = '#3a404c';
    c.strokeRect(w / 2 - w / (2 * PAD_SCALE), h / 2 - h / (2 * PAD_SCALE), w / PAD_SCALE, h / PAD_SCALE);
    c.fillStyle = '#8b93a3';
    c.fillRect(w / 2 - 2, h / 2 - 2, 4, 4);
    if (mark) {
        c.fillStyle = mark.played ? '#e0b25a' : '#c0504d';
        c.beginPath();
        c.arc(mark.px, mark.py, 5, 0, Math.PI * 2);
        c.fill();
    }
}
$('pad').addEventListener('click', (e) => {
    if (!selected) {
        $('padInfo').textContent = 'Select a cue first (play any variant).';
        return;
    }
    if (!ensureAudio()) return;
    const cv = $('pad');
    const rect = cv.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * cv.width;
    const py = ((e.clientY - rect.top) / rect.height) * cv.height;
    const wx = ((px / cv.width) * 2 - 1) * VIEW.halfW * PAD_SCALE;
    const wy = ((py / cv.height) * 2 - 1) * VIEW.halfH * PAD_SCALE;
    engine.setListener(VIEW);
    engine._lastPlay.clear();
    const played = engine.at(wx, wy)._sfx(selected.id, routeOf(selected.id));
    const voice = played ? engine._voice : null;
    const ui = SFX_ROUTE[routeOf(selected.id)]?.ui;
    $('padInfo').textContent = `${selected.id} at (${wx.toFixed(0)}, ${wy.toFixed(0)}) px from the listener\n` +
        (played ? `gain ${(voice.gain.value / SFX_CUES[selected.id].mix).toFixed(2)} x mix, ${engine.budget.active} voices` : 'culled (off-screen) or still warming up') +
        (ui ? '\n(UI cues are never placed: always centred, full level)' : '');
    drawPad({ px, py, played });
});

$('unlock').onclick = () => {
    ensureAudio();
    $('unlock').textContent = 'audio on';
};
$('vol').oninput = (e) => {
    engine.volumes = { ...engine.volumes, sfx: Number(e.target.value) }; // not persisted (setVolume would overwrite the game's)
    engine._applyGains();
};
$('filter').oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    for (const tr of document.querySelectorAll('tr[data-cue]')) tr.style.display = !q || tr.dataset.cue.toLowerCase().includes(q) ? '' : 'none';
};
setInterval(() => {
    const s = engine.sfx.stats;
    if (engine.ctx) $('warm').textContent = `engine cache: ${s.ready}/${s.total} ready (${engine.sfx.mode})` + (s.warmMs ? `, warm in ${(s.warmMs / 1000).toFixed(1)} s` : '');
}, 500);

buildBank();
drawPad();
window.sfxLab = { engine, render, playVariant, downloadWav };
