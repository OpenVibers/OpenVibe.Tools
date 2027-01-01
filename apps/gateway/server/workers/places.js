'use strict';
// Probes from several places: the server and, at the same time, every connected official node we gave place words
// to. The words are ours, set per worker id in TOOLS_PROBE_PLACES (JSON, e.g. {"wrk_…":"Seattle area"}); unset,
// no node probes (off by default). A row carries only those words and the measured numbers: never a worker's id,
// label, location, address or anything the node said about itself. The node runs the egress guard again after
// resolving the name there (apps/worker/server/probes.js); the person's limits were counted once, by the route.
const { isPublicAddress } = require('../../../_shared/egress');
const { PROBES } = require('../../../worker/server/protocol');
const { pingStats } = require('../net/ping');

const WORDS = /^[\p{L}\p{N}][\p{L}\p{N} ,.'()-]{0,59}$/u;
function placesFrom(raw) {
    const out = new Map();
    let parsed = {};
    try { parsed = raw ? JSON.parse(raw) : {}; } catch { return out; }
    for (const [id, words] of Object.entries(parsed && typeof parsed === 'object' ? parsed : {})) {
        if (/^wrk_[a-f0-9]{24}$/.test(id) && typeof words === 'string' && WORDS.test(words.trim())) out.set(id, words.trim());
    }
    return out;
}

// Each probe's answer, rebuilt from what we expect; anything else is rubbish.
const SHAPES = {
    'net.ping': (r, input) => {
        if (!r || typeof r !== 'object' || typeof r.ip !== 'string' || !isPublicAddress(r.ip) || !Array.isArray(r.results) || r.results.length !== input.count) return null;
        const results = r.results.map((x, i) => (x && x.seq === i + 1 && Number.isFinite(x.ms) && x.ms >= 0 && x.ms <= 60000 && typeof x.status === 'string' && /^[A-Za-z_][A-Za-z_ ]{0,23}$/.test(x.status)
            ? { seq: x.seq, ms: Math.round(x.ms), status: x.status } : null));
        return results.includes(null) ? null : { ip: r.ip, results, stats: pingStats(results) };
    },
};

const SAYS = {
    refused: 'This place does not reach that address',
    gone: 'This place went away before it answered',
    rubbish: 'This place gave an answer we could not use',
    failed: 'This place could not run the check',
};

function createPlaces({ hub, places = placesFrom(process.env.TOOLS_PROBE_PLACES), here = process.env.TOOLS_PROBE_HOST_PLACE, timeoutMs = 65000 }) {
    const serverWords = typeof here === 'string' && WORDS.test(here.trim()) ? here.trim() : 'OpenVibe server';
    async function ask(c, kind, input, words) {
        try {
            const reply = await hub.dispatch(c, { type: kind, input, files: [], timeoutMs });
            if (reply && reply.ok === true) {
                const data = SHAPES[kind](reply.result, input);
                return data ? { place: words, on: 'node', ok: true, ...data } : { place: words, on: 'node', ok: false, error: SAYS.rubbish };
            }
            return { place: words, on: 'node', ok: false, error: reply && reply.error === 'worker.refused' ? SAYS.refused : SAYS.failed };
        } catch (err) {
            return { place: words, on: 'node', ok: false, error: err && (err.code === 'worker.disconnected' || err.code === 'worker.timeout') ? SAYS.gone : SAYS.failed };
        }
    }
    /** Run `local()` here and `kind` on every placed node at once. → { own, rows } (own = the server's answer). */
    async function around(kind, input, local) {
        if (!PROBES.includes(kind) || !SHAPES[kind]) throw new Error(`unknown probe ${kind}`);
        const nodes = [...hub.connections.values()]
            .filter((c) => places.has(c.id) && !c.draining && Array.isArray(c.probes) && c.probes.includes(kind))
            .sort((a, b) => places.get(a.id).localeCompare(places.get(b.id)));
        const asked = nodes.map((c) => ask(c, kind, input, places.get(c.id)));
        const [own, ...rows] = await Promise.all([local(), ...asked]);
        return { own, rows: [{ place: serverWords, on: 'server', ok: true, ...own }, ...rows] };
    }
    return { around, places };
}

module.exports = { createPlaces, placesFrom, SAYS };
