'use strict';
// The TCP ping, one loop for the server and for an official node (apps/worker/server/probes.js): `count` timed
// connections to port 443 of an address the egress guard already checked, 200 ms apart.

async function tcpPing(egress, ip, count, { gapMs = 200, timeoutMs = 5000 } = {}) {
    const results = [];
    for (let i = 0; i < count; i++) {
        const r = await egress.tcpProbe(ip, 443, { timeoutMs });
        results.push({ seq: i + 1, ms: r.ms, status: r.status === 'open' ? 'ok' : r.status === 'closed' ? 'refused' : 'no answer' });
        if (i < count - 1) await new Promise((done) => setTimeout(done, gapMs));
    }
    return results;
}

/** min / max / avg / loss (%) of the attempts that answered. */
function pingStats(results) {
    const good = results.filter((r) => r.status === 'ok');
    if (!good.length) return { min: 0, max: 0, avg: 0, loss: 100 };
    return {
        min: Math.min(...good.map((r) => r.ms)),
        max: Math.max(...good.map((r) => r.ms)),
        avg: Math.round(good.reduce((s, r) => s + r.ms, 0) / good.length),
        loss: Math.round((1 - good.length / results.length) * 100),
    };
}

module.exports = { tcpPing, pingStats };
