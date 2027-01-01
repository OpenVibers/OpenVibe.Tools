'use strict';

// ═══════════════════════════════════════════════════════════════
// Net.OpenVibe — Network Tools API Routes
// Mounted at /api/net/*
// All tools: DNS, GeoIP, Whois/RDAP, Ping, Traceroute, SSL,
// Headers, Redirects, Port checks, and the Supertool Lookup.
// Uses free/keyless APIs by default; optional keys boost limits.
// ═══════════════════════════════════════════════════════════════

const express = require('express');
const dns = require('dns').promises;
const { URL } = require('url');
const net = require('net');
const { getNetConfig, NET_TOOLS } = require('./config');
const { createEgress, TargetRefused } = require('../../../_shared/egress');
const { createCache } = require('./cache');
const { createChecks } = require('./checks');
const { netError, kindOf } = require('./errors');
const { ask, withLast } = require('./upstream');

const HOUR = 60 * 60_000;
// The regional registries' RDAP servers, by name: the sentence says who keeps the address ("ARIN, which keeps this address, …").
const RIRS = { 'rdap.arin.net': 'ARIN', 'rdap.db.ripe.net': 'RIPE NCC', 'rdap.apnic.net': 'APNIC', 'rdap.lacnic.net': 'LACNIC', 'rdap.afrinic.net': 'AFRINIC' };
const DNS_METHOD = {
    A: 'resolve4', AAAA: 'resolve6', MX: 'resolveMx', TXT: 'resolveTxt', CNAME: 'resolveCname', NS: 'resolveNs', SOA: 'resolveSoa',
    PTR: 'resolvePtr', CAA: 'resolveCaa', SRV: 'resolveSrv', NAPTR: 'resolveNaptr',
};
const FALLBACK_DNS = ['1.1.1.1', '8.8.8.8'];   // the second try when the system resolver times out or fails
const IPAPI_FIELDS = 'status,message,country,countryCode,region,regionName,city,zip,lat,lon,timezone,isp,org,as,asname,reverse,query';

/**
 * Every tool here that connects to the target (ssl, headers, redirects, port, ping, lookup, and a
 * custom DNS server) goes through the shared SSRF guard: only public addresses, checked after DNS
 * and dialled as checked. `opts.egress` is for tests (a guard with a mock resolver and transports).
 *
 * `opts.guard` (apps/_shared/guard, the gateway's): each call is charged to its tool's descriptor
 * (tools-fetch or tools-probe × the caller's tier, weighted by cost), a principal needs the tool's
 * capability (tools.net.probe for port, ping, latency), every tool that reaches a target is throttled
 * per target across all callers (limits.perTargetPerMinute), and the port checker is capped per
 * request and per caller so it cannot sweep hosts or ranges. The throttle and the port caps apply in
 * report mode too. The pages call these routes without a session: people are counted by address.
 */
const { SPECS: NET_SPECS } = require('./descriptors');
const { createTracer, MODES: TRACE_MODES } = require('./trace');
const { tcpPing, pingStats } = require('./ping');

// endpoint ('/dns') → the descriptors served by it (dns, dig, nslookup, mx, txt, …)
const BY_ENDPOINT = new Map();
for (const spec of NET_SPECS) {
    if (!spec.route) continue;
    const ep = spec.route.path.replace(/^\/api\/net/, '');
    if (!BY_ENDPOINT.has(ep)) BY_ENDPOINT.set(ep, []);
    BY_ENDPOINT.get(ep).push(spec);
}

/** The tool a /api/net request runs: the host's own tool when it uses this endpoint, else the one named after it. */
function netToolOf(req) {
    const ep = `/${String(req.path || '').split('/')[1] || ''}`;
    const list = BY_ENDPOINT.get(ep);
    if (!list) return null;
    const host = req.ovHost && req.ovHost.tool;
    return (list.find(s => s.id === host) || list.find(s => s.id === ep.slice(1)) || list[0]).id;
}

/** The target a request names: /api/net/<endpoint>/<target> or ?target= (or ?url=). */
function netTargetOf(req) {
    const m = /^\/[a-z0-9]+\/(.+)$/i.exec(String(req.path || ''));
    if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
    return String(req.query.target || req.query.url || '');
}
// ── IPv4 / IPv6 arithmetic ─────────────────────────────────

const ipv4ToInt = (ip) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0) >>> 0;
const intToIpv4 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

/** The prefix length of `block` (a.b.c.d/n or v6::/n) when it holds `ip`, else -1. */
function prefixBits(ip, block) {
    const [base, p] = String(block).split('/');
    const n = Number(p);
    if (!Number.isInteger(n) || net.isIP(base) !== net.isIP(ip) || !net.isIP(ip)) return -1;
    if (net.isIPv4(ip)) { const m = n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0; return ((ipv4ToInt(ip) & m) >>> 0) === ((ipv4ToInt(base) & m) >>> 0) ? n : -1; }
    const big = (x) => BigInt(`0x${expand6(x).replace(/:/g, '')}`) >> BigInt(128 - n);
    return big(ip) === big(base) ? n : -1;
}

/** a.b.c.d/prefix → the subnet: network, broadcast, mask, usable range and counts (RFC 3021 for /31). */
function cidr4(ip, prefix) {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const network = (ipv4ToInt(ip) & mask) >>> 0;
    const broadcast = (network | (~mask >>> 0)) >>> 0;
    const total = 2 ** (32 - prefix);
    const p2p = prefix >= 31;
    return {
        cidr: `${intToIpv4(network)}/${prefix}`, prefix,
        network: intToIpv4(network), broadcast: p2p ? null : intToIpv4(broadcast),
        netmask: intToIpv4(mask), wildcard: intToIpv4(~mask >>> 0),
        firstUsable: intToIpv4(p2p ? network : network + 1), lastUsable: intToIpv4(p2p ? broadcast : broadcast - 1),
        total, usable: p2p ? total : total - 2,
    };
}

const V4_RANGES = [
    ['0.0.0.0/8', 'This network (reserved)'], ['10.0.0.0/8', 'Private (RFC 1918)'], ['100.64.0.0/10', 'Carrier-grade NAT (RFC 6598)'],
    ['127.0.0.0/8', 'Loopback'], ['169.254.0.0/16', 'Link-local'], ['172.16.0.0/12', 'Private (RFC 1918)'],
    ['192.0.0.0/24', 'IETF protocol assignments'], ['192.0.2.0/24', 'Documentation (TEST-NET-1)'], ['192.168.0.0/16', 'Private (RFC 1918)'],
    ['198.18.0.0/15', 'Benchmarking (RFC 2544)'], ['198.51.100.0/24', 'Documentation (TEST-NET-2)'], ['203.0.113.0/24', 'Documentation (TEST-NET-3)'],
    ['224.0.0.0/4', 'Multicast'], ['255.255.255.255/32', 'Broadcast'], ['240.0.0.0/4', 'Reserved (class E)'],
];

function ipv4Info(ip) {
    const first = Number(ip.split('.')[0]);
    const [cls, range] = first < 128 ? ['A', '0.0.0.0 - 127.255.255.255'] : first < 192 ? ['B', '128.0.0.0 - 191.255.255.255']
        : first < 224 ? ['C', '192.0.0.0 - 223.255.255.255'] : first < 240 ? ['D', '224.0.0.0 - 239.255.255.255'] : ['E', '240.0.0.0 - 255.255.255.255'];
    const n = ipv4ToInt(ip);
    const hit = V4_RANGES.find(([block]) => { const [base, p] = block.split('/'); const m = Number(p) === 0 ? 0 : (0xffffffff << (32 - Number(p))) >>> 0; return ((n & m) >>> 0) === ipv4ToInt(base); });
    const type = hit ? hit[1] : 'Public';
    return { class: cls, range, type, isPrivate: /Private|Carrier/.test(type), isLoopback: type === 'Loopback', isLinkLocal: type === 'Link-local', isPublic: type === 'Public' };
}

/** Any IPv6 text form (including an embedded IPv4 tail) → eight 4-digit groups. */
function expand6(ip) {
    let s = ip.toLowerCase().replace(/%.*$/, '');
    const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (v4) { const n = ipv4ToInt(v4[1]); s = s.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`; }
    const [head, tail] = s.split('::');
    const left = head ? head.split(':') : [];
    const right = tail !== undefined && tail ? tail.split(':') : [];
    const groups = tail !== undefined ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
    return groups.map(g => g.padStart(4, '0')).join(':');
}

/** Eight groups → RFC 5952 text: no leading zeros, the longest run of two or more zero groups as ::. */
function compress6(expanded) {
    const groups = expanded.split(':').map(g => g.replace(/^0+(?=.)/, ''));
    let best = [-1, 0];
    for (let i = 0; i < 8;) {
        if (groups[i] !== '0') { i++; continue; }
        let j = i; while (j < 8 && groups[j] === '0') j++;
        if (j - i > best[1] && j - i >= 2) best = [i, j - i];
        i = j;
    }
    if (best[0] < 0) return groups.join(':');
    return `${groups.slice(0, best[0]).join(':')}::${groups.slice(best[0] + best[1]).join(':')}`;
}

const V6_SCOPES = { 1: 'interface-local', 2: 'link-local', 4: 'admin-local', 5: 'site-local', 8: 'organization-local', 14: 'global' };
function ipv6Kind(expanded) {
    const g = expanded.split(':').map(x => parseInt(x, 16));
    const zeroTo = (k) => g.slice(0, k).every(x => x === 0);
    if (zeroTo(8)) return { type: 'Unspecified', scope: null, prefix: '::/128' };
    if (zeroTo(7) && g[7] === 1) return { type: 'Loopback', scope: 'host', prefix: '::1/128' };
    if (zeroTo(5) && g[5] === 0xffff) return { type: 'IPv4-mapped', scope: null, prefix: '::ffff:0:0/96' };
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) return { type: 'NAT64 (IPv4-translated)', scope: 'global', prefix: '64:ff9b::/96', global: true };
    if ((g[0] & 0xffc0) === 0xfe80) return { type: 'Link-local', scope: 'link', prefix: 'fe80::/10' };
    if ((g[0] & 0xfe00) === 0xfc00) return { type: 'Unique local (private)', scope: 'site', prefix: 'fc00::/7' };
    if ((g[0] & 0xff00) === 0xff00) return { type: 'Multicast', scope: V6_SCOPES[g[0] & 0xf] || 'reserved', prefix: 'ff00::/8' };
    if (g[0] === 0x2001 && g[1] === 0x0db8) return { type: 'Documentation', scope: null, prefix: '2001:db8::/32' };
    if (g[0] === 0x2001 && g[1] === 0) return { type: 'Teredo', scope: 'global', prefix: '2001::/32', global: true };
    if (g[0] === 0x2002) return { type: '6to4', scope: 'global', prefix: '2002::/16', global: true };
    if ((g[0] & 0xe000) === 0x2000) return { type: 'Global unicast', scope: 'global', prefix: '2000::/3', global: true };
    return { type: 'Reserved', scope: null, prefix: null };
}

/** A vCard field of an RDAP entity (fn, email, tel, adr), as the registry publishes it. */
function vcard(e, field) {
    const v = e && e.vcardArray && Array.isArray(e.vcardArray[1]) ? e.vcardArray[1].find((x) => x[0] === field) : null;
    return v || null;
}
const vtext = (e, field) => { const v = vcard(e, field); return v && typeof v[3] === 'string' ? v[3] : null; };

/**
 * What people look for first in an IP's record: who holds the network, its range, country and abuse contact.
 * ARIN nests the abuse contact inside the owner's entity, so every level is searched.
 */
function ipFacts(d) {
    const all = [];
    const walk = (list) => { for (const e of list || []) { all.push(e); walk(e.entities); } };
    walk(d.entities);
    const role = (r) => all.find((e) => (e.roles || []).includes(r)) || null;
    const owner = role('registrant') || role('administrative');
    const abuse = role('abuse');
    const adr = vcard(owner, 'adr');
    const country = d.country || (adr && ((Array.isArray(adr[3]) && adr[3][6]) || String((adr[1] && adr[1].label) || '').split('\n').pop().trim())) || null;
    return {
        owner: vtext(owner, 'fn'), name: d.name || null, handle: d.handle || null,
        range: d.startAddress && d.endAddress ? `${d.startAddress} – ${d.endAddress}` : null,
        cidr: (d.cidr0_cidrs || []).map((c) => `${c.v4prefix || c.v6prefix}/${c.length}`),
        country,
        abuse: abuse ? { name: vtext(abuse, 'fn'), email: vtext(abuse, 'email'), phone: vtext(abuse, 'tel') } : null,
    };
}

module.exports = function createNetRoutes(db, requireAuth, opts = {}) {
    const router = express.Router();
    const egress = opts.egress || createEgress();
    // Upstream answers are cached: ip-api's free tier is rate limited (and plain HTTP), RDAP and DoH
    // answers change slowly. Tests pass their own fetch.
    const fetchImpl = opts.fetch || fetch;
    const cache = opts.cache || createCache({ max: 5000, ttlMs: HOUR });
    const checks = createChecks({ egress, cache, ...(opts.resolverFor && { resolverFor: opts.resolverFor }), ...(opts.tlsUpgrade && { tlsUpgrade: opts.tlsUpgrade }) });
    const reverseDns = opts.reverse || ((ip) => dns.reverse(ip));
    // How long each outside question waits (the first try, and all tries together); tests make them short.
    const WAIT = { rdapFirst: 8000, rdapTotal: 13500, geoFirst: 5000, geoTotal: 9000, ...(opts.waits || {}) };
    // The DNS resolvers (servers: null = the system's); tests pass a fake.
    const dnsResolver = opts.dnsResolver || ((servers) => { const r = new dns.Resolver({ timeout: 2500, tries: 1 }); if (servers) r.setServers(servers); return r; });
    /** One DNS question: the system resolver, then at once two public ones when it times out or fails. */
    async function askDns(method, name) {
        try { return await dnsResolver(null)[method](name); } catch (err) {
            if (['no_such_name', 'bad_answer'].includes(kindOf(err))) throw err;
            try { return await dnsResolver(FALLBACK_DNS)[method](name); } catch (e2) { e2.who = 'The DNS servers'; throw e2; }
        }
    }
    /** A name's addresses (v4, v6 or v4 then v6): [] when it has none; throws when no resolver answered. */
    async function addressesOf(name, fam = 0) {
        const one = (m) => askDns(m, name).catch((err) => { if (kindOf(err) === 'no_such_name') return []; throw err; });
        const v4 = fam === 6 ? [] : await one('resolve4');
        return v4.length || fam === 4 ? v4 : one('resolve6');
    }
    const noAddress = (res, target) => failFrom(res, { netKind: 'no_such_name' }, target);
    const guard = opts.guard || null;
    // Traceroute and MTR (net/trace.js): mtr on the checked address; tests pass a tracer with a fake mtr.
    const tracer = opts.tracer || createTracer({ reverse: reverseDns });
    // Domain history (net/history.js, migration 0008): every domain the WHOIS and RDAP tools look up keeps its public
    // registration facts over time. index.js passes it, built on the tools database; without it nothing is kept.
    const history = opts.history || null;
    // Ping from several places (workers/places.js): index.js passes it; without it the server answers alone.
    const places = opts.places || null;

    // ── Helpers ──────────────────────────────────────────────

    /** Safely extract hostname from user input (domain, IP, or URL) */
    function parseTarget(input) {
        if (!input || typeof input !== 'string') return null;
        let t = input.trim();
        // Strip protocol if URL
        try {
            if (/^https?:\/\//i.test(t)) { t = new URL(t).hostname; }
        } catch {}
        // [IPv6] with or without a port
        const bracketed = /^\[([0-9a-f:.]+)\](?::\d+)?(?:\/.*)?$/i.exec(t);
        if (bracketed) t = bracketed[1];
        // Strip trailing dots, slashes
        t = t.replace(/\/.*$/, '').replace(/\.+$/, '').toLowerCase();
        // Strip port only if it looks like IPv4:port (not IPv6 which has multiple colons)
        if (!t.includes('::') && !t.includes(':')) {
            // IPv4 or domain without port
            t = t.replace(/:\d+$/, '');
        } else if (t.includes(':') && !/:.*:/.test(t)) {
            // Single colon: might be IPv4:port, strip digits after colon
            t = t.replace(/:\d+$/, '');
        }
        // Validate: must be an IP or a domain-like string
        if (/^[a-z0-9._:-]+$/.test(t) && t.length <= 253) return t;
        return null;
    }

    function isIP(str) { return net.isIP(str) !== 0; }

    /** Timed fetch wrapper */
    async function timedFetch(url, opts = {}, timeoutMs = 12000) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetchImpl(url, { ...opts, signal: controller.signal });
            return res;
        } finally { clearTimeout(timer); }
    }

    /**
     * Geolocation + network owner of an IP, in ip-api's shape: ipinfo.io over HTTPS with NET_IPINFO_TOKEN, then (or
     * else) ip-api.com's free tier (HTTP only). Cached an hour per IP; the last good answer kept a day.
     */
    function geoLookup(ip) {
        return withLast(cache, `geo:${ip}`, async () => {
            const c = cfg();
            const places = c.ipinfo.token ? [{ kind: 'ipinfo', url: `${c.ipinfo.baseUrl}/${encodeURIComponent(ip)}/json?token=${encodeURIComponent(c.ipinfo.token)}`, headers: { Accept: 'application/json' } }] : [];
            places.push({ kind: 'ipapi', url: `${c.ipapi.baseUrl}/json/${encodeURIComponent(ip)}?fields=${IPAPI_FIELDS}` });
            let r;
            try { r = await ask(fetchImpl, places, { firstMs: WAIT.geoFirst, totalMs: WAIT.geoTotal }); } catch (err) { err.who = 'The location service'; throw err; }
            const d = r.data || {};
            if (r.place.kind === 'ipapi') return r.ok ? d : { status: 'fail', message: 'no answer' };
            if (!r.ok || d.error) return { status: 'fail', message: 'no answer' };
            if (d.bogon) return { status: 'fail', message: 'reserved range', query: ip };
            const [lat, lon] = String(d.loc || '').split(',').map(Number);
            const org = d.org || '';
            const asMatch = /^(AS\d+)\s+(.*)$/.exec(org);
            return {
                status: 'success', query: d.ip || ip, country: d.country, countryCode: d.country, region: d.region, regionName: d.region,
                city: d.city, zip: d.postal, lat: Number.isFinite(lat) ? lat : undefined, lon: Number.isFinite(lon) ? lon : undefined,
                timezone: d.timezone, isp: asMatch ? asMatch[2] : org, org: asMatch ? asMatch[2] : org, as: org, asname: asMatch ? asMatch[2] : '', reverse: d.hostname || '',
            };
        }, (d) => (d && d.status === 'success' ? HOUR : 0));
    }
    /** A geo answer with status 'fail' → the sentence (ip-api says "private range", "reserved range", "invalid query"). */
    const geoFail = (data, ip) => (/private|reserved/i.test(String(data.message)) ? `${ip} is a private or reserved address: it has no public owner or location.` : `The location service has no answer for ${ip}.`);

    /** One of IANA's RDAP bootstrap files (dns, ipv4, ipv6) → [[keys, https URLs]]. Kept a day; [] if it fails. */
    function rdapBootstrap(kind) {
        return cache.wrap(`rdap:bootstrap:${kind}`, async () => {
            const url = cfg().rdap.bootstrapUrl.replace(/dns\.json$/, `${kind}.json`);
            const r = await ask(fetchImpl, [{ url, headers: { Accept: 'application/json', 'User-Agent': cfg().rdap.userAgent } }], { firstMs: Math.min(3000, WAIT.rdapFirst), totalMs: Math.min(3000, WAIT.rdapFirst) }).catch(() => null);
            if (!r || !r.ok || !Array.isArray(r.data.services)) return [];
            return r.data.services.map(([keys, urls]) => {
                const all = (urls || []).map((u) => String(u).replace(/\/?$/, '/'));
                const https = all.filter((u) => /^https:/i.test(u));
                return [(keys || []).map((k) => String(k).toLowerCase()), https.length ? https : all];
            });
        }, (m) => (m.length ? 24 * HOUR : 0));
    }

    /** The registry's RDAP base URLs for a domain's TLD, or for the smallest block holding an IP. */
    async function rdapBases(type, target) {
        if (type === 'domain') {
            const tld = target.split('.').pop();
            const hit = (await rdapBootstrap('dns')).find(([keys]) => keys.includes(tld));
            return hit ? hit[1] : [];
        }
        let best = [], bits = -1;
        for (const [keys, urls] of await rdapBootstrap(net.isIPv4(target) ? 'ipv4' : 'ipv6')) {
            for (const k of keys) { const n = prefixBits(target, k); if (n > bits) { best = urls; bits = n; } }
        }
        return best;
    }

    /**
     * RDAP for a domain or an IP. → { ok, status, data, cachedAt? }. Asked of the registry from IANA's bootstrap
     * first (8 s), then at once of its other URL or rdap.org, inside the tool's 15 s. 200s are kept an hour, 404s
     * ten minutes; when every place fails, the last good answer of the day is given with cachedAt.
     */
    function rdapLookup(type, target) {
        return withLast(cache, `rdap:${type}:${target}`, async () => {
            const t0 = Date.now();
            const headers = { Accept: 'application/rdap+json, application/json', 'User-Agent': cfg().rdap.userAgent };
            const bases = await rdapBases(type, target);
            const path = `${type}/${encodeURIComponent(target)}`;
            const urls = [...new Set([...bases.map((b) => `${b}${path}`), `${cfg().rdap.baseUrl}/${path}`])];
            const rir = bases[0] ? RIRS[new URL(bases[0]).hostname] : null;
            const who = type === 'ip' ? (rir ? `${rir}, which keeps this address,` : 'The registry that keeps this address') : `The .${target.split('.').pop()} registry`;
            try {
                const r = await ask(fetchImpl, urls.map((url) => ({ url, headers })), { firstMs: WAIT.rdapFirst, totalMs: WAIT.rdapTotal - (Date.now() - t0) });
                return { ok: r.ok, status: r.status, data: r.ok ? r.data : null };
            } catch (err) { err.who = who; throw err; }
        }, (v) => (v.ok ? HOUR : v.status === 404 ? 10 * 60_000 : 0));
    }

    /** DNS-over-HTTPS (Google JSON API) for one name and type. Kept for the answers' TTL (30 s – 5 min). */
    function dohQuery(name, type) {
        return cache.wrap(`doh:${type}:${name}`, async () => {
            const r = await timedFetch(`${cfg().doh.google}?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, { headers: { Accept: 'application/dns-json' } });
            const data = await r.json();
            return (data.Answer || []).map(a => ({ name: a.name, type: a.type, TTL: a.TTL, data: a.data }));
        }, (answers) => Math.min(300, Math.max(30, ...answers.map(a => a.TTL || 0))) * 1000);
    }

    function ok(res, data) { return res.json({ ok: true, ...data }); }
    function fail(res, msg, status = 400, code) { return res.status(status).json({ ok: false, error: msg, ...(code ? { code } : {}) }); }

    /**
     * A failure → its answer. A guard refusal (403) and our own 4xx sentences stay as they are; anything else goes
     * through the table (net/errors.js) about `who`: the service asked (err.who), else the target. Never err.message.
     */
    function failFrom(res, err, who) {
        if (err instanceof TargetRefused) return fail(res, err.message, 403, err.code);
        if (err && err.status >= 400 && err.status < 500 && !err.cause) return fail(res, err.message, err.status);
        const e = netError(err, (err && err.who) || who || 'The service we asked');
        return fail(res, e.message, e.status, e.code);
    }
    /** The host a target names ("https://a.example/x" → a.example), for the sentence. */
    function whoOf(t) {
        const s = String(t || '').trim();
        try { return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.replace(/^\[|\]$/g, '') || 'The site'; } catch { return 'The site'; }
    }

    /** A custom DNS server must be a public IP (optionally with a port). → 'ip' / 'ip:port', or throws. */
    function checkDnsServer(raw) {
        const s = String(raw).trim();
        const m = /^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/i.exec(s) || (net.isIP(s) ? [s, s, null] : /^([0-9.]+):(\d{1,5})$/.exec(s));
        if (!m || !net.isIP(m[1])) throw Object.assign(new Error('The DNS server must be an IP address'), { status: 400 });
        const port = m[2] ? parseInt(m[2], 10) : null;
        if (port !== null && (port < 1 || port > 65535)) throw Object.assign(new Error('Invalid DNS server port'), { status: 400 });
        if (!egress.isAllowed(m[1])) throw new TargetRefused(`${m[1]} is not a public internet address; the network tools only reach public hosts`);
        if (port === null) return m[1];
        return net.isIPv6(m[1]) ? `[${m[1]}]:${port}` : `${m[1]}:${port}`;
    }

    /** Get config (live — reads DB each time for admin changes) */
    function cfg() { return getNetConfig(db); }

    // ── Guard: who may run it, its quota, the per-target throttle (sign-in was read by the app) ──
    if (guard) {
        router.use((req, res, next) => {
            const id = netToolOf(req);
            if (!id) return next();
            req.netTool = id;
            if (!guard.capabilityRule(req, res, guard.tool(id))) return undefined;
            return next();
        });
        router.use(guard.toolQuota((req) => req.netTool));
        router.use((req, res, next) => {
            const d = req.netTool && guard.tool(req.netTool);
            if (!d || !d.egress || !(d.limits && d.limits.perTargetPerMinute)) return next();
            const t = netTargetOf(req);
            if (t && !guard.target(req, res, { tool: d.id, target: t })) return undefined;
            return next();
        });
    }

    // ── Tool list endpoint ───────────────────────────────────
    router.get('/tools', (_req, res) => {
        ok(res, { tools: NET_TOOLS, regions: cfg().probeRegions });
    });

    // ═══════════════════════════════════════════════════════════
    // IP Info / GeoIP / ISP / ASN / MyIP
    // ═══════════════════════════════════════════════════════════

    // The address Express resolved through `trust proxy` (one nginx hop, which sets X-Forwarded-For
    // from $remote_addr). The first X-Forwarded-For entry is whatever the client sent: never used.
    router.get('/myip', (req, res) => {
        const ip = String(req.ip || req.socket.remoteAddress || '').replace(/^::ffff:(?=\d+\.)/, '');
        ok(res, { ip, version: net.isIP(ip) || null });
    });

    router.get('/ip/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a valid domain or IP');
            // The offline source (12-13): the IPinfo Lite file on this machine, no resolver and no outside service.
            if (req.query.source === 'offline') {
                if (!isIP(target)) return fail(res, 'The offline source takes an IP address, not a name');
                const lite = opts.ipLite || null;
                if (!lite || !lite.status().loaded) return fail(res, 'The offline IP database is not loaded on this machine yet');
                const hit = lite.lookup(target);
                return ok(res, {
                    ip: target, hostname: null, reverse: null, source: 'offline', attribution: lite.ATTRIBUTION,
                    geo: { country: hit ? hit.country : null, countryCode: hit ? hit.country_code : null, continentCode: hit ? hit.continent_code : null },
                    network: { as: hit ? hit.asn : null, asname: hit ? hit.as_name : null, domain: hit ? hit.as_domain : null, prefix: hit ? hit.prefix : null },
                });
            }

            // Resolve domain → IP if needed (try IPv4 first, then IPv6)
            let ip = target;
            let hostname = null;
            if (!isIP(target)) {
                const addrs = await addressesOf(target);
                if (!addrs.length) return noAddress(res, target);
                ip = addrs[0];
                hostname = target;
            }

            // GeoIP (ipinfo with a token, else ip-api.com; cached)
            const data = await geoLookup(ip);

            if (data.status === 'fail') return /private|reserved/i.test(String(data.message)) ? fail(res, geoFail(data, ip)) : fail(res, geoFail(data, ip), 502, 'tools.net.upstream_error');

            ok(res, {
                ip: data.query || ip,
                hostname: hostname || data.reverse || null,
                geo: {
                    country: data.country,
                    countryCode: data.countryCode,
                    region: data.regionName,
                    regionCode: data.region,
                    city: data.city,
                    zip: data.zip,
                    lat: data.lat,
                    lon: data.lon,
                    timezone: data.timezone,
                },
                network: {
                    isp: data.isp,
                    org: data.org,
                    as: data.as,
                    asname: data.asname,
                },
                reverse: data.reverse || null,
            });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // IPv4 Lookup & CIDR calculator: a CIDR block (a.b.c.d/nn) gives the subnet; an address gives its
    // class, what kind of range it is in, and (for public addresses) the owner and location.
    router.get('/ipv4/:target?', async (req, res) => {
        try {
            const rawTarget = String(req.params.target || req.query.target || '').trim();
            const block = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(rawTarget);
            if (block) {
                const prefix = Number(block[2]);
                if (net.isIP(block[1]) !== 4 || prefix > 32) return fail(res, 'Enter a CIDR block like 192.168.1.0/24');
                return ok(res, { ip: block[1], cidr: cidr4(block[1], prefix), ipv4: ipv4Info(block[1]) });
            }
            const target = parseTarget(rawTarget);
            if (!target) return fail(res, 'Please provide a valid IPv4 address, CIDR block or domain');

            let ip = target;
            let hostname = null;
            if (!isIP(target)) {
                const addrs = await addressesOf(target, 4);
                if (!addrs.length) return noAddress(res, target);
                ip = addrs[0];
                hostname = target;
            }
            if (net.isIP(ip) !== 4) return fail(res, `${ip} is not a valid IPv4 address`);

            const out = { ip, hostname, ipv4: ipv4Info(ip), cidr: cidr4(ip, 32) };
            // Private and reserved addresses have no public owner or location.
            if (!egress.isAllowed(ip)) return ok(res, { ...out, note: 'A private or reserved address: it has no public owner or location.' });

            const data = await geoLookup(ip);   // ipinfo with a token, else ip-api.com; cached
            if (data.status === 'fail') return ok(res, { ...out, note: geoFail(data, ip) });
            ok(res, {
                ...out,
                hostname: hostname || data.reverse || null,
                geo: {
                    country: data.country, countryCode: data.countryCode, region: data.regionName, regionCode: data.region,
                    city: data.city, zip: data.zip, lat: data.lat, lon: data.lon, timezone: data.timezone,
                },
                network: { isp: data.isp, org: data.org, as: data.as, asname: data.asname },
                reverse: data.reverse || null,
            });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // IPv6 Lookup: full and compressed notation, what kind of address it is, reverse DNS, and the owner
    // of a global address.
    router.get('/ipv6/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a valid IPv6 address or domain');

            let ip = target;
            let hostname = null;
            if (!isIP(target)) {
                const addrs = await addressesOf(target, 6);
                if (!addrs.length) return noAddress(res, target);
                ip = addrs[0];
                hostname = target;
            }
            if (net.isIP(ip) !== 6) return fail(res, `${ip} is not a valid IPv6 address`);

            const expanded = expand6(ip);
            const kind = ipv6Kind(expanded);
            const hostnames = await reverseDns(ip).catch(() => []);
            const out = {
                ip: compress6(expanded), hostname: hostname || hostnames[0] || null,
                ipv6: { type: kind.type, scope: kind.scope, prefix: kind.prefix, expanded, compressed: compress6(expanded), ptr: hostnames[0] || null },
            };
            if (kind.global && egress.isAllowed(ip)) {
                const data = await geoLookup(ip).catch(() => null);
                if (data && data.status === 'success') {
                    out.network = { isp: data.isp, org: data.org, as: data.as, asname: data.asname };
                    out.geo = { country: data.country, countryCode: data.countryCode, region: data.regionName, city: data.city, timezone: data.timezone };
                }
            }
            ok(res, out);
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // DNS Lookup
    // ═══════════════════════════════════════════════════════════

    router.get('/dns/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a domain');
            const types = (req.query.types || 'A,AAAA,MX,TXT,CNAME,NS,SOA').split(',').map(t => t.trim().toUpperCase());
            const c = cfg();
            const validTypes = types.filter(t => c.dnsTypes.includes(t));
            if (!validTypes.length) return fail(res, 'No valid record types specified');

            let server = null; // custom DNS server — public IPs only
            if (req.query.server) {
                try { server = checkDnsServer(req.query.server); } catch (err) { return failFrom(res, err); }
            }
            const results = {};

            // Optionally try DNS-over-HTTPS for cleaner results
            const useDoh = req.query.doh === '1' || req.query.doh === 'true';

            // Every type at once. The system resolver gets 2.5 s; a time-out or a failing server is asked again at once of
            // two public resolvers (not when the person chose the server: then the answer is that server's).
            const one = async (type) => {
                if (useDoh || !DNS_METHOD[type]) return dohQuery(target, type);
                return server ? dnsResolver([server])[DNS_METHOD[type]](target) : askDns(DNS_METHOD[type], target);
            };
            const answers = await Promise.all(validTypes.map((type) => one(type).catch((err) => {
                if (err && err.code === 'ENODATA') return { error: `${target} has no ${type} records.`, code: 'tools.net.no_records' };
                const e = netError(err, kindOf(err) === 'no_such_name' ? target : 'The DNS servers');
                return { error: e.message, code: e.code };
            })));
            validTypes.forEach((type, i) => { results[type] = answers[i]; });

            ok(res, { target, server: server || 'system', records: results });
        } catch (err) {
            failFrom(res, err, 'The DNS servers');
        }
    });

    // ═══════════════════════════════════════════════════════════
    // Reverse DNS
    // ═══════════════════════════════════════════════════════════

    router.get('/rdns/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide an IP or domain');

            let ip = target;
            if (!isIP(target)) {
                // Try both A (IPv4) and AAAA (IPv6) records
                const addrs = await addressesOf(target);
                if (!addrs.length) return noAddress(res, target);
                ip = addrs[0];
            }

            // a reverse lookup works for both IPv4 and IPv6
            const hostnames = await reverseDns(ip).catch(() => []);
            ok(res, { ip, hostnames, ptr: hostnames[0] || null });
        } catch (err) {
            failFrom(res, err, 'The DNS servers');
        }
    });

    // ═══════════════════════════════════════════════════════════
    // RDAP (modern Whois replacement)
    // ═══════════════════════════════════════════════════════════

    router.get('/rdap/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a domain or IP');
            // RDAP queries: domain → /domain/, IP → /ip/ (cached)
            const rdapType = isIP(target) ? 'ip' : 'domain';
            if (rdapType === 'domain' && !/^[^\s./]+(\.[^\s./]+)+$/u.test(target)) return fail(res, 'Enter a full domain name (like example.com) or an IP address');
            const r = await rdapLookup(rdapType, target);

            if (r.status === 404) return fail(res, `There is no registration record for ${target}. Check the spelling, or it may not be registered.`, 404, 'tools.net.no_record');
            if (!r.ok) return fail(res, 'The registry would not give out this record. Try again later.', 502, 'tools.net.upstream_refused');
            const data = r.data;
            // Kept in the domain's history without holding the answer up (a failure only logs).
            if (rdapType === 'domain' && history) history.record(target, data).catch(() => {});

            // Extract key fields from RDAP response
            const summary = {
                handle: data.handle || null,
                name: data.name || data.ldhName || target,
                status: data.status || [],
                events: (data.events || []).map(e => ({ action: e.eventAction, date: e.eventDate })),
                entities: (data.entities || []).map(e => ({
                    handle: e.handle,
                    roles: e.roles || [],
                    name: e.vcardArray?.[1]?.find(v => v[0] === 'fn')?.[3] || null,
                })),
                nameservers: (data.nameservers || []).map(ns => ns.ldhName || ns.unicodeName),
                port43: data.port43 || null,
                links: (data.links || []).filter(l => l.rel === 'self' || l.rel === 'related').map(l => l.href),
                ...(rdapType === 'ip' && { network: ipFacts(data) }),
            };

            ok(res, { target, type: rdapType, summary, raw: data, ...(r.cachedAt && { cachedAt: r.cachedAt }) });
        } catch (err) {
            failFrom(res, err, 'The registry');
        }
    });

    // Whois alias — uses RDAP under the hood
    router.get('/whois/:target?', async (req, res) => {
        // Rewrite to RDAP
        req.params.target = req.params.target || req.query.target;
        req.url = `/rdap/${req.params.target || ''}${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`;
        router.handle(req, res);
    });

    // ═══════════════════════════════════════════════════════════
    // SSL / TLS Certificate Check
    // ═══════════════════════════════════════════════════════════

    router.get('/ssl/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a domain');
            const port = parseInt(req.query.port) || 443;
            if (port < 1 || port > 65535) return fail(res, 'Invalid port');

            // Resolve + check, then handshake with the checked address (SNI = the name).
            const dest = await egress.resolve(target, { prefer: 4 });
            const ip = dest.address;
            const cert = await egress.tlsHandshake(dest, port, { timeoutMs: 10000 });

            const c = cert.cert;
            const now = Date.now();
            const validFrom = new Date(c.valid_from);
            const validTo = new Date(c.valid_to);
            const daysLeft = Math.ceil((validTo - now) / 86400000);

            // Extract SAN list
            const sans = c.subjectaltname ? c.subjectaltname.split(', ').map(s => s.replace('DNS:', '')) : [];

            // Build chain
            const chain = [];
            let current = c;
            const seen = new Set();
            while (current && !seen.has(current.fingerprint256)) {
                seen.add(current.fingerprint256);
                chain.push({
                    subject: current.subject?.CN || '',
                    issuer: current.issuer?.CN || '',
                    serialNumber: current.serialNumber,
                    fingerprint: current.fingerprint256,
                    validFrom: current.valid_from,
                    validTo: current.valid_to,
                });
                current = current.issuerCertificate;
            }

            ok(res, {
                target,
                ip,
                port,
                protocol: cert.protocol,
                cipher: cert.cipher ? { name: cert.cipher.name, version: cert.cipher.version } : null,
                certificate: {
                    subject: c.subject,
                    issuer: c.issuer,
                    serialNumber: c.serialNumber,
                    validFrom: c.valid_from,
                    validTo: c.valid_to,
                    daysLeft,
                    isExpired: daysLeft < 0,
                    isExpiringSoon: daysLeft >= 0 && daysLeft <= 30,
                    sans,
                    fingerprint: c.fingerprint256,
                },
                chain,
            });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // HTTP Headers
    // ═══════════════════════════════════════════════════════════

    router.get('/headers/:target?', async (req, res) => {
        try {
            let target = (req.params.target || req.query.target || '').trim();
            if (!target) return fail(res, 'Please provide a URL or domain');
            if (!/^https?:\/\//.test(target)) target = `https://${target}`;

            const ua = String(req.query.ua || 'Mozilla/5.0 (compatible; Net.OpenVibe/1.0)').replace(/[\r\n]/g, ' ').slice(0, 300);
            const start = Date.now();
            // One hop, not followed (the Redirects tool shows the chain).
            const r = await egress.request(target, { method: 'HEAD', headers: { 'User-Agent': ua }, timeoutMs: 12000 });
            const elapsed = Date.now() - start;

            const headers = r.headers;

            // Security header analysis
            const security = {
                hasHSTS: !!headers['strict-transport-security'],
                hasCSP: !!headers['content-security-policy'],
                hasXCTO: !!headers['x-content-type-options'],
                hasXFO: !!headers['x-frame-options'],
                hasRP: !!headers['referrer-policy'],
                hasPermissions: !!headers['permissions-policy'],
            };
            const securityScore = Object.values(security).filter(Boolean).length;

            ok(res, {
                url: target,
                status: r.status,
                statusText: r.statusText,
                headers,
                timing: { ms: elapsed },
                security,
                securityScore: `${securityScore}/6`,
                server: headers['server'] || null,
                poweredBy: headers['x-powered-by'] || null,
                contentType: headers['content-type'] || null,
            });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // Redirect Chain
    // ═══════════════════════════════════════════════════════════

    router.get('/redirects/:target?', async (req, res) => {
        try {
            let target = (req.params.target || req.query.target || '').trim();
            if (!target) return fail(res, 'Please provide a URL or domain');
            if (!/^https?:\/\//.test(target)) target = `https://${target}`;

            const chain = [];
            let current = target;
            const maxHops = 15;

            let refused = null;
            for (let i = 0; i < maxHops; i++) {
                const start = Date.now();
                let r;
                try {
                    // Every hop goes through the guard again: a public site redirecting to an
                    // internal address stops here, before anything connects to it.
                    r = await egress.request(current, {
                        method: 'HEAD',
                        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Net.OpenVibe/1.0)' },
                        timeoutMs: 12000,
                    });
                } catch (err) {
                    if (i === 0) throw err;
                    if (!(err instanceof TargetRefused) && !(err && err.status === 400)) throw err;
                    if (err instanceof TargetRefused) refused = err.message;
                    chain.push({ url: current, status: null, refused: err instanceof TargetRefused, error: err.message, ms: Date.now() - start });
                    break;
                }
                const elapsed = Date.now() - start;

                chain.push({
                    url: current,
                    status: r.status,
                    statusText: r.statusText,
                    location: r.headers.location || null,
                    server: r.headers.server || null,
                    ms: elapsed,
                });

                if (r.status >= 300 && r.status < 400 && r.headers.location) {
                    current = new URL(r.headers.location, current).href;
                } else {
                    break;
                }
            }

            ok(res, {
                originalUrl: target,
                finalUrl: chain[chain.length - 1]?.url || target,
                hops: chain.length,
                chain,
                ...(refused ? { stopped: refused } : {}),
            });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // Port Check
    // ═══════════════════════════════════════════════════════════

    router.get('/port/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a host');

            const portsStr = String(req.query.ports || '80,443,22,21,25,53,3306,5432,8080,8443');
            const ports = [...new Set(portsStr.split(',').map(p => parseInt(p.trim(), 10)).filter(p => p > 0 && p <= 65535))];
            if (!ports.length) return fail(res, 'No valid ports specified');
            if (ports.length > 20) return fail(res, 'At most 20 ports per check');
            // Per caller: at most so many ports and so many different hosts in ten minutes (a hard limit).
            if (guard && !guard.portScan(req, res, { tool: req.netTool || 'port', target, ports })) return undefined;

            // Resolve + check; every probe dials the checked address.
            const dest = await egress.resolve(target, { prefer: 4 });
            const ip = dest.address;

            const results = await Promise.all(ports.map(port =>
                egress.tcpProbe(ip, port, { timeoutMs: 5000 }).then(r => ({ port, status: r.status, ms: r.ms }))));

            ok(res, { target, ip, ports: results });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // Ping (from this server)
    // ═══════════════════════════════════════════════════════════

    router.get('/ping/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a host');
            const count = Math.min(parseInt(req.query.count) || 4, 10);

            // Resolve + check; every ping dials the checked address.
            const dest = await egress.resolve(target, { prefer: 4 });
            const ip = dest.address;

            // TCP ping (more reliable than ICMP from Node.js + doesn't require root), from this server and at the same
            // time from every official node we placed (workers/places.js). The guard above counted this request once.
            // The server's own answer stays at the top, as before; `places` has one row a place, the server first.
            const here = async () => { const results = await tcpPing(egress, ip, count); return { ip, results, stats: pingStats(results) }; };
            const { own, rows } = places ? await places.around('net.ping', { target, count }, here)
                : await here().then((o) => ({ own: o, rows: [{ place: 'OpenVibe server', on: 'server', ok: true, ...o }] }));

            ok(res, { target, ip, count, results: own.results, stats: own.stats, places: rows });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // Traceroute and MTR (from this server and every placed node; net/trace.js)
    // ═══════════════════════════════════════════════════════════

    for (const [endpoint, mode] of [['/trace', 'trace'], ['/mtr', 'mtr']]) {
        router.get(`${endpoint}/:target?`, async (req, res) => {
            try {
                const target = parseTarget(req.params.target || req.query.target);
                if (!target) return fail(res, 'Please provide a host');
                // Resolve + check; mtr is given the checked address, never the name.
                const family = req.query.v === '6' ? 6 : 4;
                const dest = await egress.resolve(target, { prefer: family });
                // From the nodes too, at the same time (workers/places.js): a node's path starts at its first public
                // hop. The server's own route stays at the top, as before; `places` has one row a place.
                const here = async () => ({ ip: dest.address, ...(await tracer.run(mode, dest)) });
                const { own, rows } = places ? await places.around(`net.${mode}`, { target, family }, here, { timeoutMs: TRACE_MODES[mode].timeoutMs + 5000 })
                    : await here().then((o) => ({ own: o, rows: [{ place: 'OpenVibe server', on: 'server', ok: true, ...o }] }));
                ok(res, { target, ip: dest.address, family: net.isIP(dest.address), hops: own.hops, reached: own.reached, probes: own.probes, places: rows });
            } catch (err) {
                if (err && err.code === 'busy') { res.set('Retry-After', '10'); return fail(res, err.message, 503, 'busy'); }
                if (err && err.code === 'trace_timeout') return fail(res, 'The trace took too long and was stopped. Try again in a moment.', 502, err.code);
                failFrom(res, err, whoOf(req.params.target || req.query.target));
            }
        });
    }

    // ═══════════════════════════════════════════════════════════
    // Supertool Lookup (combines multiple tools)
    // ═══════════════════════════════════════════════════════════

    router.get('/lookup/:target?', async (req, res) => {
        try {
            const target = parseTarget(req.params.target || req.query.target);
            if (!target) return fail(res, 'Please provide a domain, IP, or URL');

            // Internal targets are refused outright; a name that does not resolve still gets DNS/RDAP.
            try { await egress.resolve(target); } catch (err) { if (err instanceof TargetRefused) return failFrom(res, err); }

            // Run multiple lookups in parallel
            const [ipResult, dnsResult, rdapResult, sslResult, headersResult, rdnsResult] = await Promise.allSettled([
                // IP/Geo
                (async () => {
                    let ip = target;
                    if (!isIP(target)) {
                        const addrs = await addressesOf(target, 4).catch(() => []);
                        if (addrs.length) ip = addrs[0]; else return null;
                    }
                    const data = await geoLookup(ip);
                    if (data.status === 'fail') return null;
                    return data;
                })(),
                // DNS
                (async () => {
                    if (isIP(target)) return null;
                    const types = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME'];
                    const found = await Promise.all(types.map((type) => askDns(DNS_METHOD[type], target).catch(() => [])));
                    return Object.fromEntries(types.map((type, i) => [type, found[i]]));
                })(),
                // RDAP
                (async () => {
                    const r = await rdapLookup(isIP(target) ? 'ip' : 'domain', target);
                    return r.ok ? r.data : null;
                })(),
                // SSL (domain only)
                (async () => {
                    if (isIP(target)) return null;
                    try {
                        const dest = await egress.resolve(target, { prefer: 4 });
                        const { cert: c, protocol: proto } = await egress.tlsHandshake(dest, 443, { timeoutMs: 8000, detailed: false });
                        const validTo = new Date(c.valid_to);
                        return {
                            subject: c.subject?.CN,
                            issuer: c.issuer?.CN || c.issuer?.O,
                            validFrom: c.valid_from,
                            validTo: c.valid_to,
                            daysLeft: Math.ceil((validTo - Date.now()) / 86400000),
                            protocol: proto,
                            sans: c.subjectaltname ? c.subjectaltname.split(', ').map(s => s.replace('DNS:', '')).slice(0, 10) : [],
                        };
                    } catch { return null; }
                })(),
                // Headers (redirects followed, each hop re-checked)
                (async () => {
                    if (isIP(target)) return null;
                    const url = `https://${target}`;
                    const start = Date.now();
                    const r = await egress.follow(url, { method: 'HEAD', headers: { 'User-Agent': 'Net.OpenVibe/1.0' }, timeoutMs: 12000, maxRedirects: 5 });
                    const ms = Date.now() - start;
                    const headers = r.headers;
                    return { status: r.status, ms, headers, server: headers['server'] || null };
                })(),
                // Reverse DNS
                (async () => {
                    let ip = target;
                    if (!isIP(target)) {
                        const addrs = await addressesOf(target, 4).catch(() => []);
                        if (addrs.length) ip = addrs[0]; else return null;
                    }
                    const hostnames = await reverseDns(ip).catch(() => []);
                    return { ip, hostnames };
                })(),
            ]);

            // Build summary
            const ipData = ipResult.status === 'fulfilled' ? ipResult.value : null;
            const dnsData = dnsResult.status === 'fulfilled' ? dnsResult.value : null;
            const rdapData = rdapResult.status === 'fulfilled' ? rdapResult.value : null;
            const sslData = sslResult.status === 'fulfilled' ? sslResult.value : null;
            const headersData = headersResult.status === 'fulfilled' ? headersResult.value : null;
            const rdnsData = rdnsResult.status === 'fulfilled' ? rdnsResult.value : null;

            // Quick status badges
            const badges = [];
            if (ipData) badges.push(`📍 ${ipData.city || ipData.country || 'Unknown location'}`);
            if (ipData?.isp) badges.push(`🏢 ${ipData.isp}`);
            if (sslData) {
                if (sslData.daysLeft < 0) badges.push('🔴 SSL expired');
                else if (sslData.daysLeft <= 30) badges.push(`🟡 SSL expires in ${sslData.daysLeft}d`);
                else badges.push(`🟢 SSL ok (${sslData.daysLeft}d left)`);
            }
            if (headersData) badges.push(`${headersData.status < 400 ? '🟢' : '🔴'} HTTP ${headersData.status}`);
            if (dnsData?.MX?.length) badges.push('✉️ MX present');
            if (rdnsData?.hostnames?.length) badges.push(`🔄 PTR: ${rdnsData.hostnames[0]}`);

            ok(res, {
                target,
                badges,
                ip: ipData ? {
                    address: ipData.query,
                    country: ipData.country,
                    countryCode: ipData.countryCode,
                    region: ipData.regionName,
                    city: ipData.city,
                    lat: ipData.lat,
                    lon: ipData.lon,
                    timezone: ipData.timezone,
                    isp: ipData.isp,
                    org: ipData.org,
                    as: ipData.as,
                    asname: ipData.asname,
                } : null,
                dns: dnsData,
                rdap: rdapData ? {
                    name: rdapData.name || rdapData.ldhName,
                    status: rdapData.status,
                    events: (rdapData.events || []).map(e => ({ action: e.eventAction, date: e.eventDate })),
                    nameservers: (rdapData.nameservers || []).map(ns => ns.ldhName),
                    entities: (rdapData.entities || []).slice(0, 5).map(e => ({
                        roles: e.roles, handle: e.handle,
                    })),
                } : null,
                ssl: sslData,
                headers: headersData,
                reverseDns: rdnsData,
            });
        } catch (err) {
            failFrom(res, err, whoOf(req.params.target || req.query.target));
        }
    });

    // ═══════════════════════════════════════════════════════════
    // Website, mail and DNS checks (server/net/checks.js)
    // ═══════════════════════════════════════════════════════════

    const raw = (req) => String(req.params.target || req.query.target || '').trim();
    const host = (req) => { const t = parseTarget(raw(req)); if (!t) throw Object.assign(new Error('Please provide a domain or IP'), { status: 400 }); return t; };
    const run = (_label, fn) => async (req, res) => {
        try { ok(res, await fn(req)); } catch (err) { failFrom(res, err, whoOf(raw(req))); }
    };

    router.get('/robots/:target?', run('robots.txt check', (req) => checks.robots(raw(req), { path: req.query.path, ua: req.query.ua })));
    router.get('/sitemap/:target?', run('Sitemap check', (req) => checks.sitemap(raw(req))));
    router.get('/uptime/:target?', run('Uptime check', (req) => checks.uptime(raw(req))));
    router.get('/smtp/:target?', run('SMTP test', (req) => checks.smtp(host(req), { port: req.query.port })));
    router.get('/blacklist/:target?', run('Blacklist check', (req) => checks.blacklist(host(req))));
    router.get('/dnsprop/:target?', run('DNS propagation check', (req) => checks.dnsprop(host(req), { type: req.query.type })));
    router.get('/reputation/:target?', run('Reputation check', (req) => checks.reputation(host(req), { rdap: rdapLookup, reverse: reverseDns })));

    return router;
};

module.exports.helpers = { cidr4, ipv4Info, expand6, compress6, ipv6Kind };
