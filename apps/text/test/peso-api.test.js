'use strict';
// Pesos and dollars by API (12-31: the converter was page-only, "no api"). POST /api/v1/tools/peso/run takes
// { amount, direction } and converts at the rate the page uses, asked through apps/_shared/egress.js. This checks:
//   • the API's figure is the page's: the page's own script (with a stand-in for the DOM and the same rate) shows
//     what the engine answers, both ways, for amounts that round either way;
//   • the rate is asked of the page's service through the egress guard, once in 30 minutes, once for many runs at once;
//   • with no rate to be had (no answer, an error, not JSON, no peso rate, too long) the run fails with a plain
//     sentence and converts nothing: no guessed rate;
//   • through the gateway: bad input is a 422; the example converts with a network and says why it cannot without one.
const assert = require('assert');
const dns = require('dns').promises;
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const P = require('../public/js/peso-engine');
const { createPeso, NO_RATE, KEEP_MS } = require('../server/peso');
const { SPECS } = require('../server/descriptors');
const { startApp } = require('../../_shared/test/spawn');

const RATE = { rates: { USD: 1, MXN: 17.2345 }, time_last_updated: 1798675201 };
const answer = (body, status = 200) => ({ status, body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), truncated: false });

/** peso.html's own script, run with a stand-in for its DOM and a fetch that answers `rate`. */
async function pageAt(rate) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'peso.html'), 'utf8');
    assert.ok(html.indexOf('<script src="/js/peso-engine.js"></script>') > 0, 'the page loads the engine');
    const own = html.lastIndexOf('<script>');
    const els = new Map();
    const el = (id) => {
        if (!els.has(id)) els.set(id, { id, value: id === 'input-top' ? '1000' : '', textContent: '', innerHTML: '', style: {}, addEventListener() {}, appendChild(c) { this.innerHTML += c.innerHTML; } });
        return els.get(id);
    };
    const ctx = vm.createContext({
        PesoOpenVibeEngine: P, OpenVibeUI: { initPage() {} }, setInterval() {}, Date,
        fetch: async (url) => { assert.strictEqual(url, P.RATE_URL); return { json: async () => rate }; },
        document: { getElementById: el, querySelector: () => el('flag'), createElement: () => ({ innerHTML: '' }) },
    });
    vm.runInContext(html.slice(own + '<script>'.length, html.indexOf('</script>', own)), ctx);
    await new Promise((ok) => setImmediate(ok));
    return { ctx, el };
}

(async () => {
    // ── The page's figure is the API's ──
    const asked = [];
    const egress = { request: async (url, opts) => { asked.push([url, opts.maxBytes > 0]); return answer(RATE); } };
    let clock = 1e12;
    const peso = createPeso({ egress, now: () => clock });
    const { ctx, el } = await pageAt(RATE);
    assert.strictEqual(el('rate-display').textContent, '17.23', 'the page read the rate');
    for (const amount of [1000, 0.01, 86.17, 1234567.89, 0, 50000]) {
        el('input-top').value = String(amount);
        vm.runInContext('convert()', ctx);
        const r = (await peso({ amount, direction: 'mxn-to-usd' })).data;
        assert.strictEqual(r.formatted, el('input-bottom').value, `${amount} MXN: the page shows ${el('input-bottom').value}`);
        assert.strictEqual(r.result, Number(el('input-bottom').value.replace(/,/g, '')));
    }
    vm.runInContext('swapCurrencies()', ctx);
    for (const amount of [1, 2.5, 99.99, 1000000]) {
        el('input-top').value = String(amount);
        vm.runInContext('convert()', ctx);
        const r = (await peso({ amount, direction: 'usd-to-mxn' })).data;
        assert.strictEqual(r.formatted, el('input-bottom').value, `${amount} USD: the page shows ${el('input-bottom').value}`);
    }
    assert.ok(el('common-grid').innerHTML.includes(`$${(await peso({ amount: 500 })).data.formatted} USD`), 'the page\'s table of common amounts too');
    const one = (await peso({ amount: 1000, direction: 'usd-to-mxn' })).data;
    assert.deepStrictEqual(one, {
        amount: 1000, direction: 'usd-to-mxn', from: 'USD', to: 'MXN', result: 17234.5, formatted: '17,234.50',
        rate: 17.2345, updated: new Date(RATE.time_last_updated * 1000).toISOString(), source: 'ExchangeRate-API',
    });

    // ── Asked of the page's service, through the guard, once in 30 minutes ──
    assert.deepStrictEqual(asked, [[P.RATE_URL, true]], 'one request for all those runs');
    clock += KEEP_MS + 1;
    await Promise.all([peso({ amount: 1 }), peso({ amount: 2 }), peso({ amount: 3 })]);
    assert.strictEqual(asked.length, 2, 'after 30 minutes, asked again: once for three runs at once');
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'server', 'peso.js'), 'utf8'), /require\('\.\.\/\.\.\/_shared\/egress'\)\.createEgress\(\)/, 'the real rate goes through apps/_shared/egress.js');

    // ── No rate: a plain sentence, nothing converted ──
    for (const [why, request] of [
        ['refused or unreachable', async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); }],
        ['an error page', async () => answer('<html>busy</html>', 503)],
        ['not JSON', async () => answer('{"rates":')],
        ['no peso rate', async () => answer({ rates: { USD: 1 } })],
        ['a rate that is no rate', async () => answer({ rates: { MXN: -3 } })],
        ['too long an answer', async () => ({ ...answer(RATE), truncated: true })],
    ]) {
        await assert.rejects(createPeso({ egress: { request } })({ amount: 100 }), (err) => {
            assert.deepStrictEqual([err.status, err.code, err.message], [503, 'tools.rate.unavailable', NO_RATE], why);
            return true;
        }, why);
    }
    assert.doesNotMatch(NO_RATE, /ENOTFOUND|undefined|fallback/);

    // ── Through the gateway ──
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-text-peso-'));
    const gw = await startApp('gateway', { DATA_DIR: path.join(tmp, 'gw'), OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry' });
    let online = true;
    try { await dns.lookup(new URL(P.RATE_URL).hostname); } catch { online = false; }
    try {
        const run = async (input, ip) => {
            const r = await fetch(`${gw.base}/api/v1/tools/peso/run`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ input }) });
            return { status: r.status, body: await r.json() };
        };
        for (const [input, ip] of [[{}, '198.51.6.1'], [{ amount: -1 }, '198.51.6.2'], [{ amount: 5, direction: 'eur-to-usd' }, '198.51.6.3']]) {
            const r = await run(input, ip);
            assert.deepStrictEqual([r.status, r.body.code], [422, 'tools.input.invalid'], JSON.stringify(input));
        }
        const r = await run(SPECS.find((s) => s.id === 'peso').example.input, '198.51.6.4');
        assert.strictEqual(r.status, 200, JSON.stringify(r.body).slice(0, 300));
        if (r.body.state === 'succeeded') {
            const d = r.body.result.data;
            assert.ok(d.rate > 1 && d.rate < 100, `a peso rate: ${d.rate}`);
            assert.strictEqual(d.formatted, P.convert(1000, 'mxn-to-usd', d.rate).formatted);
        } else {
            assert.ok(!online, `with a network the example converts: ${JSON.stringify(r.body.error)}`);
            assert.deepStrictEqual([r.body.error.status, r.body.error.code, r.body.error.detail], [503, 'tools.rate.unavailable', NO_RATE]);
        }
        console.log(`peso: the page's figures, one rate in 30 minutes through the guard, a plain sentence without one; by API ${r.body.state}`);
    } finally {
        await gw.kill('SIGTERM');
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch((err) => { console.error(err); process.exit(1); });
