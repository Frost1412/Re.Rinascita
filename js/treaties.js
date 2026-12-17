/**
 * Treaties between kingdoms (civ-intel Task 5), mixed into AISystem (see the end of simulationAI.js) so
 * every method here runs with `this` = the AISystem. Every treaty lives in `ai.treaties` (keyed by
 * treatyKey(kA, kB, type): a pair may hold several types at once) as { type, since, until, terms }:
 * - truce (Task 3): a peace, white or with terms, that bars war until it runs out;
 * - nap, non-aggression pact (second era on): neither side may march on the other;
 * - alliance, defensive (third era on): an ally attacked by a war of interest calls the other to arms;
 * - marriage, royal (fourth era on): each realm sends a noble to the other's court; a married-in noble
 *   has a dynastic claim on the succession there;
 * - vassal, vassalage (fifth era on): a much weaker realm swears fealty, pays a yearly tribute from its
 *   treasury, may not declare war, and its overlord defends it; it rises for independence when the
 *   overlord grows weak or is at war.
 * Proposals are weighed at the diplomacy cadence (one score function per decision, each taking a `bias`
 * term) from trust, the power ratio, shared enemies, doctrine and government. Every treaty but a truce
 * bars war unless broken: a betrayal costs the traitor trust with every realm and stability at home.
 */
import { governmentOf, successionScore } from './statecraft.js';
import { treatyKey, treatyKingdoms } from './village.js';
import { simRandom } from './simContext.js';
import { TICKS_PER_YEAR } from './world.js?v=32.0';

/** Treaty types a realm can propose, and the era (of both sides; the overlord's for a vassalage) they need. */
export const TREATY_ERA = Object.freeze({ nap: 2, alliance: 3, marriage: 4, vassal: 5 });
/** How long each type runs (ticks) before it expires or is renewed (a marriage lasts while a spouse lives). */
export const TREATY_TICKS = Object.freeze({ nap: 2400, alliance: 3600, marriage: 6000, vassal: 4800 });
/** Types that bar war between the two realms (a truce cannot be broken; the others can be betrayed). */
export const BINDING_TYPES = Object.freeze(['truce', 'nap', 'alliance', 'marriage', 'vassal']);
/** Treaties with an aggressor that keep a realm from answering a call to arms (a NAP gives way). */
const CALL_BINDING_TYPES = Object.freeze(['truce', 'alliance', 'marriage', 'vassal']);
/** Order a kingdom pair's envoys look at the treaty types in (the first one wanted is proposed). */
const PROPOSAL_ORDER = Object.freeze(['vassal', 'alliance', 'marriage', 'nap']);
/** Payload mark of each type in the log. */
export const TREATY_MARK = Object.freeze({ truce: '☮', nap: '🕊', alliance: '🛡', marriage: '💍', vassal: '👑' });
/** Event logged when a proposal of each type is accepted. */
export const TREATY_ACCEPT_EVENT = Object.freeze({
    nap: 'event.treatyNap', alliance: 'event.treatyAlliance', marriage: 'event.royalMarriage', vassal: 'event.vassalOath',
});

/** Odds that a kingdom pair's envoys bring a treaty proposal in a diplomacy pass. */
export const PROPOSAL_ODDS = 0.3;
/** An alliance or a marriage needs at least this much trust; an alliance whose trust falls below ALLIANCE_KEEP_TRUST lapses. */
export const ALLIANCE_MIN_TRUST = 25;
export const ALLIANCE_KEEP_TRUST = -10;
/** A NAP is not signed with a realm trusted less than this. */
export const NAP_MIN_TRUST = -40;
/** An overlord is at least this many times as strong as its vassal (as each side sees it). */
export const VASSAL_POWER_RATIO = 2.5;
/** A vassal whose overlord is less than this many times as strong sees it as weak. */
export const VASSAL_WEAK_RATIO = 1.5;
/** Above this many times the vassal's strength an overlord is not weakening (each step beyond holds it better). */
export const VASSAL_RISE_RATIO = 2;
/** Weight of an overlord's war elsewhere in a vassal's wish to rise (+0.2 when it is losing that war). */
export const INDEPENDENCE_BUSY = 0.65;
/** Share of each vassal town's treasury paid to the overlord every year. */
export const VASSAL_TRIBUTE_SHARE = 0.25;
/** Odds a vassal that wants its freedom rises in a given pass. */
export const INDEPENDENCE_ODDS = 0.5;
/**
 * How each treaty decision reads the council's learned value of war (fifth era on, council.js): its
 * bias term is this sign x _councilWarBias. A realm whose wars cost it wants pacts and fealty more and
 * breaks or rises less; one whose wars paid off the other way round. An overlord's wish is unmoved.
 */
export const TREATY_WAR_BIAS = Object.freeze({ nap: -1, alliance: -0.5, marriage: -0.5, vassal: -1, overlord: 0, independence: 1, betrayal: 1 });
/** A realm smaller than this cannot answer a call to arms. */
export const CALL_MIN_POP = 6;
/** Trust each other realm loses in a traitor; trust the betrayed loses on top of the war's own drop. */
export const REPUTATION_TRUST = 15;
export const BETRAYAL_TRUST = 40;
/** Stability every town of the traitor's realm loses. */
export const BETRAYAL_STABILITY = 8;
/** Odds a realm that weighs a betrayal worth it goes through with it. */
export const BETRAYAL_ODDS = 0.25;
/** Trust a marriage and a crowned claimant bring both sides. */
export const MARRIAGE_TRUST = 25;
export const CLAIM_TRUST = 20;

/** How much each doctrine likes each type (added to the score). */
const DOCTRINE_TASTE = Object.freeze({
    diplomatic: Object.freeze({ nap: 0.3, alliance: 0.2, marriage: 0.2, overlord: 0.1, vassal: 0.15, independence: -0.2, betrayal: -0.6 }),
    expansionist: Object.freeze({ nap: 0, alliance: 0.05, marriage: 0.05, overlord: 0.25, vassal: 0, independence: 0, betrayal: 0.1 }),
    blood_hegemon: Object.freeze({ nap: -0.45, alliance: -0.25, marriage: -0.1, overlord: 0.35, vassal: -0.5, independence: 0.2, betrayal: 0.4 }),
});
/** Government lean: councils and republics keep their word, warlords and absolute rulers less so. */
function governmentTaste(government, kind) {
    const g = governmentOf(government);
    const steady = g.succession === 'elected' || g.succession === 'conclave' || g.succession === 'seniority' || government === 'guild_republic';
    const harsh = g.succession === 'might' || government === 'absolute_monarchy';
    switch (kind) {
        case 'nap':
        case 'alliance': return steady ? 0.12 : harsh ? -0.12 : 0;
        case 'marriage': return g.blood > 0 ? g.blood / 25 : -1; // a realm without dynasties has no one to marry off
        case 'overlord': return harsh ? 0.1 : 0;
        case 'vassal': return harsh ? -0.15 : 0;
        case 'betrayal': return harsh ? 0.1 : steady ? -0.2 : 0;
        default: return 0;
    }
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const eraOf = (v) => clamp(Math.round(v?.techLevel ?? 1), 1, 6);
const taste = (v, kind) => (DOCTRINE_TASTE[v.doctrine] ?? DOCTRINE_TASTE.expansionist)[kind] ?? 0;

export const TreatyMethods = {
    /** The live treaty of `type` between kingdoms kA and kB, or null. */
    _treaty(kA, kB, type) {
        if (kA === kB) return null;
        const t = this.treaties.get(treatyKey(kA, kB, type));
        return t && t.until > this.aiTick ? t : null;
    },

    /** The first live treaty between kA and kB that bars war between them (BINDING_TYPES order), or null. */
    _bindingTreaty(kA, kB, types = BINDING_TYPES) {
        for (const type of types) {
            const t = this._treaty(kA, kB, type);
            if (t) return t;
        }
        return null;
    },

    /** Live treaties of kingdom k: [{ key, t, other }]. */
    _treatiesOf(k) {
        const out = [];
        for (const [key, t] of this.treaties) {
            if (t.until <= this.aiTick) continue;
            const [a, b] = treatyKingdoms(key);
            if (a === k || b === k) out.push({ key, t, other: a === k ? b : a });
        }
        return out;
    },

    /** The overlord kingdom of kingdom k, or null when k is free. */
    _overlordOf(k) {
        for (const [key, t] of this.treaties) {
            if (t.type === 'vassal' && t.until > this.aiTick && t.terms?.vassal === k && treatyKingdoms(key).includes(k)) return t.terms.overlord;
        }
        return null;
    },

    /** True when kingdom k holds another realm as its vassal. */
    _hasVassal(k) {
        for (const t of this.treaties.values()) if (t.type === 'vassal' && t.until > this.aiTick && t.terms?.overlord === k) return true;
        return false;
    },

    /**
     * Signs a treaty of `type` between kA and kB for `ticks` (TREATY_TICKS by default). An alliance
     * replaces a NAP, a vassalage replaces both (the overlord's protection covers them).
     */
    _formTreaty(type, kA, kB, terms = null, ticks = TREATY_TICKS[type]) {
        if (kA === kB) return null;
        const supersedes = type === 'alliance' ? ['nap'] : type === 'vassal' ? ['nap', 'alliance'] : [];
        for (const old of supersedes) {
            const key = treatyKey(kA, kB, old);
            if (this.treaties.has(key)) this._endTreaty(key, 'superseded');
        }
        const t = { type, since: this.aiTick, until: this.aiTick + ticks, terms };
        this.treaties.set(treatyKey(kA, kB, type), t);
        return t;
    },

    /** A treaty keeps running for another term (TREATY_TICKS of its type). */
    _renewTreaty(key) {
        const t = this.treaties.get(key);
        if (t) t.until = this.aiTick + (TREATY_TICKS[t.type] ?? 0);
        return t;
    },

    /**
     * Ends treaty `key` for `reason`: expired (ran out; logged for every type but a truce), superseded,
     * betrayal, independence, lapsed (an alliance whose trust is gone), default (unpaid tribute), void.
     */
    _endTreaty(key, reason = 'expired') {
        const t = this.treaties.get(key);
        if (!t) return;
        this.treaties.delete(key);
        if (reason === 'expired' && t.type !== 'truce') {
            const [a, b] = treatyKingdoms(key).map((k) => this._kingdomLead(k));
            if (a && b) this.world.logEvent('☮', 'event.treatyExpired', `${TREATY_MARK[t.type] ?? ''} ${a.kingdomName} ↔ ${b.kingdomName}`, a.centerX, a.centerY);
        }
    },

    /**
     * Kingdom `breakerK` breaks every treaty it holds with `victimK` that bars war (not a truce: those
     * are never broken this way): the betrayed loses BETRAYAL_TRUST in it, every other realm
     * REPUTATION_TRUST, and each of its towns BETRAYAL_STABILITY stability. Returns the treaties broken.
     */
    _breakTreaties(breakerK, victimK) {
        let broken = 0;
        for (const type of BINDING_TYPES) {
            if (type === 'truce') continue;
            const key = treatyKey(breakerK, victimK, type);
            const t = this.treaties.get(key);
            if (!t || t.until <= this.aiTick) continue;
            this._endTreaty(key, 'betrayal');
            broken++;
        }
        if (!broken) return 0;
        this._adjustKingdomTrust(victimK, breakerK, -BETRAYAL_TRUST);
        const seen = new Set([breakerK, victimK]);
        for (const v of this.villages) {
            if (seen.has(v.kingdomId)) continue;
            seen.add(v.kingdomId);
            this._adjustKingdomTrust(v.kingdomId, breakerK, -REPUTATION_TRUST);
        }
        this._townLost(breakerK, BETRAYAL_STABILITY);
        const a = this._kingdomLead(breakerK);
        const b = this._kingdomLead(victimK);
        this.world.logEvent('war', 'event.betrayal', `${a?.kingdomName ?? breakerK} ✕ ${b?.kingdomName ?? victimK}`, b?.centerX, b?.centerY);
        return broken;
    },

    // ================= evaluation =================

    /**
     * What `self` (a kingdom's lead village) knows of `other` for a treaty: trust, power ratio (other's
     * strength as self sees it over self's own), shared enemies (realms both are at war with or hate)
     * and threat (the strongest other realm at war with self or hating it, over self's strength).
     */
    _treatyView(self, other) {
        const kS = self.kingdomId;
        const kO = other.kingdomId;
        const own = Math.max(1e-6, this._kingdomPower(kS));
        const ratio = this._kingdomPower(kO, self) / own;
        const hostile = (k, h) => this._kingdomsAtWar(k, h) || this._kingdomTrust(k, h) <= -25;
        let shared = 0;
        let threat = 0;
        const seen = new Set([kS, kO]);
        for (const v of this.villages) {
            const h = v.kingdomId;
            if (seen.has(h)) continue;
            seen.add(h);
            if (!hostile(kS, h)) continue;
            if (hostile(kO, h)) shared++;
            threat = Math.max(threat, this._kingdomPower(h, self) / own);
        }
        return { trust: this._kingdomTrust(kS, kO), ratio, shared, threat: Math.min(1.5, threat), atWar: this._kingdomsAtWar(kS, kO) };
    },

    /** How much `self` wants a non-aggression pact with `other` (> 0: yes). */
    _napScore(self, other, bias = 0, view = this._treatyView(self, other)) {
        if (view.trust < NAP_MIN_TRUST) return -Infinity;
        return -0.25 + view.trust / 60 + 0.35 * Math.min(2, view.shared) + (view.ratio > 1.2 ? 0.3 : 0) + 0.25 * view.threat +
            taste(self, 'nap') + governmentTaste(self.government, 'nap') + bias;
    },

    /** How much `self` wants a defensive alliance with `other` (> 0: yes); `other` at war drags it in. */
    _allianceScore(self, other, bias = 0, view = this._treatyView(self, other)) {
        if (view.trust < ALLIANCE_MIN_TRUST) return -Infinity;
        return -0.55 + (view.trust - ALLIANCE_MIN_TRUST) / 100 + 0.35 * Math.min(2, view.shared) + 0.4 * view.threat +
            (other.isAtWar() ? -0.2 : 0) + taste(self, 'alliance') + governmentTaste(self.government, 'alliance') + bias;
    },

    /** How much `self` wants a royal marriage with `other` (> 0: yes): dynasties only, marrying up pays. */
    _marriageScore(self, other, bias = 0, view = this._treatyView(self, other)) {
        if (view.trust < ALLIANCE_MIN_TRUST) return -Infinity;
        return -0.35 + view.trust / 70 + (view.ratio > 1.2 ? 0.2 : 0) + taste(self, 'marriage') + governmentTaste(self.government, 'marriage') + bias;
    },

    /** How much `self` wants `other` as its vassal (> 0: yes): it must be VASSAL_POWER_RATIO times stronger. */
    _overlordScore(self, other, bias = 0, view = this._treatyView(self, other)) {
        const r = 1 / Math.max(1e-6, view.ratio);
        if (r < VASSAL_POWER_RATIO) return -Infinity;
        return -0.3 + 0.15 * Math.min(4, r - VASSAL_POWER_RATIO) + (view.atWar ? 0.3 : 0) + taste(self, 'overlord') +
            governmentTaste(self.government, 'overlord') + bias;
    },

    /**
     * How much `self` would swear fealty to `other` (> 0: yes): only to a realm VASSAL_POWER_RATIO
     * times stronger, more readily when trusted, when the war with it goes badly or when others threaten.
     */
    _vassalScore(self, other, bias = 0, view = this._treatyView(self, other)) {
        if (view.ratio < VASSAL_POWER_RATIO) return -Infinity;
        let war = 0;
        if (view.atWar) {
            const w = this.wars.get(treatyKey(self.kingdomId, other.kingdomId));
            war = 0.25 + (w ? 0.5 * Math.min(1, this._warExhaustion(w, self.kingdomId, other.kingdomId)) : 0);
        }
        return -0.5 + 0.15 * Math.min(4, view.ratio - VASSAL_POWER_RATIO) + Math.max(0, view.trust) / 150 + war + 0.3 * Math.min(1, view.threat) +
            taste(self, 'vassal') + governmentTaste(self.government, 'vassal') + bias;
    },

    /**
     * How much vassal `self` wants to rise against overlord `other` (> 0: yes): the overlord has grown
     * weak (under VASSAL_WEAK_RATIO times the vassal's strength), or it is at war elsewhere (more so
     * when losing that war). Either is enough on its own against an overlord the vassal does not
     * trust; an overlord far stronger than VASSAL_RISE_RATIO holds its vassal better, and trust holds
     * it back.
     */
    _independenceScore(self, other, bias = 0) {
        const own = Math.max(1e-6, this._kingdomPower(self.kingdomId));
        const ratio = this._kingdomPower(other.kingdomId, self) / own;
        let busy = 0;
        for (const [key, w] of this.wars) {
            const [x, y] = treatyKingdoms(key);
            const foe = x === other.kingdomId ? y : y === other.kingdomId ? x : null;
            if (foe === null || foe === self.kingdomId) continue;
            busy = Math.max(busy, INDEPENDENCE_BUSY + (this._warMargin(w, other.kingdomId, foe) < 0 ? 0.2 : 0));
        }
        const power = ratio < VASSAL_WEAK_RATIO ? 0.7 : ratio < VASSAL_RISE_RATIO ? 0.25 : -0.08 * Math.min(5, ratio - VASSAL_RISE_RATIO);
        return -0.6 + busy + power + ((other.stability ?? 75) < 30 ? 0.15 : 0) -
            Math.max(0, this._kingdomTrust(self.kingdomId, other.kingdomId)) / 250 + taste(self, 'independence') + bias;
    },

    /**
     * How much village `v` wants to break its treaties with the realm of `pick.target` to march on it
     * (> 0: worth it): a doctrine and ruler that care little for their word, near-certain victory and
     * rich spoils; a marriage or an alliance weighs more than a NAP.
     */
    _betrayalScore(v, pick, bias = 0) {
        const k = pick.target.kingdomId;
        const bond = (this._treaty(v.kingdomId, k, 'marriage') ? 0.3 : 0) + (this._treaty(v.kingdomId, k, 'alliance') ? 0.2 : 0) +
            (this._treaty(v.kingdomId, k, 'vassal') ? 0.2 : 0);
        const leader = v.leaderId != null ? this.entityMap.get(v.leaderId) : null;
        const ruthless = leader?.personality === 'ambitious' || leader?.personality === 'cruel' ? 0.3 : 0;
        return -1.1 + 2 * (pick.winP - 0.7) + 0.2 * (pick.gain - 2) + ruthless - bond + taste(v, 'betrayal') + governmentTaste(v.government, 'betrayal') + bias;
    },

    /** Bias term of kingdom k's treaty `decision` (a TREATY_WAR_BIAS key) from its council's learned value of war. */
    _treatyBias(k, decision) {
        const sign = TREATY_WAR_BIAS[decision] ?? 0;
        return sign === 0 ? 0 : sign * (this._councilWarBias?.(k) ?? 0);
    },

    // ================= proposals =================

    /** A kingdom's era: that of its most advanced town. */
    _kingdomEra(k) {
        let era = 1;
        for (const v of this.villages) if (v.kingdomId === k) era = Math.max(era, eraOf(v));
        return era;
    },

    /** True when the era gate of `type` is met by the realms of a and b (vassalage: the stronger side's era). */
    _treatyEraOk(type, a, b) {
        const need = TREATY_ERA[type];
        if (!need) return false;
        const eA = this._kingdomEra(a.kingdomId);
        const eB = this._kingdomEra(b.kingdomId);
        return type === 'vassal' ? Math.max(eA, eB) >= need : Math.min(eA, eB) >= need;
    },

    /**
     * Whether `type` can be proposed between kingdom leads a and b at all (era, no such treaty yet,
     * not at war but for a vassalage, the vassal and overlord roles free).
     */
    _treatyPossible(type, a, b) {
        const kA = a.kingdomId;
        const kB = b.kingdomId;
        if (kA === kB || !this._treatyEraOk(type, a, b) || this._treaty(kA, kB, type)) return false;
        if (type === 'vassal') return !this._treaty(kA, kB, 'vassal');
        if (this._kingdomsAtWar(kA, kB)) return false;
        if (type === 'nap') return !this._treaty(kA, kB, 'alliance') && !this._treaty(kA, kB, 'vassal');
        if (type === 'alliance') return !this._treaty(kA, kB, 'vassal');
        if (type === 'marriage') return Boolean(this._marriageNoble(a) && this._marriageNoble(b));
        return true;
    },

    /**
     * Envoys of `from` propose `type` to `to` (both kingdom leads); for a vassalage `from` is the
     * overlord. `to` accepts when its own score is positive (bias terms: { from, to }; a side left out
     * gets its council's, _treatyBias). Logs the outcome; returns the treaty formed or null.
     */
    _proposeTreaty(type, from, to, bias = {}) {
        if (!this._treatyPossible(type, from, to)) return null;
        const scoreOf = {
            nap: (s, o, b) => this._napScore(s, o, b),
            alliance: (s, o, b) => this._allianceScore(s, o, b),
            marriage: (s, o, b) => this._marriageScore(s, o, b),
        };
        const biasFrom = bias.from ?? this._treatyBias(from.kingdomId, type === 'vassal' ? 'overlord' : type);
        const biasTo = bias.to ?? this._treatyBias(to.kingdomId, type);
        const mine = type === 'vassal' ? this._overlordScore(from, to, biasFrom) : scoreOf[type](from, to, biasFrom);
        if (!(mine > 0)) return null;
        if (type === 'vassal' && (this._overlordOf(from.kingdomId) != null || this._overlordOf(to.kingdomId) != null || this._hasVassal(to.kingdomId))) return null;
        const theirs = type === 'vassal' ? this._vassalScore(to, from, biasTo) : scoreOf[type](to, from, biasTo);
        const mark = TREATY_MARK[type];
        if (!(theirs > 0)) {
            this.world.logEvent('☮', 'event.treatyRefused', `${mark} ${from.kingdomName} → ${to.kingdomName}`, to.centerX, to.centerY);
            return null;
        }
        return this._concludeTreaty(type, from, to);
    },

    /** Signs an accepted proposal of `type` from `from` to `to` (see _proposeTreaty) and logs it. */
    _concludeTreaty(type, from, to) {
        const kF = from.kingdomId;
        const kT = to.kingdomId;
        let terms = null;
        let note = '';
        if (type === 'marriage') {
            const a = this._marriageNoble(from);
            const b = this._marriageNoble(to);
            if (!a || !b) return null;
            this._moveToCourt(a, to);
            this._moveToCourt(b, from);
            terms = { spouses: [{ id: a.id, from: kF }, { id: b.id, from: kT }] };
            this._adjustKingdomTrust(kF, kT, MARRIAGE_TRUST);
            this._adjustKingdomTrust(kT, kF, MARRIAGE_TRUST);
            note = `: ${a.name} ♥ ${b.name}`;
        } else if (type === 'vassal') {
            // Fealty ends any war between them.
            if (this._kingdomsAtWar(kF, kT)) this._signTruce(kF, kT);
            terms = { overlord: kF, vassal: kT, nextPayment: this.aiTick + TICKS_PER_YEAR, paid: 0 };
        }
        const t = this._formTreaty(type, kF, kT, terms);
        this.audio?.playPeaceTreaty?.();
        const sep = type === 'vassal' ? '→' : '↔';
        const [first, second] = type === 'vassal' ? [to, from] : [from, to];
        this.world.logEvent(type === 'marriage' ? '👑' : '☮', TREATY_ACCEPT_EVENT[type], `${first.kingdomName} ${sep} ${second.kingdomName}${note}`, to.centerX, to.centerY);
        return t;
    },

    /**
     * Treaty proposals (diplomacy cadence): each kingdom pair's envoys come with PROPOSAL_ODDS and
     * bring the first type (vassalage, alliance, marriage, NAP) that is possible and that the side
     * that wants it more (for a vassalage: the stronger) wants.
     */
    _updateTreatyProposals() {
        if (!this.world.laws.diplomacy || this.villages.length < 2) return;
        const leads = [];
        const seen = new Set();
        for (const v of this.villages) {
            if (seen.has(v.kingdomId)) continue;
            seen.add(v.kingdomId);
            const lead = this._kingdomLead(v.kingdomId);
            if (lead) leads.push(lead);
        }
        for (let i = 0; i < leads.length; i++) {
            for (let j = i + 1; j < leads.length; j++) {
                if (simRandom() >= PROPOSAL_ODDS) continue;
                const a = leads[i];
                const b = leads[j];
                for (const type of PROPOSAL_ORDER) {
                    if (!this._treatyPossible(type, a, b)) continue;
                    let from = a;
                    let to = b;
                    if (type === 'vassal') {
                        if (this._kingdomPower(b.kingdomId) > this._kingdomPower(a.kingdomId)) [from, to] = [b, a];
                        if (this._kingdomEra(from.kingdomId) < TREATY_ERA.vassal) continue;
                        if (this._overlordScore(from, to, this._treatyBias(from.kingdomId, 'overlord')) <= 0) continue;
                    } else {
                        const sa = this[`_${type}Score`](a, b, this._treatyBias(a.kingdomId, type));
                        const sb = this[`_${type}Score`](b, a, this._treatyBias(b.kingdomId, type));
                        if (Math.max(sa, sb) <= 0) continue;
                        if (sb > sa) [from, to] = [b, a];
                    }
                    this._proposeTreaty(type, from, to);
                    break;
                }
            }
        }
    },

    // ================= marriage =================

    /**
     * The noble lead village `v` would marry off: its ablest adult noble that is not ruling, not the
     * heir (whom the government's succession law would crown next), not marching nor at sea. Null
     * when it has no such noble: then it cannot marry.
     */
    _marriageNoble(v) {
        const people = (v._members ?? this.entities).filter((e) => e.villageId === v.id && e.isAlive() && !e.isChild?.());
        const law = (e) => successionScore(v.government, v.race, e, v.leaderId ?? v.lastLeaderId);
        let heir = null;
        for (const e of people) if (e.id !== v.leaderId && e.role !== 'leader' && (!heir || law(e) > law(heir))) heir = e;
        let best = null;
        for (const e of people) {
            if (e.caste !== 'noble' || e === heir || e.role === 'leader' || e.role === 'soldier' || e.id === v.leaderId) continue;
            if (e.campaignId != null || e.onVesselId != null) continue;
            if (!best || e.getLeaderScore() > best.getLeaderScore()) best = e;
        }
        return best;
    },

    /** Noble `e` moves to the court of lead village `v`, leaving any post and marriage at home. */
    _moveToCourt(e, v) {
        for (const o of this.villages) if (o.governorId === e.id) o.governorId = null;
        if (e.spouseId != null) {
            const spouse = this.entityMap.get(e.spouseId);
            if (spouse?.spouseId === e.id) spouse.spouseId = null;
            e.spouseId = null;
        }
        e.villageId = v.id;
        e.homeBuildingId = null;
        e.workBuildingId = null;
        e.x = v.centerX + 0.5;
        e.y = v.centerY + 1.5;
        e.path = [];
        e.occupierKingdomId = null;
    },

    /**
     * Dynastic claims on the throne of village `v`: Map(entity id -> { bonus, from }) for the married-in
     * nobles living there (a marriage of v's kingdom); the bonus is v's government's blood bonus (none
     * in a realm without dynasties).
     */
    _dynasticClaims(v) {
        const bonus = governmentOf(v.government).blood;
        if (!(bonus > 0)) return null;
        let out = null;
        for (const t of this.treaties.values()) {
            if (t.type !== 'marriage' || t.until <= this.aiTick || !t.terms?.spouses) continue;
            for (const s of t.terms.spouses) {
                if (s.from === v.kingdomId) continue;
                const e = this.entityMap.get(s.id);
                if (!e || !e.isAlive() || e.villageId !== v.id) continue;
                (out ??= new Map()).set(e.id, { bonus, from: s.from });
            }
        }
        return out;
    },

    /** Succession in `v` with the married-in nobles' claims; a crowned claimant is logged and binds the two realms. */
    _electWithClaims(v, members, isSuccession) {
        const claims = this._dynasticClaims(v);
        const heir = v.electNewLeader(members, this.world, isSuccession, claims);
        const claim = heir && claims?.get(heir.id);
        if (claim) {
            const from = this._kingdomLead(claim.from);
            this._adjustKingdomTrust(v.kingdomId, claim.from, CLAIM_TRUST);
            this._adjustKingdomTrust(claim.from, v.kingdomId, CLAIM_TRUST);
            this.world.logEvent('crown', 'event.dynasticClaim', `${heir.name}: ${from?.kingdomName ?? '?'} → ${v.name}`, v.centerX, v.centerY);
        }
        return heir;
    },

    // ================= call to arms =================

    /**
     * Can kingdom allyK go to war with aggressor aggK? Not when bound to it (a NAP does not count: an
     * attack on an ally voids it, see _callToArms), already at war, a vassal or too small.
     */
    _canAnswerCall(allyK, aggK) {
        if (allyK === aggK || this._kingdomsAtWar(allyK, aggK) || this._bindingTreaty(allyK, aggK, CALL_BINDING_TYPES)) return false;
        if (this._overlordOf(allyK) != null) return false;
        return this._kingdomPopulation(allyK) >= CALL_MIN_POP;
    },

    /**
     * Kingdom victimK was attacked by aggK: its defensive allies and its overlord join the war when
     * they can (see _canAnswerCall). The war each one joins remembers whom it was fought for, so it
     * ends with the victim's peace. Returns the kingdoms that joined.
     */
    _callToArms(victimK, aggK) {
        const joined = [];
        const victim = this._kingdomLead(victimK);
        const agg = this._kingdomLead(aggK);
        if (!victim || !agg) return joined;
        for (const { t, other } of this._treatiesOf(victimK)) {
            const defends = t.type === 'alliance' || (t.type === 'vassal' && t.terms?.vassal === victimK);
            if (!defends || joined.includes(other) || !this._canAnswerCall(other, aggK)) continue;
            // The aggressor attacked an ally: a NAP with it is void (no betrayal).
            const nap = treatyKey(other, aggK, 'nap');
            if (this.treaties.has(nap)) this._endTreaty(nap, 'void');
            this._setKingdomRelation(other, aggK, 'war');
            this._warLedger(other, aggK).callFor = victimK;
            this._adjustKingdomTrust(other, aggK, -40);
            this._adjustKingdomTrust(aggK, other, -40);
            joined.push(other);
            const ally = this._kingdomLead(other);
            this.world.logEvent('war', 'event.callToArms', `${ally?.kingdomName ?? other} → ${agg.kingdomName} (${victim.kingdomName})`, victim.centerX, victim.centerY);
        }
        return joined;
    },

    /** Wars joined for kA or kB against the other (call to arms) end with their peace: a white truce. */
    _endAlliedWars(kA, kB) {
        for (const [key, w] of Array.from(this.wars.entries())) {
            if (!this.wars.has(key)) continue; // already ended by a nested peace
            if (w.callFor !== kA && w.callFor !== kB) continue;
            const foe = w.callFor === kA ? kB : kA;
            const [x, y] = treatyKingdoms(key);
            if (x !== foe && y !== foe) continue;
            this._signTruce(x, y);
        }
    },

    // ================= upkeep =================

    /**
     * Upkeep of every treaty but a truce (diplomacy cadence, from _updateTreaties): an alliance whose
     * trust is gone lapses; a marriage ends when neither spouse lives; a vassal pays its yearly tribute
     * and may rise for independence; at the end of its term a NAP, alliance or vassalage is renewed when
     * both sides still want it, else it expires.
     */
    _treatyUpkeep(key, t) {
        const [kA, kB] = treatyKingdoms(key);
        const a = this._kingdomLead(kA);
        const b = this._kingdomLead(kB);
        if (!a || !b) {
            this._endTreaty(key, 'void');
            return;
        }
        if (t.type === 'alliance' && t.until > this.aiTick && Math.min(this._kingdomTrust(kA, kB), this._kingdomTrust(kB, kA)) < ALLIANCE_KEEP_TRUST) {
            this._endTreaty(key, 'lapsed');
            this.world.logEvent('☮', 'event.allianceLapsed', `${a.kingdomName} ↔ ${b.kingdomName}`, a.centerX, a.centerY);
            return;
        }
        if (t.type === 'marriage') {
            const alive = (t.terms?.spouses ?? []).some((s) => this.entityMap.get(s.id)?.isAlive());
            if (!alive || t.until <= this.aiTick) this._endTreaty(key, 'expired');
            return;
        }
        if (t.type === 'vassal') {
            const vassal = t.terms.vassal === kA ? a : b;
            const lord = vassal === a ? b : a;
            this._payVassalTribute(t, vassal, lord);
            if (this._independenceScore(vassal, lord, this._treatyBias(vassal.kingdomId, 'independence')) > 0 && simRandom() < INDEPENDENCE_ODDS) {
                this._riseForIndependence(key, vassal, lord);
                return;
            }
        }
        if (t.until > this.aiTick) return;
        const bias = (v) => this._treatyBias(v.kingdomId, t.type);
        const renew = t.type === 'nap' ? this._napScore(a, b, bias(a)) > 0 && this._napScore(b, a, bias(b)) > 0
            : t.type === 'alliance' ? this._allianceScore(a, b, bias(a)) > 0 && this._allianceScore(b, a, bias(b)) > 0
            : t.type === 'vassal' ? this._vassalScore(t.terms.vassal === kA ? a : b, t.terms.vassal === kA ? b : a, bias(t.terms.vassal === kA ? a : b)) > -0.2
            : false;
        if (renew) this._renewTreaty(key);
        else this._endTreaty(key, 'expired');
    },

    /** Every year due, each vassal town pays VASSAL_TRIBUTE_SHARE of its treasury into the overlord's. */
    _payVassalTribute(t, vassal, lord) {
        const terms = t.terms;
        while (terms.nextPayment <= this.aiTick) {
            let paid = 0;
            for (const v of this.villages) {
                if (v.kingdomId !== vassal.kingdomId || !(v.treasury > 0)) continue;
                const n = v.treasury * VASSAL_TRIBUTE_SHARE;
                v.treasury -= n;
                paid += n;
            }
            lord.treasury = (lord.treasury || 0) + paid;
            terms.paid = (terms.paid || 0) + paid;
            terms.nextPayment += TICKS_PER_YEAR;
        }
    },

    /** A vassal rises: its oath is broken and it goes to war with its overlord, whose allies are called to arms. */
    _riseForIndependence(key, vassal, lord) {
        this._endTreaty(key, 'independence');
        // A truce sworn with the oath (fealty mid-war) ends too: no war under a truce, no feud healed by it.
        this._endTreaty(treatyKey(vassal.kingdomId, lord.kingdomId), 'void');
        this._adjustKingdomTrust(lord.kingdomId, vassal.kingdomId, -50);
        this._adjustKingdomTrust(vassal.kingdomId, lord.kingdomId, -50);
        this._setKingdomRelation(vassal.kingdomId, lord.kingdomId, 'war');
        this.audio?.playWarHorn?.();
        this.world.logEvent('war', 'event.independenceWar', `${vassal.kingdomName} → ${lord.kingdomName}`, vassal.centerX, vassal.centerY);
        this._callToArms(lord.kingdomId, vassal.kingdomId);
    },
};
