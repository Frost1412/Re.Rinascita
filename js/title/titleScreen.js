/**
 * "Teatro della Rinascita" — multi-act title screen.
 * Act I: Title  →  Act II: Main menu  →  Act III: World picker.
 * The background is the game's own live world, directed by CinematicBackdrop.
 */
import { WORLD_PRESETS, PALETTE } from '../config.js';
import { World } from '../world.js?v=34.0';
import { CinematicBackdrop } from './cinematicBackdrop.js';

const LANGS = ['vi', 'en', 'it'];
const LANG_NAMES = { vi: 'Tiếng Việt', en: 'English', it: 'Italiano' };
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI'];
const ACTS = {
    title: { num: 'I', key: 'actTitle', el: 'actTitle' },
    menu: { num: 'II', key: 'actMenu', el: 'actMenu' },
    worlds: { num: 'III', key: 'actWorlds', el: 'actWorlds' },
};
const PRESET_ICONS = {
    continents: '🌍', archipelago: '🏝', pangaea: '🗺', desert: '🏜',
    dragon: '🐉', heart: '♥', star: '✦', flag_vn: '★', flag_it: '❖',
    skull: '💀', crown: '♛', crescent: '☾', butterfly: '🦋',
    turtle: '🐢', sword: '⚔', cat: '🐱',
};

const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

/**
 * Mounts the title screen over the running game.
 * @param {object} opts
 * @param {HTMLElement} opts.root - The `.tp` overlay element
 * @param {import('../engine.js').Engine} opts.engine
 * @param {import('../i18n.js').I18n} opts.i18n
 * @param {(preset: string, seed: number) => void} opts.onGenesis - Start a fresh world
 * @param {() => boolean} opts.hasSave - Whether a save exists for "Continue"
 * @param {() => boolean} opts.onContinue - Load the latest save; return true on success
 * @param {() => void} opts.onLoadFile - Open the .json import picker
 * @param {(lang: string) => void} opts.onLangChange - Switch the game language
 */
export function mountTitleScreen(opts) {
    const { root, engine, i18n } = opts;
    const $ = (id) => root.querySelector(`#${id}`);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const st = (key) => i18n.t(`title.${key}`);
    const presetName = (id) => {
        const v = i18n.t(`preset.${id}`);
        return v && v !== `preset.${id}` ? v : (WORLD_PRESETS.find((p) => p.id === id)?.label ?? id);
    };

    // ------------------------------------------------------------ state
    let act = 'title';
    let active = true;
    let transitioning = false;
    let menuIndex = 0;
    let worldIndex = 0;
    let worldSeed = Math.floor(Math.random() * 999999) + 1;
    let lastShot = null;

    // ------------------------------------------------------------ backdrop
    const backdrop = new CinematicBackdrop(engine, {
        cover: $('bgCover'),
        reducedMotion,
        onShot: (shot) => {
            lastShot = shot;
            $('todTint').dataset.tod = shot.tod;
            renderCaption(true);
        },
    });
    const sfx = (name) => { try { engine.audio[name]?.(); } catch { /* audio not unlocked yet */ } };

    function renderCaption(animate = false) {
        if (!lastShot) return;
        const where = lastShot.kind === 'village' && lastShot.name
            ? st('shot.village').replace('{name}', lastShot.name)
            : st(`shot.${lastShot.kind === 'village' ? 'overview' : lastShot.kind}`);
        const el = $('shotCaption');
        el.textContent = `${where} · ${st(`tod.${lastShot.tod}`)}`;
        if (animate) replay(el, 'is-swap');
    }

    // ------------------------------------------------------------ Vitruvian ticks
    {
        const g = root.querySelector('.vit-ticks');
        const ns = 'http://www.w3.org/2000/svg';
        for (let i = 0; i < 120; i++) {
            const a = (i / 120) * Math.PI * 2;
            const len = i % 10 === 0 ? 16 : i % 5 === 0 ? 10 : 5;
            const line = document.createElementNS(ns, 'line');
            line.setAttribute('x1', Math.cos(a) * 270);
            line.setAttribute('y1', Math.sin(a) * 270);
            line.setAttribute('x2', Math.cos(a) * (270 - len));
            line.setAttribute('y2', Math.sin(a) * (270 - len));
            g.appendChild(line);
        }
    }

    // ------------------------------------------------------------ gold motes
    let motesRaf = 0;
    const fxCanvas = $('fxCanvas');
    const fxCtx = fxCanvas.getContext('2d');
    const resizeFx = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        fxCanvas.width = Math.floor(innerWidth * dpr);
        fxCanvas.height = Math.floor(innerHeight * dpr);
        fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resizeFx();
    addEventListener('resize', resizeFx);
    const motes = Array.from({ length: reducedMotion ? 0 : 54 }, (_, i) => ({
        ember: i < 14,
        x: Math.random() * innerWidth,
        y: Math.random() * innerHeight,
        r: 0.8 + Math.random() * 2.2,
        vx: -6 + Math.random() * 12,
        vy: -(6 + Math.random() * 22),
        ph: Math.random() * 6.28,
        a: 0.25 + Math.random() * 0.55,
    }));
    let motesLast = performance.now();
    const tickMotes = (now) => {
        const dt = Math.min(0.05, (now - motesLast) / 1000);
        motesLast = now;
        fxCtx.clearRect(0, 0, innerWidth, innerHeight);
        for (const p of motes) {
            p.ph += dt * 1.8;
            p.x += (p.vx + Math.sin(p.ph) * 10) * dt;
            p.y += p.vy * dt;
            if (p.y < -10) { p.y = innerHeight + 10; p.x = Math.random() * innerWidth; }
            const a = p.a * (0.6 + 0.4 * Math.sin(p.ph * 2.3));
            fxCtx.fillStyle = p.ember ? `rgba(255,120,60,${(a * 0.3).toFixed(3)})` : `rgba(255,222,140,${(a * 0.25).toFixed(3)})`;
            fxCtx.beginPath(); fxCtx.arc(p.x, p.y, p.r * 2.4, 0, 6.283); fxCtx.fill();
            fxCtx.fillStyle = p.ember ? `rgba(255,200,120,${a.toFixed(3)})` : `rgba(255,246,210,${a.toFixed(3)})`;
            fxCtx.beginPath(); fxCtx.arc(p.x, p.y, p.r, 0, 6.283); fxCtx.fill();
        }
        motesRaf = requestAnimationFrame(tickMotes);
    };
    motesRaf = requestAnimationFrame(tickMotes);

    // ------------------------------------------------------------ texts
    const menuItems = [...root.querySelectorAll('.menu-item')];
    menuItems.forEach((el, i) => el.parentElement.style.setProperty('--i', i));

    function refreshTexts() {
        root.querySelectorAll('[data-t]').forEach((el) => { el.textContent = st(el.dataset.t); });
        $('langSub').textContent = LANGS.map((l) => (l === i18n.lang ? `▸ ${LANG_NAMES[l]}` : LANG_NAMES[l])).join(' · ');
        $('actName').textContent = st(ACTS[act].key);
        $('btnReroll').title = st('reroll');
        $('footHint').textContent = act === 'menu' ? st('hintMenu') : act === 'worlds' ? st('worldsHint') : '';
        menuItems.find((m) => m.dataset.action === 'continue').classList.toggle('is-disabled', !opts.hasSave());
        renderCartouche(false);
        renderCaption();
        cards.forEach((c, i) => { c.querySelector('.w-card-name').textContent = presetName(WORLD_PRESETS[i].id); });
        $('wbName').textContent = presetName(WORLD_PRESETS[worldIndex].id);
    }

    // ------------------------------------------------------------ act transitions
    function goTo(next) {
        if (transitioning || next === act || !active) return;
        transitioning = true;
        const wipe = $('wipe');
        replay(wipe, 'is-playing');
        const half = reducedMotion ? 220 : 480;
        setTimeout(() => {
            act = next;
            root.dataset.act = next;
            for (const [key, def] of Object.entries(ACTS)) {
                const el = $(def.el);
                if (key === next) replay(el, 'is-in');
                else el.classList.remove('is-in');
            }
            $('actNumeral').textContent = ACTS[next].num;
            replay($('actNumeral'), 'is-swap');
            replay($('actName'), 'is-swap');
            refreshTexts();
            if (next === 'menu') focusMenu(menuIndex, false);
            if (next === 'worlds') { setWorld(worldIndex, true); ensureThumbs(); }
        }, half);
        setTimeout(() => {
            wipe.classList.remove('is-playing');
            transitioning = false;
        }, half * 2 + 60);
    }

    function toast(msg) {
        const t = $('titleToast');
        t.textContent = msg;
        t.classList.add('is-on');
        clearTimeout(toast._t);
        toast._t = setTimeout(() => t.classList.remove('is-on'), 2600);
    }

    // ------------------------------------------------------------ Act II: menu
    function renderCartouche(animate) {
        const action = menuItems[menuIndex].dataset.action;
        $('cartNumeral').textContent = ROMAN[menuIndex];
        $('cartTitle').textContent = st(`menu.${action}`);
        $('cartBody').textContent = action === 'credits' ? st('credits')
            : action === 'lang' ? $('langSub').textContent
            : action === 'continue' && !opts.hasSave() ? st('toastNoSave')
            : st(`menu.${action}.sub`);
        if (animate) replay($('menuCartouche'), 'is-swap');
    }

    function focusMenu(i, withSound = true) {
        menuIndex = (i + menuItems.length) % menuItems.length;
        menuItems.forEach((m, k) => m.classList.toggle('is-focus', k === menuIndex));
        menuItems[menuIndex].focus({ preventScroll: true });
        renderCartouche(true);
        if (withSound) sfx('playClick');
    }

    function activateMenu(i = menuIndex) {
        const item = menuItems[i];
        replay(item, 'is-press');
        const action = item.dataset.action;
        sfx('playPresetSelect');
        if (action === 'new') goTo('worlds');
        else if (action === 'continue') {
            if (!opts.hasSave()) toast(st('toastNoSave'));
            else if (opts.onContinue()) exit();
        } else if (action === 'load') opts.onLoadFile();
        else if (action === 'lang') opts.onLangChange(LANGS[(LANGS.indexOf(i18n.lang) + 1) % LANGS.length]);
        else if (action === 'credits') renderCartouche(true);
    }

    menuItems.forEach((m, i) => {
        m.addEventListener('mouseenter', () => { if (i !== menuIndex) focusMenu(i); });
        m.addEventListener('click', () => { focusMenu(i, false); activateMenu(i); });
    });

    // ------------------------------------------------------------ Act III: worlds
    const deck = $('worldsDeck');
    const cards = WORLD_PRESETS.map((p, i) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'w-card';
        card.setAttribute('role', 'option');
        card.innerHTML = `
            <span class="w-card-num"><span>${ROMAN[i]}</span><span class="w-card-icon">${PRESET_ICONS[p.id] ?? '🌍'}</span></span>
            <canvas class="w-card-map" width="60" height="60"></canvas>
            <span class="w-card-name"></span>`;
        card.addEventListener('click', () => {
            if (i === worldIndex) genesis();
            else setWorld(i);
        });
        deck.appendChild(card);
        return card;
    });

    let swapTimer = 0;
    function setWorld(i, immediate = false) {
        const prev = worldIndex;
        worldIndex = Math.max(0, Math.min(cards.length - 1, i));
        cards.forEach((c, k) => {
            const off = k - worldIndex;
            c.style.setProperty('--off', off);
            c.style.setProperty('--abs', Math.abs(off));
            c.style.zIndex = String(40 - Math.abs(off));
            c.classList.toggle('is-active', off === 0);
            c.classList.toggle('is-hidden', Math.abs(off) > 4);
            c.setAttribute('aria-selected', off === 0 ? 'true' : 'false');
        });
        $('wbName').textContent = presetName(WORLD_PRESETS[worldIndex].id);
        $('wbSeed').textContent = `#${worldSeed}`;
        if (prev !== worldIndex) { replay($('wbName'), 'is-swap'); sfx('playClick'); }
        clearTimeout(swapTimer);
        swapTimer = setTimeout(() => backdrop.loadWorld(WORLD_PRESETS[worldIndex].id, worldSeed), immediate ? 0 : 320);
    }

    // Thumbnails come from a separate World so the live backdrop is untouched.
    let thumbWorld = null;
    let thumbSeed = null;
    let thumbQueue = [];
    function drawThumb(i) {
        thumbWorld ??= new World(120, 120, 16);
        thumbWorld.generate(WORLD_PRESETS[i].id, worldSeed);
        const canvas = cards[i].querySelector('canvas');
        const ctx = canvas.getContext('2d', { alpha: false });
        const n = canvas.width;
        const s = thumbWorld.width / n;
        for (let y = 0; y < n; y++) {
            const row = thumbWorld.tiles[Math.floor(y * s)];
            for (let x = 0; x < n; x++) {
                ctx.fillStyle = PALETTE[row[Math.floor(x * s)].type] || '#132a38';
                ctx.fillRect(x, y, 1, 1);
            }
        }
    }
    function ensureThumbs() {
        if (thumbSeed === worldSeed) return;
        thumbSeed = worldSeed;
        // Draw outward from the selected card so the visible ones appear first.
        thumbQueue = cards.map((_, i) => i).sort((a, b) => Math.abs(a - worldIndex) - Math.abs(b - worldIndex));
        const pump = () => {
            const i = thumbQueue.shift();
            if (i === undefined || !active) return;
            drawThumb(i);
            setTimeout(pump, 16);
        };
        pump();
    }

    function reroll() {
        worldSeed = Math.floor(Math.random() * 999999) + 1;
        sfx('playRerollDice');
        setWorld(worldIndex, true);
        ensureThumbs();
    }

    function genesis() {
        if (!active) return;
        clearTimeout(swapTimer);
        sfx('playVillageFounded');
        replay($('titlePortal'), 'is-playing');
        const preset = WORLD_PRESETS[worldIndex].id;
        const seed = worldSeed;
        exit();
        opts.onGenesis(preset, seed);
    }

    $('btnReroll').addEventListener('click', reroll);
    $('btnBack').addEventListener('click', () => goTo('menu'));
    $('btnGenesis').addEventListener('click', genesis);
    deck.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return;
        const now = performance.now();
        if (now - (deck._lastWheel || 0) < 140) return;
        deck._lastWheel = now;
        setWorld(worldIndex + Math.sign(e.deltaY || e.deltaX));
    }, { passive: false });

    // ------------------------------------------------------------ input
    $('actTitle').addEventListener('click', () => { if (act === 'title') goTo('menu'); });

    const setHudInert = (inert) => {
        document.body.classList.toggle('is-title-active', inert);
        for (const el of document.body.children) {
            if (el === root || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
            if (inert) el.setAttribute('inert', '');
            else el.removeAttribute('inert');
        }
    };

    const titleFocusables = () => {
        const scope = [root.querySelector('.tp-topbar'), $(ACTS[act].el)].filter(Boolean);
        const list = [];
        for (const s of scope) {
            for (const el of s.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])')) {
                if (el.offsetParent !== null && !el.classList.contains('is-hidden')) list.push(el);
            }
        }
        return list;
    };

    const onKeyDown = (e) => {
        if (!active || transitioning) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        const k = e.key;
        if (k === 'Tab') {
            const list = titleFocusables();
            if (list.length > 0) {
                e.preventDefault();
                const idx = list.indexOf(document.activeElement);
                const next = e.shiftKey
                    ? (idx <= 0 ? list.length - 1 : idx - 1)
                    : (idx < 0 || idx === list.length - 1 ? 0 : idx + 1);
                list[next].focus();
            }
            return;
        }
        if (act === 'title') {
            if (k === 'Shift') return;
            e.preventDefault();
            goTo('menu');
        } else if (act === 'menu') {
            if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); focusMenu(menuIndex + 1); }
            else if (k === 'ArrowUp' || k === 'w' || k === 'W') { e.preventDefault(); focusMenu(menuIndex - 1); }
            else if (k === 'Enter' || k === ' ') { e.preventDefault(); activateMenu(); }
            else if (k === 'Escape' || k === 'Backspace') goTo('title');
        } else if (act === 'worlds') {
            if (k === 'ArrowRight' || k === 'd' || k === 'D') { e.preventDefault(); setWorld(worldIndex + 1); }
            else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { e.preventDefault(); setWorld(worldIndex - 1); }
            else if (k === 'r' || k === 'R') reroll();
            else if (k === 'Enter') { e.preventDefault(); genesis(); }
            else if (k === 'Escape' || k === 'Backspace') goTo('menu');
        }
    };
    addEventListener('keydown', onKeyDown);

    // ------------------------------------------------------------ exit
    /** Dissolve the title screen and hand the world back to the player. */
    function exit() {
        if (!active) return;
        active = false;
        setHudInert(false);
        clearTimeout(swapTimer);
        backdrop.detach();
        removeEventListener('keydown', onKeyDown);
        root.classList.add('is-entering');
        setTimeout(() => {
            root.classList.add('is-done');
            root.classList.remove('is-entering');
            cancelAnimationFrame(motesRaf);
            removeEventListener('resize', resizeFx);
            thumbWorld = null;
        }, 1100);
    }

    // ------------------------------------------------------------ boot
    root.classList.add('is-booting');
    setHudInert(true);
    refreshTexts();
    setWorld(0);
    clearTimeout(swapTimer); // keep the starter world until Act III is opened
    $('actTitle').classList.add('is-in');
    requestAnimationFrame(() => {
        setTimeout(() => {
            backdrop.attach();
            root.classList.remove('is-booting');
        }, 60);
    });

    return {
        refreshTexts,
        exit,
        isActive: () => active,
    };
}
