/**
 * Background renderer for the SFX bank (module Worker, started by js/sfxCache.js).
 *
 * In:  { type: 'jobs', jobs: [[id, variant], ...] }   appended to the queue
 *      { type: 'urgent', id, variant }                 moved to the front
 * Out: { type: 'cue', id, variant, sr, data (transferred Float32Array), ms }
 *      { type: 'error', id, variant, message }
 * Jobs run one per task so urgent requests can overtake the warm-up queue.
 */

import { renderCue, SFX_CUES } from './sfxBank.js';

const queue = [];
const done = new Set();
let scheduled = false;

function schedule() {
    if (scheduled || queue.length === 0) return;
    scheduled = true;
    setTimeout(step, 0);
}

function step() {
    scheduled = false;
    const job = queue.shift();
    if (job) {
        const [id, variant] = job;
        const key = `${id}#${variant}`;
        if (!done.has(key) && SFX_CUES[id]) {
            done.add(key);
            try {
                const t0 = performance.now();
                const data = renderCue(id, variant);
                const ms = performance.now() - t0;
                self.postMessage({ type: 'cue', id, variant, sr: SFX_CUES[id].rate, data, ms }, [data.buffer]);
            } catch (err) {
                self.postMessage({ type: 'error', id, variant, message: String(err?.message ?? err) });
            }
        }
    }
    schedule();
}

self.onmessage = (e) => {
    const m = e.data;
    if (m?.type === 'jobs') {
        for (const j of m.jobs) queue.push(j);
    } else if (m?.type === 'urgent') {
        queue.unshift([m.id, m.variant]);
    }
    schedule();
};
