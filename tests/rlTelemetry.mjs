// revo_v29 Task 5: Cognitive Telemetry data, canvas badges and their VI/EN/IT strings.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { DICTIONARY } from '../js/i18n.js';
import { MacroAction, MACRO_ACTION_IDS, RL_SOURCES, createCulturalBrain, createEntityBrain, rlBadgeFor, rlTelemetry } from '../js/rlBrain.js';

const LANGS = ['vi', 'en', 'it'];
const RL_LABELS = ['rl.title', 'rl.mind', 'rl.vision', 'rl.action', 'rl.source', 'rl.share', 'rl.lessons', 'rl.mastery', 'rl.defiance', 'rl.decisions', 'rl.none', 'rl.insight.lesson', 'rl.insight.self'];

export default function register(test) {
    test('RL telemetry: every label, action and source has VI/EN/IT text', () => {
        const keys = [...RL_LABELS, ...MACRO_ACTION_IDS.map((id) => `rl.act.${id}`), ...RL_SOURCES.map((s) => `rl.src.${s}`)];
        assert.equal(keys.length, RL_LABELS.length + 9 + 4);
        for (const lang of LANGS) {
            for (const k of keys) {
                const v = DICTIONARY[lang][k];
                assert.ok(typeof v === 'string' && v.trim().length > 0, `${lang}: ${k}`);
            }
        }
        // Distinct translations, not copies of English
        assert.notEqual(DICTIONARY.vi['rl.title'], DICTIONARY.en['rl.title']);
        assert.notEqual(DICTIONARY.it['rl.title'], DICTIONARY.en['rl.title']);
    });

    test('RL telemetry: rlBadgeFor returns lesson, self or null', () => {
        assert.equal(rlBadgeFor(null), null);
        assert.equal(rlBadgeFor({ rl: null }), null);
        const e = { rl: createEntityBrain() };
        assert.equal(rlBadgeFor(e), null);
        e.rl.insightFlash = 1.2;
        e.rl.insightType = 'lesson';
        assert.equal(rlBadgeFor(e), 'lesson');
        e.rl.insightFlash = 0;
        e.rl.action = MacroAction.SELF_PURSUIT;
        e.rl.lastSource = 'self_will';
        assert.equal(rlBadgeFor(e), 'self');
        e.rl.action = MacroAction.FORAGE_SAFE;
        assert.equal(rlBadgeFor(e), null, 'self-will on an ordinary action shows no star');
        e.rl.action = MacroAction.SELF_PURSUIT;
        e.rl.insightFlash = 2;
        assert.equal(rlBadgeFor(e), 'lesson', 'a fresh lesson outranks the star');
    });

    test('RL telemetry: rlTelemetry summarises the era mind, the choice and the village culture', () => {
        const village = { techLevel: 3, rlCulture: createCulturalBrain('human') };
        village.rlCulture.lessonsLearned = 2;
        village.rlCulture.defianceCount = 1;
        village.rlCulture.avgMastery = 0.125;
        const e = { rl: createEntityBrain() };
        let t = rlTelemetry(e, village);
        assert.equal(t.era, 3);
        assert.equal(t.epsilon, 0.24);
        assert.equal(t.vision, 6.5);
        assert.equal(t.actionId, null, 'no decision yet');
        assert.equal(t.share, 0.6, 'unset share shows the era inheritance');
        assert.equal(t.lessons, 2);
        assert.equal(t.defiance, 1);
        assert.equal(t.mastery, 0.125);
        e.rl.action = MacroAction.BUILD_INFRA;
        e.rl.lastSource = 'culture';
        e.rl.cultureShare = 0.3;
        e.rl.decisions = 7;
        t = rlTelemetry(e, village);
        assert.equal(t.actionId, 'build_infra');
        assert.equal(t.source, 'culture');
        assert.equal(t.share, 0.3);
        assert.equal(t.decisions, 7);
        assert.equal(rlTelemetry({ rl: null }, village), null);
        assert.equal(rlTelemetry(e, null).lessons, 0, 'a villageless citizen still reports');
    });
}
