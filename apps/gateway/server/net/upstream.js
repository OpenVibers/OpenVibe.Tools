'use strict';

// ═══════════════════════════════════════════════════════════════
// Net.OpenVibe — asking an outside service: a first wait that fits the question, then at once a second
// try at the next place (RDAP: the registry, then rdap.org), all inside the tool's own limit. A time-out,
// a refused or cut connection, a 429, a 5xx or an unreadable answer moves on to the next place; a 404 or
// another 4xx is an answer and ends it. The last good answer of each question is kept a day, and is given
// (with the time it is from) when every place fails.
// ═══════════════════════════════════════════════════════════════

const { upstreamError, badAnswer } = require('./errors');

const DAY = 24 * 60 * 60_000;

/**
 * places: [{ url, headers? }] in order (one place is asked twice). → { ok, status, data, place } for a
 * 2xx (data is the JSON, or `read(res)`'s value) or a 4xx; throws the first place's failure otherwise.
 */
async function ask(fetchImpl, places, { firstMs = 8000, totalMs = 14000, read = null, now = Date.now } = {}) {
    const list = places.length === 1 ? [places[0], places[0]] : places;
    const t0 = now();
    let first = null;
    for (let i = 0; i < list.length; i++) {
        const left = totalMs - (now() - t0);
        if (left < Math.min(250, totalMs / 5)) break;   // too little time left for another try to be worth it
        const place = list[i];
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), i === 0 ? Math.min(firstMs, left) : left);
        try {
            const r = await fetchImpl(place.url, { headers: place.headers || {}, signal: ac.signal, redirect: 'follow' });
            if (r.status === 429 || r.status >= 500) throw upstreamError(r.status);
            if (!r.ok) return { ok: false, status: r.status, data: null, place };
            let data;
            try { data = read ? await read(r) : await r.json(); } catch (err) { throw ac.signal.aborted ? err : badAnswer(); }
            if (data === null || typeof data !== 'object') throw badAnswer();
            return { ok: true, status: r.status, data, place };
        } catch (err) {
            if (!first) first = err;
        } finally {
            clearTimeout(timer);
        }
    }
    throw first || Object.assign(new Error('no time left'), { netKind: 'timeout' });
}

/**
 * cache.wrap with a day-old answer to fall back on: fn()'s value is cached for ttl(value) and kept a day
 * under last:<key> (not a 404: a name may be registered since); when fn() throws and a kept answer exists, that
 * answer is given with `cachedAt`.
 */
function withLast(cache, key, fn, ttl, { now = Date.now } = {}) {
    return cache.wrap(key, async () => {
        const value = await fn();
        if (ttl(value) > 0 && !(value && value.ok === false)) cache.set(`last:${key}`, { value, at: now() }, DAY);
        return value;
    }, ttl).catch((err) => {
        const kept = cache.get(`last:${key}`);
        if (!kept) throw err;
        return { ...kept.value, cachedAt: new Date(kept.at).toISOString() };
    });
}

module.exports = { ask, withLast, DAY };
