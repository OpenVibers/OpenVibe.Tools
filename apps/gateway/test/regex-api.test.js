'use strict';
// The regex tester and the XML minifier by API (POST /api/v1/tools/:id/run) on a real gateway process:
//   • both run with no account, the same engine the page runs (public/js/dev-engine.js), and their
//     answers are tools.run@1 documents whose result matches the descriptor's output schema
//   • a pattern that backtracks without end is stopped in its worker at the descriptor's limit and the
//     run says why, in plain words; the next run is answered at once (the worker was replaced)
//   • an invalid pattern and XML whose tags do not nest are the tool's own failures, with the reason
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const contracts = require('openvibe-contracts');
const Ajv2020 = require('ajv/dist/2020');
const addFormats = require('ajv-formats');
const { startApp } = require('../../_shared/test/spawn');
const { SPECS } = require('../server/dev/descriptors');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-regex-api-'));
const spec = (id) => SPECS.find(s => s.id === id);
let ipN = 1;

(async () => {
    const gw = await startApp('gateway', {
        DATA_DIR: tmp, TOOLS_GUARD: 'enforce',
        OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry',
    });
    try {
        const run = async (id, input) => {
            const r = await fetch(`${gw.base}/api/v1/tools/${id}/run`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${ipN++}` },
                body: JSON.stringify({ input }),
            });
            const body = await r.json();
            assert.strictEqual(r.status, 200, `${id}: ${JSON.stringify(body)}`);
            const v = contracts.validate('tools.run@1', body);
            assert.ok(v.valid, `${id}: tools.run@1 ${JSON.stringify(v.errors && v.errors.slice(0, 3))}`);
            return body;
        };
        const ajv = new Ajv2020({ strict: false, allowUnionTypes: true });
        addFormats(ajv);

        // The descriptors say so: both have an API and an example.
        const list = await (await fetch(`${gw.base}/api/v1/tools/regex`)).json();
        assert.strictEqual(list.api, true, 'regex: api true');
        assert.strictEqual(list.limits.timeoutMs, 3000);

        // ── The page's example, by API ──
        let r = await run('regex', spec('regex').example.input);
        assert.strictEqual(r.state, 'succeeded', JSON.stringify(r));
        assert.ok(ajv.validate(spec('regex').output.schema, r.result.data), JSON.stringify(ajv.errors));
        assert.deepStrictEqual(r.result.data.matches.map(m => m.match), ['Hello', 'World', 'Tools']);
        assert.deepStrictEqual([r.result.data.count, r.result.data.truncated, r.result.data.matches[1].index], [3, false, 6]);
        r = await run('regex', { pattern: '(?<year>\\d{4})-(\\d\\d)?', text: 'in 2026- and 2027-01', flags: 'i' });
        assert.deepStrictEqual(r.result.data.matches.map(m => [m.match, m.groups, m.named]), [['2026-', ['2026', null], { year: '2026' }], ['2027-01', ['2027', '01'], { year: '2027' }]]);

        r = await run('xmlminify', spec('xmlminify').example.input);
        assert.deepStrictEqual([r.state, r.result.text], ['succeeded', '<?xml version="1.0"?><catalog><item id="1"><name>OpenVibe</name></item></catalog>']);

        // ── The tool's own failures say why ──
        r = await run('regex', { pattern: '(', text: 'x' });
        assert.strictEqual(r.state, 'failed');
        assert.match(r.error.detail, /Invalid regular expression.*Unterminated group/);
        r = await run('xmlminify', { text: '<a>\n<b></a>' });
        assert.deepStrictEqual([r.state, r.error.detail], ['failed', 'Line 2: </a> closes <b>']);

        // ── A pattern that never ends is stopped at the limit and says so ──
        const t0 = Date.now();
        r = await run('regex', { pattern: '^(a+)+$', text: `${'a'.repeat(40)}!` });
        const took = Date.now() - t0;
        assert.strictEqual(r.state, 'failed', JSON.stringify(r));
        assert.deepStrictEqual([r.error.status, r.error.code], [504, 'tools.run.timeout']);
        assert.strictEqual(r.error.detail, 'The pattern ran longer than 3 s and was stopped. It probably backtracks without end: nested repeats such as (a+)+ do that on text that almost matches.');
        assert.ok(took >= 2900 && took < 8000, `stopped at the limit (${took} ms)`);
        const t1 = Date.now();
        r = await run('regex', { pattern: 'a', text: 'banana' });
        assert.deepStrictEqual([r.state, r.result.data.count], ['succeeded', 3], 'the next run is answered');
        assert.ok(Date.now() - t1 < 2000, 'and at once');
        const health = await (await fetch(`${gw.base}/api/health`)).json();
        assert.ok(health.run.engines.timed_out >= 1, `the pool counts the stop: ${JSON.stringify(health.run.engines)}`);
    } finally {
        await gw.kill('SIGTERM');
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log('regex and XML minifier by API: examples run, failures say why, a pattern that hangs is stopped at 3 s and the next run is answered');
})().catch((err) => { console.error(err); process.exit(1); });
