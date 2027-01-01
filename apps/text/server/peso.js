'use strict';
// ═══════════════════════════════════════════════════════════════
// Peso.OpenVibe for the run API: { amount, direction } at today's rate, rounded as the page rounds
// (public/js/peso-engine.js). The rate is ExchangeRate-API's, the service the page asks, fetched through
// apps/_shared/egress.js (public addresses only, checked after DNS) and kept for 30 minutes, as long as
// the page keeps it. When there is no rate to be had the run fails with a plain sentence: it never
// answers with a guessed rate (the page's own fallback is for the page, where it says so).
// ═══════════════════════════════════════════════════════════════

const P = require('../public/js/peso-engine');

const KEEP_MS = 30 * 60 * 1000;
const MAX_BYTES = 256 * 1024;
const NO_RATE = 'The exchange rate cannot be had just now, so nothing was converted. Try again in a few minutes.';

class RateUnavailable extends Error {
    constructor() { super(NO_RATE); this.status = 503; this.code = 'tools.rate.unavailable'; }
}

/** The engine, with what it asks the rate through (tests give their own) and its clock. */
function createPeso({ egress, now = Date.now } = {}) {
    let kept = null;   // { rate, updated, at }
    let asking = null;
    const ask = async () => {
        const e = egress || (egress = require('../../_shared/egress').createEgress());
        let answer;
        try { answer = await e.request(P.RATE_URL, { headers: { Accept: 'application/json' }, timeoutMs: 5000, maxBytes: MAX_BYTES }); } catch { return null; }
        if (answer.status !== 200 || answer.truncated) return null;
        try { return P.readRate(JSON.parse(answer.body.toString('utf8'))); } catch { return null; }
    };
    async function rate() {
        if (kept && now() - kept.at < KEEP_MS) return kept;
        if (!asking) asking = ask().finally(() => { asking = null; });
        const got = await asking;
        if (!got) throw new RateUnavailable();
        kept = { ...got, at: now() };
        return kept;
    }
    return async function peso({ amount, direction = 'mxn-to-usd' }) {
        const r = await rate();
        const c = P.convert(amount, direction, r.rate);
        return {
            data: {
                amount, direction, from: c.from, to: c.to, result: c.result, formatted: c.formatted,
                rate: r.rate, updated: r.updated ? new Date(r.updated).toISOString() : null, source: 'ExchangeRate-API',
            },
        };
    };
}

module.exports = { createPeso, peso: createPeso(), NO_RATE, KEEP_MS };
