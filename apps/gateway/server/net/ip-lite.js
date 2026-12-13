'use strict';
// ═══════════════════════════════════════════════════════════════
// IPinfo Lite, offline (12-13). An address's country and network (ASN, its name and domain) from IPinfo's free Lite
// database (CC BY-SA 4.0: free for commercial use with attribution, https://ipinfo.io/lite), kept on this machine
// and refreshed daily, so a lookup sends the address to nobody. OpenVibe.Live asks it, through the IP tool's offline
// source, which networks its streamers broadcast from (counts only, never an address in a report).
//
//   createIpLite({ dataDir, token, fetch, log }) → { start(), stop(), refresh(), lookup(ip), status() }
//   token: () → the IPinfo access token (NET_IPINFO_TOKEN); without one nothing is downloaded and a file already on
//   disk is still used.
// ═══════════════════════════════════════════════════════════════
const fs = require('fs');
const path = require('path');
const { openMmdb } = require('./mmdb');

const DAY = 24 * 60 * 60 * 1000;
const FILE = 'ipinfo_lite.mmdb';
const URL_BASE = 'https://ipinfo.io/data/ipinfo_lite.mmdb';
const MAX_BYTES = 512 * 1024 * 1024;
const ATTRIBUTION = 'IP address data powered by IPinfo (https://ipinfo.io), CC BY-SA 4.0';

function createIpLite(o = {}) {
    const dir = path.join(o.dataDir || path.resolve(__dirname, '..', '..', 'data'), 'ipinfo');
    const file = path.join(dir, FILE);
    const fetchImpl = o.fetch || fetch;
    const log = o.log || console;
    const token = typeof o.token === 'function' ? o.token : () => o.token || '';
    const maxAgeMs = o.maxAgeMs || DAY;
    let db = null, loadedAt = 0, builtAt = null, lastError = null, timer = null, refreshing = null;

    function open(buf) {
        const next = openMmdb(buf);
        // A Lite file answers with a country code and an ASN; anything else is the wrong file.
        const probe = next.lookup('8.8.8.8');
        if (probe && probe.data && !('country_code' in probe.data) && !('asn' in probe.data)) throw new Error('not an IPinfo Lite database');
        db = next; loadedAt = Date.now();
        builtAt = next.metadata.build_epoch ? new Date(Number(next.metadata.build_epoch) * 1000).toISOString() : null;
        lastError = null;
    }

    function loadFromDisk() {
        try { if (fs.existsSync(file)) open(fs.readFileSync(file)); }
        catch (e) { lastError = `the file on disk did not open: ${e.message}`; log.warn(`[IpLite] ${lastError}`); }
    }

    /** Download a fresh file (when there is a token), check that it opens, then put it in place. */
    function refresh() {
        if (refreshing) return refreshing;
        refreshing = (async () => {
            const t = String(token() || '').trim();
            if (!t) return { ok: false, reason: 'no IPinfo token (NET_IPINFO_TOKEN)' };
            const r = await fetchImpl(`${URL_BASE}?token=${encodeURIComponent(t)}`, { signal: AbortSignal.timeout(5 * 60 * 1000) });
            if (!r.ok) throw new Error(`IPinfo answered HTTP ${r.status}`);
            const buf = Buffer.from(await r.arrayBuffer());
            if (buf.length < 1024 || buf.length > MAX_BYTES) throw new Error(`an unlikely size (${buf.length} bytes)`);
            open(buf);
            fs.mkdirSync(dir, { recursive: true });
            const tmp = `${file}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, buf, { mode: 0o644 });
            fs.renameSync(tmp, file);
            log.log(`[IpLite] database refreshed (${Math.round(buf.length / 1048576)} MB, built ${builtAt || 'unknown'})`);
            return { ok: true, bytes: buf.length };
        })().catch((e) => { lastError = `refresh failed: ${String(e.message).replace(/token=[^&\s]+/g, 'token=…')}`; log.warn(`[IpLite] ${lastError}`); return { ok: false, reason: lastError }; })
            .finally(() => { refreshing = null; });
        return refreshing;
    }

    function stale() {
        try { return !fs.existsSync(file) || Date.now() - fs.statSync(file).mtimeMs > maxAgeMs; } catch { return true; }
    }

    function start() {
        loadFromDisk();
        if (stale()) refresh();
        timer = setInterval(() => { if (stale()) refresh(); }, 60 * 60 * 1000);
        if (timer.unref) timer.unref();
    }

    function stop() { if (timer) clearInterval(timer); timer = null; }

    /** → { country_code, country, continent_code, asn, as_name, as_domain, prefix } | null (unknown or not loaded). */
    function lookup(ip) {
        if (!db) return null;
        const hit = db.lookup(ip);
        if (!hit || !hit.data) return null;
        const d = hit.data;
        return {
            country_code: d.country_code || null, country: d.country || null, continent_code: d.continent_code || null,
            asn: d.asn || null, as_name: d.as_name || null, as_domain: d.as_domain || null, prefix: hit.prefix,
        };
    }

    function status() { return { loaded: !!db, loaded_at: loadedAt ? new Date(loadedAt).toISOString() : null, built_at: builtAt, error: lastError }; }

    return { start, stop, refresh, lookup, status, open, file, ATTRIBUTION };
}

module.exports = { createIpLite, ATTRIBUTION };
