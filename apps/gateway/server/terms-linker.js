'use strict';
/**
 * Registry terms in Tools page copy (plan-link-graph-1218 piece 5, the Tools consumer): the shared
 * linker (openvibe-shared/ov-terms) over family descriptions/intros/FAQs and tool purpose/pitfall
 * paragraphs. Tools pages render synchronously from a per-registry-version cache, so the matcher
 * loads in the BACKGROUND: linkFragment uses the last good compiled matcher (identity until the
 * first fetch lands or the registry is unreachable) and kicks a refresh whenever it goes stale.
 * The page cache key carries version() (the site router's send()), so a new registry version
 * re-renders pages with links on the next serve — no request ever waits on the registry, and an
 * outage serves pages unlinked rather than broken. Deterministic per registry version, like every
 * consumer. The base URL is read per refresh so tests can point OV_NETWORK_URL at a stub.
 */
const OVTerms = require('openvibe-shared/ov-terms');

const REFRESH_MS = 5 * 60 * 1000;

function createTermsLinker({ baseUrl = () => process.env.OV_NETWORK_URL || 'https://openvibe.network', fetchImpl = fetch, now = Date.now, log = console, refreshMs = REFRESH_MS } = {}) {
    let cache = null; // { version, matcher, at }
    let inflight = null;
    let lastTryAt = 0;

    function refresh() {
        if (inflight) return inflight;
        lastTryAt = now();
        inflight = (async () => {
            const base = (typeof baseUrl === 'function' ? baseUrl() : baseUrl) || '';
            const res = await fetchImpl(`${base.replace(/\/+$/, '')}/api/v1/terms`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
            if (!res.ok) throw new Error(`registry answered ${res.status}`);
            const body = await res.json();
            const terms = Array.isArray(body.terms) ? body.terms : [];
            cache = { version: String(body.version || ''), matcher: OVTerms.compile(terms, { version: body.version || null }), at: now() };
        })().catch((e) => {
            log.warn(`[terms] registry unavailable, serving unlinked: ${e.message}`);
        }).finally(() => { inflight = null; });
        return inflight;
    }

    /**
     * The fetched registry version ('' until the first load) — the page cache key ingredient.
     * Reading it also kicks a background refresh when the matcher is missing or stale (with a
     * 10s floor between attempts): send() reads version() on every request, including cache
     * hits that never re-render, so a registry that recovers from an outage (or bumps its
     * version) is picked up and the page-cache key moves — without this, a cached page would
     * pin the old version forever because nothing renders to trigger a refresh.
     */
    function version() {
        maybeRefresh();
        return cache ? cache.version : '';
    }

    // The one stale-check every caller goes through, floor included: fresh-page renders
    // (linkFragment on a cache miss) must honour the same backoff as version() readers, or
    // an outage turns every new page render into a fetch attempt.
    function maybeRefresh() {
        if ((!cache || now() - cache.at >= refreshMs) && now() - lastTryAt >= 10000) refresh();
    }

    /** Link one rendered HTML fragment with the current matcher; identity while none has loaded. */
    function linkFragment(html, { self = null } = {}) {
        maybeRefresh();
        if (!cache || !cache.matcher.size) return html;
        try {
            return OVTerms.linkHtml(html, { matcher: cache.matcher, self }).html;
        } catch {
            return html;
        }
    }

    return { linkFragment, version, refresh };
}

module.exports = { createTermsLinker };
