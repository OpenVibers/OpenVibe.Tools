'use strict';
// Network tools try again by themselves and say in plain words what went wrong (12-31: whois of 208.113.134.124 said
// "Lookup failed · This operation was aborted"). Fakes time out once, twice, answer 429, 500 and rubbish; the last
// good answer of the day is given with its time; every net route's error path says a sentence of the table
// (net/errors.js), never an error's own message. Nothing here touches a real network.
const assert = require('assert');
const { EventEmitter } = require('events');
const express = require('express');
const { createEgress } = require('../../_shared/egress');
const createNetRoutes = require('../server/net/routes');
const { createCache } = require('../server/net/cache');
const { ask } = require('../server/net/upstream');
const { netError, kindOf, KINDS } = require('../server/net/errors');
const { SPECS } = require('../server/net/descriptors');

const HOUR = 3600_000;
const aborted = () => new DOMException('This operation was aborted', 'AbortError');
/** A fetch answer: JSON, or rubbish that does not parse. */
const answer = (status, body) => ({ ok: status < 400, status, json: async () => (body === 'rubbish' ? JSON.parse('<html>rubbish') : body) });
/** Never answers; rejects as fetch does when its signal aborts. */
const hang = (opts) => new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(aborted()), { once: true }));
// Said to a person or an API caller, this is machine text.
const MACHINE = /aborted|ECONN|ENOTFOUND|ENODATA|ETIME|ESERVFAIL|EAI_|UND_ERR|hang up|fetch failed|self-signed certificate|DEPTH_ZERO|mtr:|upstream HTTP|unreadable answer|Unexpected token|SyntaxError/i;
const SENTENCE = new RegExp(`^(?:${Object.values(KINDS).map((k) => k.say('\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\u0000', '.+')).join('|')})$`);

// An ARIN-shaped record: the abuse contact sits inside the owner's entity; the country only in the owner's address.
const ARIN = {
    objectClassName: 'ip network', handle: 'NET-208-113-128-0-1', name: 'DREAMHOST-BLK5', startAddress: '208.113.128.0', endAddress: '208.113.255.255',
    cidr0_cidrs: [{ v4prefix: '208.113.128.0', length: 17 }], port43: 'whois.arin.net', status: ['active'],
    events: [{ eventAction: 'registration', eventDate: '2007-05-09T00:00:00-04:00' }, { eventAction: 'last changed', eventDate: '2024-01-02T00:00:00-05:00' }],
    entities: [{
        handle: 'NDAH', roles: ['registrant'],
        vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'New Dream Network, LLC'], ['adr', { label: '707 Wilshire Blvd\nLos Angeles\nCA\n90017\nUnited States' }, 'text', ['', '', '', '', '', '', '']]]],
        entities: [{ handle: 'DAB-ARIN', roles: ['abuse'], vcardArray: ['vcard', [['fn', {}, 'text', 'DreamHost Abuse'], ['email', {}, 'text', 'abuse@dreamhost.com'], ['tel', { type: ['work', 'voice'] }, 'text', '+1-714-706-4182']]] }],
    }],
};

(async () => {
    // ── ask(): a first wait, then at once the next place, inside the whole limit ──
    {
        const calls = [];
        const fake = (plan) => async (url, opts) => { calls.push(url); const p = plan[url].shift(); return p === 'hang' ? hang(opts) : answer(p[0], p[1]); };
        const W = { firstMs: 60, totalMs: 300 };

        calls.length = 0;
        let t0 = Date.now();
        let r = await ask(fake({ a: ['hang'], b: [[200, { ok: 1 }]] }), [{ url: 'a' }, { url: 'b' }], W);
        assert.deepStrictEqual([r.ok, r.data, calls], [true, { ok: 1 }, ['a', 'b']], 'timed out once: the second place answers');
        assert.ok(Date.now() - t0 >= 55, 'the first place had its first wait');

        calls.length = 0; t0 = Date.now();
        const twice = await ask(fake({ a: ['hang'], b: ['hang'] }), [{ url: 'a' }, { url: 'b' }], W).catch((e) => e);
        assert.strictEqual(kindOf(twice), 'timeout', 'timed out twice: a time-out');
        assert.ok(Date.now() - t0 < 450, `within the whole limit (${Date.now() - t0} ms)`);
        assert.strictEqual(netError(twice, 'ARIN, which keeps this address,').message, 'ARIN, which keeps this address, did not answer in time. Try again in a moment.');

        for (const [first, kind] of [[[429, {}], 'rate_limited'], [[500, {}], 'upstream_error'], [[200, 'rubbish'], 'bad_answer']]) {
            calls.length = 0;
            r = await ask(fake({ a: [first], b: [[200, { ok: 2 }]] }), [{ url: 'a' }, { url: 'b' }], W);
            assert.deepStrictEqual([r.data, calls], [{ ok: 2 }, ['a', 'b']], `${first[0]} ${first[1] === 'rubbish' ? 'rubbish' : ''}: the next place is asked`);
            const both = await ask(fake({ a: [first, first] }), [{ url: 'a' }], W).catch((e) => e);
            assert.strictEqual(kindOf(both), kind, `${kind} twice`);
        }
        calls.length = 0;
        r = await ask(fake({ a: [[404, {}]], b: [[200, {}]] }), [{ url: 'a' }, { url: 'b' }], W);
        assert.deepStrictEqual([r.ok, r.status, calls], [false, 404, ['a']], 'a 404 is an answer: nobody else is asked');
        calls.length = 0;
        r = await ask(fake({ a: ['hang', [200, { again: true }]] }), [{ url: 'a' }], W);
        assert.deepStrictEqual([r.data, calls], [{ again: true }, ['a', 'a']], 'one place: asked again at once');
    }

    // ── the table ──
    {
        const cases = [
            [aborted(), 'tools.net.upstream_timeout', 504], [Object.assign(new Error('connect ECONNREFUSED 1.2.3.4:443'), { code: 'ECONNREFUSED' }), 'tools.net.refused', 502],
            [Object.assign(new Error('getaddrinfo ENOTFOUND x'), { code: 'ENOTFOUND' }), 'tools.net.no_such_name', 404], [new Error('socket hang up', { cause: { code: 'ECONNRESET' } }), 'tools.net.connection_reset', 502],
            [Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), 'tools.net.tls_failed', 502], [new Error('what'), 'tools.net.failed', 502],
        ];
        for (const [err, code, status] of cases) {
            const e = netError(err, 'example.com');
            assert.deepStrictEqual([e.code, e.status], [code, status], err.message);
            assert.match(e.message, SENTENCE);
            assert.doesNotMatch(e.message, MACHINE, `${code}: no machine text`);
        }
    }

    // ── whois of an IP, through the routes ──
    let mode = 'ok';
    const fetched = [];
    const upstreamFetch = async (url, opts) => {
        url = String(url); fetched.push(url);
        if (url.endsWith('/rdap/ipv4.json')) return answer(200, { services: [[['208.0.0.0/8'], ['https://rdap.arin.net/registry/', 'http://rdap.arin.net/registry/']]] });
        if (url.endsWith('/rdap/dns.json')) return answer(200, { services: [[['network'], ['https://rdap.registry.example/']]] });
        if (url.startsWith('https://rdap.arin.net/')) return mode === 'ok' ? answer(200, ARIN) : hang(opts);
        if (url.startsWith('https://rdap.registry.example/')) return answer(500, {});
        if (url.startsWith('https://rdap.org/')) return mode === 'hang' ? hang(opts) : url.includes('/domain/') ? answer(200, { ldhName: 'openvibe.network', events: [] }) : answer(200, ARIN);
        if (url.startsWith('http://ip-api.com/')) return answer(429, {});
        return answer(404, {});
    };
    let t = 0;
    const cache = createCache({ max: 100, ttlMs: HOUR, now: () => t });
    const resolverCalls = [];
    const dnsResolver = (servers) => ({
        resolve4: async (name) => { resolverCalls.push(servers ? servers.join(',') : 'system'); if (!servers) throw Object.assign(new Error(`queryA ETIMEOUT ${name}`), { code: 'ETIMEOUT' }); return ['93.184.216.34']; },
        resolveTxt: async (name) => { throw Object.assign(new Error(`queryTxt ENODATA ${name}`), { code: 'ENODATA' }); },
    });
    const waits = { rdapFirst: 60, rdapTotal: 300, geoFirst: 60, geoTotal: 300 };
    const app = express();
    app.use('/api/net', createNetRoutes(null, null, { fetch: upstreamFetch, cache, waits, dnsResolver, egress: createEgress({ lookup: (_h, _o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]) }) }));
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };
    try {
        let r = await get('/api/net/whois/208.113.134.124');
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.deepStrictEqual(r.body.summary.network, {
            owner: 'New Dream Network, LLC', name: 'DREAMHOST-BLK5', handle: 'NET-208-113-128-0-1', range: '208.113.128.0 – 208.113.255.255',
            cidr: ['208.113.128.0/17'], country: 'United States', abuse: { name: 'DreamHost Abuse', email: 'abuse@dreamhost.com', phone: '+1-714-706-4182' },
        }, 'owner, range, country and abuse contact first');
        assert.ok(fetched.includes('https://rdap.arin.net/registry/ip/208.113.134.124'), 'asked ARIN itself, from the bootstrap');
        assert.ok(!r.body.cachedAt, 'a fresh answer');

        // ARIN times out: rdap.org answers at once.
        mode = 'arin-hangs'; cache.clear(); fetched.length = 0;
        r = await get('/api/net/whois/208.113.134.124');
        assert.deepStrictEqual([r.status, r.body.summary.network.owner], [200, 'New Dream Network, LLC']);
        assert.deepStrictEqual(fetched.filter((u) => u.includes('/ip/')), ['https://rdap.arin.net/registry/ip/208.113.134.124', 'https://rdap.org/ip/208.113.134.124'], 'ARIN, then rdap.org');

        // Both time out, two hours later: the answer of the day, with its time.
        mode = 'hang'; t += 2 * HOUR;
        r = await get('/api/net/whois/208.113.134.124');
        assert.deepStrictEqual([r.status, r.body.summary.network.owner, typeof r.body.cachedAt], [200, 'New Dream Network, LLC', 'string'], 'a cached answer beats an error');

        // A day later nothing is kept: the sentence, its code and status.
        t += 23 * HOUR;
        r = await get('/api/net/whois/208.113.134.124');
        assert.deepStrictEqual([r.status, r.body.code, r.body.error], [504, 'tools.net.upstream_timeout', 'ARIN, which keeps this address, did not answer in time. Try again in a moment.']);

        // A domain: the registry answers 500, rdap.org at once.
        mode = 'ok'; fetched.length = 0;
        r = await get('/api/net/rdap/openvibe.network');
        assert.deepStrictEqual([r.status, fetched.filter((u) => u.includes('/domain/')).length], [200, 2], 'a 500 moves on');

        // DNS: the system resolver times out, two public resolvers answer; no TXT records is a sentence.
        r = await get('/api/net/dns/public.example?types=A,TXT');
        assert.deepStrictEqual(r.body.records.A, ['93.184.216.34']);
        assert.deepStrictEqual(resolverCalls, ['system', '1.1.1.1,8.8.8.8'], 'a second resolver at once');
        assert.deepStrictEqual(r.body.records.TXT, { error: 'public.example has no TXT records.', code: 'tools.net.no_records' });

        // The location service answers 429 twice.
        r = await get('/api/net/ip/93.184.216.34');
        assert.deepStrictEqual([r.status, r.body.code, r.body.error], [503, 'tools.net.upstream_busy', 'The location service is busy and asked us to slow down. Try again in a minute.']);
    } finally { srv.close(); }

    // ── every net route, with everything outside failing in machine words ──
    {
        const sock = (code, message) => () => { const s = new EventEmitter(); s.setTimeout = () => {}; s.destroy = () => {}; s.end = () => {}; process.nextTick(() => s.emit('error', Object.assign(new Error(message), { code }))); return s; };
        const httpFail = (_o, _cb) => { const q = new EventEmitter(); q.destroy = () => {}; q.end = () => process.nextTick(() => q.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))); q.setTimeout = () => {}; return q; };
        const egress = createEgress({
            lookup: (_h, _o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]),
            tcpConnect: sock('ECONNREFUSED', 'connect ECONNREFUSED 93.184.216.34:443'), tlsConnect: sock('DEPTH_ZERO_SELF_SIGNED_CERT', 'self-signed certificate'),
            httpRequest: httpFail, httpsRequest: httpFail,
        });
        const dnsFail = () => { const no = async (n) => { throw Object.assign(new Error(`queryA ESERVFAIL ${n}`), { code: 'ESERVFAIL' }); }; return { resolve4: no, resolve6: no, resolveMx: no, resolveTxt: no, resolveNs: no, resolveCname: no, resolveSoa: no, resolve: no }; };
        const walk = express();
        walk.use('/api/net', createNetRoutes(null, null, {
            egress, waits, fetch: async () => { throw aborted(); }, dnsResolver: dnsFail, resolverFor: dnsFail,
            reverse: async () => { throw Object.assign(new Error('queryPtr ETIMEOUT'), { code: 'ETIMEOUT' }); },
            tracer: { run: async () => { throw Object.assign(new Error('mtr: Failure to open IPv4 sockets: Operation not permitted'), { code: 'trace_failed' }); } },
        }));
        const s2 = await new Promise((r) => { const s = walk.listen(0, '127.0.0.1', () => r(s)); });
        const b2 = `http://127.0.0.1:${s2.address().port}`;
        let failures = 0;
        for (const s of SPECS.filter((x) => x.api && x.route)) {
            const q = new URLSearchParams(s.route.query || {});
            const target = s.id === 'ipv6' ? '2606:4700::1' : s.id === 'ip' || s.id === 'blacklist' ? '93.184.216.34' : 'public.example';
            q.set('target', s.route.target ? s.route.target.replace('{target}', target).replace('{selector}', 'default') : target);
            if (s.id === 'ping') q.set('count', '1');
            const r = await fetch(`${b2}${s.route.path}?${q}`, { signal: AbortSignal.timeout(20000) });
            const body = await r.json();
            assert.doesNotMatch(JSON.stringify(body), MACHINE, `${s.id}: no machine text reaches a person (${JSON.stringify(body).slice(0, 300)})`);
            if (r.status >= 400) {
                failures++;
                assert.match(String(body.error), SENTENCE, `${s.id}: a sentence of the table (${r.status} ${body.error})`);
                assert.match(String(body.code), /^(tools\.net\.[a-z_]+|trace_[a-z]+)$/, `${s.id}: a stable code (${body.code})`);
            }
        }
        s2.close();
        assert.ok(failures >= 15, `most routes fail here, each in words (${failures})`);
    }

    // ── the run API keeps the code and the sentence ──
    {
        const { fromRoute } = require('../server/run');
        const err = (() => { try { fromRoute({ status: 504, headers: {}, body: { ok: false, error: 'ARIN, which keeps this address, did not answer in time. Try again in a moment.', code: 'tools.net.upstream_timeout' } }); } catch (e) { return e; } return null; })();
        assert.deepStrictEqual([err.status, err.code, err.message], [504, 'tools.net.upstream_timeout', 'ARIN, which keeps this address, did not answer in time. Try again in a moment.']);
    }

    // ── the page: Try again is the error's one step, and an error is not shared ──
    {
        const page = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'net.html'), 'utf8');
        assert.ok(/label: 'Try again'[^\n]*attention: true[^\n]*'data-net-retry'/.test(page), 'Try again is the main button');
        assert.ok(page.includes('const actions = o.error ? [] : ['), 'no Share or Copy on an error');
        assert.ok(!page.includes('esc(err.message)'), 'the page never shows an error\'s own message');
        assert.ok(page.includes("['Abuse mail', ab.email]"), 'whois of an IP leads with the owner and abuse contact');
    }
    console.log('net try again: ok');
})().catch((err) => { console.error(err); process.exit(1); });
