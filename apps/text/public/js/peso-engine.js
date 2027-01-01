// ═══════════════════════════════════════════════════════════════
// Peso.OpenVibe — pesos and dollars: the rate service's answer read, an amount converted and rounded.
// The page (peso.html) and the run API (server/peso.js, which asks the rate through apps/_shared/egress.js)
// both use this file, so the same amount at the same rate is the same figure on both.
// ═══════════════════════════════════════════════════════════════

(function (root) {
'use strict';

const RATE_URL = 'https://api.exchangerate-api.com/v4/latest/USD';
const DIRECTIONS = { 'mxn-to-usd': { from: 'MXN', to: 'USD' }, 'usd-to-mxn': { from: 'USD', to: 'MXN' } };
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The rate service's answer → { rate (pesos for one dollar), updated (ms) }, or null when it holds no rate. */
function readRate(data) {
    const rate = data && data.rates && data.rates.MXN;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
    return { rate, updated: Number(data.time_last_updated) * 1000 || null };
}

/** What the page's field holds → a number (anything but digits, the point and the minus ignored). */
function parseNumber(s) {
    return parseFloat(String(s).replace(/[^0-9.\-]/g, '')) || 0;
}

/** Two decimals with thousands commas, as the page shows money ("1,234.50"). */
function format(n) {
    return money.format(n);
}

/** amount in one currency → the other at `rate`: { result (the page's rounding), formatted, from, to }. */
function convert(amount, direction, rate) {
    const exact = direction === 'usd-to-mxn' ? amount * rate : amount / rate;
    const formatted = format(exact);
    return { result: Number(formatted.replace(/,/g, '')), formatted, ...DIRECTIONS[direction] };
}

const PesoOpenVibeEngine = { RATE_URL, DIRECTIONS, readRate, parseNumber, format, convert };

if (typeof module !== 'undefined' && module.exports) module.exports = PesoOpenVibeEngine;
else root.PesoOpenVibeEngine = PesoOpenVibeEngine;

})(typeof window !== 'undefined' ? window : this);
