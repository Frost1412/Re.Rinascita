/**
 * Rendered-SFX cache for the AudioEngine: one AudioBuffer per cue variant of the SFX bank
 * (js/sfxBank.js), filled in the background once the AudioContext exists.
 *
 * - Warm-up runs in a module Worker (js/sfxWorker.js): the main thread only wraps finished samples
 *   in AudioBuffers (well under a millisecond each). Variant 0 of every cue comes first, most
 *   frequent cues first, then the remaining variants.
 * - If the Worker cannot start (file://, old browser), warm-up falls back to idle-time slices on
 *   the main thread that only take a job whose estimated cost fits the idle time left, and a cue
 *   needed before it is warm is rendered on the spot.
 * - pick(id) returns a ready variant at random, never the one played last for that cue.
 */

import { SFX_CUES, WARM_ORDER, renderCue } from './sfxBank.js';

const key = (id, v) => `${id}#${v}`;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Main-thread idle slices never start a job estimated above this (ms). */
const IDLE_SLICE_MS = 4;

export class SfxCache {
    constructor() {
        this.ctx = null;
        this.mode = 'off'; // 'worker' | 'idle' | 'off'
        this.worker = null;
        this.buffers = new Map(); // id → (AudioBuffer | undefined)[]
        this.last = new Map(); // id → variant played last
        this.requested = new Set(); // keys asked from the worker
        this.urgent = new Set(); // cues already asked for urgently
        this.idleQueue = [];
        this._msPerSample = 0.0004; // running estimate for the idle fallback
        this._total = 0;
        this.stats = {
            startedAt: 0, warmMs: 0, ready: 0, total: 0, bytes: 0,
            worker: 0, workerMs: 0, workerMaxMs: 0,
            mainMs: 0, mainMaxMs: 0, // main-thread time: buffer wrapping + idle / on-demand renders
            sync: 0, idle: 0, misses: 0,
        };
    }

    /** Starts warming every non-lazy cue variant into AudioBuffers for ctx (once). */
    start(ctx) {
        if (this.ctx || !ctx) return;
        this.ctx = ctx;
        this.stats.startedAt = now();
        const jobs = [];
        for (const id of WARM_ORDER) jobs.push([id, 0]);
        for (const id of WARM_ORDER) for (let v = 1; v < SFX_CUES[id].variants; v++) jobs.push([id, v]);
        this._total = jobs.length;
        this.stats.total = jobs.length;
        if (!this._startWorker(jobs)) this._startIdle(jobs);
    }

    _startWorker(jobs) {
        if (typeof Worker === 'undefined') return false;
        try {
            const w = new Worker(new URL('./sfxWorker.js', import.meta.url), { type: 'module' });
            w.onmessage = (e) => this._onWorker(e.data);
            w.onerror = (e) => {
                e?.preventDefault?.();
                this._workerFailed();
            };
            for (const [id, v] of jobs) this.requested.add(key(id, v));
            w.postMessage({ type: 'jobs', jobs });
            this.worker = w;
            this.mode = 'worker';
            return true;
        } catch {
            return false;
        }
    }

    /** The worker module could not load or crashed: render the rest on the main thread instead. */
    _workerFailed() {
        if (this.mode !== 'worker') return;
        this.worker?.terminate?.();
        this.worker = null;
        const rest = [];
        for (const id of WARM_ORDER) {
            for (let v = 0; v < SFX_CUES[id].variants; v++) if (!this._get(id, v)) rest.push([id, v]);
        }
        this.requested.clear();
        this._startIdle(rest);
    }

    _onWorker(m) {
        if (!m) return;
        if (m.type === 'cue') {
            const s = this.stats;
            s.worker++;
            s.workerMs += m.ms;
            s.workerMaxMs = Math.max(s.workerMaxMs, m.ms);
            this._store(m.id, m.variant, m.data, m.sr);
        } else if (m.type === 'error') {
            this.requested.delete(key(m.id, m.variant));
        }
    }

    _get(id, v) {
        return this.buffers.get(id)?.[v];
    }

    /** Wraps rendered samples in an AudioBuffer. */
    _store(id, v, data, sr) {
        if (!this.ctx || !SFX_CUES[id] || this._get(id, v)) return this._get(id, v);
        const t0 = now();
        let arr = this.buffers.get(id);
        if (!arr) {
            arr = new Array(SFX_CUES[id].variants);
            this.buffers.set(id, arr);
        }
        const buf = this.ctx.createBuffer(1, data.length, sr);
        if (buf.copyToChannel) buf.copyToChannel(data, 0);
        else buf.getChannelData(0).set(data);
        arr[v] = buf;
        this.requested.delete(key(id, v));
        const s = this.stats;
        s.bytes += data.length * 4;
        s.ready++;
        if (s.ready >= this._total && !s.warmMs) s.warmMs = now() - s.startedAt;
        this._main(now() - t0);
        return buf;
    }

    _main(ms) {
        this.stats.mainMs += ms;
        this.stats.mainMaxMs = Math.max(this.stats.mainMaxMs, ms);
    }

    /** True when the cue can play now (a variant is ready, or it can be rendered on the spot). */
    ready(id) {
        if (!SFX_CUES[id] || !this.ctx) return false;
        const arr = this.buffers.get(id);
        if (arr) for (let k = 0; k < arr.length; k++) if (arr[k]) return true;
        return this.mode !== 'worker';
    }

    /** Asks the worker for every variant of a cue it was not asked for yet, variant 0 urgently. */
    want(id) {
        const info = SFX_CUES[id];
        if (!info || this.mode !== 'worker' || !this.worker) return;
        if (!this._get(id, 0) && !this.urgent.has(id)) {
            this.urgent.add(id);
            this.stats.misses++;
            this.requested.add(key(id, 0));
            this.worker.postMessage({ type: 'urgent', id, variant: 0 }); // overtakes the warm-up queue
        }
        const rest = [];
        for (let v = 1; v < info.variants; v++) {
            const k = key(id, v);
            if (this.requested.has(k) || this._get(id, v)) continue;
            this.requested.add(k);
            rest.push([id, v]);
        }
        if (rest.length) this.worker.postMessage({ type: 'jobs', jobs: rest });
    }

    /**
     * A buffer for the cue: a random ready variant other than the last one played. With nothing
     * ready (only outside worker mode) the variant is rendered now on the main thread.
     */
    pick(id) {
        const info = SFX_CUES[id];
        if (!info || !this.ctx) return null;
        const arr = this.buffers.get(id);
        const last = this.last.get(id) ?? -1;
        let choice = -1;
        if (arr) {
            let count = 0;
            for (let k = 0; k < arr.length; k++) {
                if (!arr[k] || k === last) continue;
                count++;
                if (Math.random() * count < 1) choice = k; // reservoir pick
            }
            if (choice < 0 && last >= 0 && arr[last]) choice = last;
        }
        if (choice < 0) {
            if (this.mode === 'worker') {
                this.want(id);
                return null;
            }
            choice = Math.floor(Math.random() * info.variants);
            this._renderNow(id, choice, 'sync');
        } else if (this.mode === 'worker' && arr.length > 1 && !this.urgent.has(id)) {
            // a lazy cue played for the first time: fetch its other variants too
            for (let k = 0; k < arr.length; k++) {
                if (!arr[k] && !this.requested.has(key(id, k))) {
                    this.want(id);
                    break;
                }
            }
        }
        this.last.set(id, choice);
        return this._get(id, choice) ?? null;
    }

    _renderNow(id, v, kind) {
        const t0 = now();
        const data = renderCue(id, v);
        const ms = now() - t0;
        const info = SFX_CUES[id];
        this._msPerSample = 0.8 * this._msPerSample + 0.2 * (ms / Math.max(1, data.length));
        this.stats[kind]++;
        this._main(ms);
        return this._store(id, v, data, info.rate);
    }

    _startIdle(jobs) {
        this.mode = 'idle';
        this.idleQueue = jobs.slice();
        this._scheduleIdle();
    }

    _scheduleIdle() {
        if (!this.idleQueue.length) return;
        const ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : null;
        if (ric) ric((d) => this._idle(d), { timeout: 1000 });
        else setTimeout(() => this._idle(null), 30);
    }

    /**
     * Renders queued jobs while their estimated cost fits the idle time. Jobs too big for the gaps
     * between frames wait for a fully idle period (about 50 ms with nothing scheduled), which may take
     * one job of any size, or render on first use.
     */
    _idle(deadline) {
        const free = deadline ? deadline.timeRemaining() : 0;
        let budget = deadline ? Math.min(free, 40) : IDLE_SLICE_MS;
        let anySize = free >= 45;
        let skipped = 0;
        while (this.idleQueue.length && skipped < this.idleQueue.length) {
            const [id, v] = this.idleQueue[0];
            if (this._get(id, v)) {
                this.idleQueue.shift();
                continue;
            }
            const info = SFX_CUES[id];
            const est = this._msPerSample * info.dur * info.rate;
            if (est > budget && !anySize) {
                this.idleQueue.push(this.idleQueue.shift()); // try it in a longer idle period
                skipped++;
                continue;
            }
            const t0 = now();
            this._renderNow(id, v, 'idle');
            this.idleQueue.shift();
            anySize = false;
            budget -= now() - t0;
            if (!deadline || budget < 1) break;
        }
        // Without requestIdleCallback every slice is the same size: what does not fit now never will.
        // Leave it to pick(), which renders on first use, instead of polling forever.
        if (!deadline && skipped > 0 && skipped >= this.idleQueue.length) this.idleQueue.length = 0;
        this._scheduleIdle();
    }
}
