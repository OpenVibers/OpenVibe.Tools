'use strict';
// ?dry_run=1 never runs for real, whichever door it arrives by: a call to POST /api/v1/tools/batch, a trigger link
// (GET|POST /hooks/<mth_…>) or an MCP run (POST /mcp?dry_run=1, run_tool/run_tools). Each door used to drop the query
// string and run the tool for real (charging the caller), because no dry_run field exists on any of them. Now the
// batch and MCP forward the dry_run parameters as sent to the run API they call over loopback (so a preview there
// stays a preview, dry runs off refuse 501 per call, and a bad value refuses 400), and a trigger link refuses any
// dry_run 501 before anything runs or is recorded, as a made tool's own run does. One real run API (a counting
// inline tool) behind all three doors; without dry_run each door still runs for real.
//   node apps/gateway/test/dry-run-surfaces-never-run-for-real.test.js
const assert = require('assert');
const http = require('http');
const express = require('express');
const { ajvFrom, createRunApi, createInputValidator } = require('../../_shared/tools/run');
const { createBatch } = require('../server/run/batch');
const { createToolsMcp } = require('../server/mcp');
const { createMadeToolRoutes } = require('../server/made/routes');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const PAD = Array.from({ length: 1000 }, (_, i) => `p${i}=1`).join('&');   // past what Express keeps in req.query
const text = { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string' } } };
const TOOL = { id: 'slugify', status: 'stable', api: true, run: {}, execution: 'sync', files: null, quotaClass: 'tools-run', cost: 1, egress: false, hosts: ['openvibe.tools'], auth: { anonymous: true, capability: 'tools.tool.run' }, input: text };

function serve(dryRun) {
    const seen = { ran: 0, charged: 0, recorded: 0 };
    const guard = {
        caller(req) {
            const m = /^Bearer (\w+)$/.exec(String(req.headers.authorization || ''));
            return m && m[1] === 'runner' ? { kind: 'principal', key: 'p:runner', claims: { caps: ['tools.tool.run'] } } : { kind: 'anonymous', key: 'a:1' };
        },
        tokens: { hasCapability: (claims, cap) => claims.caps.includes(cap) },
        record() {}, originOk: () => true, target: () => true,
        async charge() { seen.charged++; return true; },
    };
    const api = createRunApi({
        guard, contracts: require('openvibe-contracts'), dryRun, log: { error() {}, warn() {} },
        snapshot: () => ({ tools: [TOOL], gone: new Map() }),
        validate: createInputValidator(ajvFrom(require).Ajv.default || ajvFrom(require).Ajv),
        parseJson: express.json({ limit: '1mb' }),
        runs: () => 'inline',
        async inline(d, input) { seen.ran++; return { text: String(input.text).toLowerCase().replace(/\W+/g, '-') }; },
    });
    let server;
    const batch = createBatch({ address: () => server.address() });
    const mcp = createToolsMcp({
        address: () => server.address(), snapshot: () => ({ tools: [TOOL] }), store: null,
        verify: async () => null, extractToken: (req) => { const a = String(req.headers.authorization || ''); return a.startsWith('Bearer ') ? a.slice(7) : null; },
    });
    const routes = createMadeToolRoutes({
        store: { get: async () => null, present: (r) => r, counted: async () => {} },
        runner: { run: async () => { throw new Error('a made tool must not run here'); } },
        origin: 'https://openvibe.tools', log: { error() {}, log() {} },
        verify: async () => null, extractToken: () => null, ...ajvFrom(require),
        address: () => server.address(),
        snapshot: () => ({ version: 1, tools: [TOOL] }),
        triggers: {
            byToken: async () => ({ id: 'mtt_01JCZ3NDEKTSV4RRFFQ69G5FA1', enabled: true, owner_subject: ADA, tool_id: 'slugify', input: {} }),
            allowLink: () => true, record: async () => { seen.recorded++; },
        },
    });
    const app = express();
    app.use(api.handle);
    app.post('/api/v1/tools/batch', express.json(), (req, res) => batch.handle(req, res));
    app.post('/mcp', express.json(), (req, res) => mcp.handle(req, res));
    app.get('/hooks/:token', (req, res) => routes.hook(req, res));
    app.post('/hooks/:token', express.json(), (req, res) => routes.hook(req, res));
    server = http.createServer(app);
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ seen, server, base: `http://127.0.0.1:${server.address().port}` })));
}

const TOKEN = ['run', 'ner'].join('');
const AUTH = { Authorization: `Bearer ${TOKEN}` };
async function postJson(url, body, headers = {}) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
}

(async () => {
    // Dry runs on: every door previews, nothing runs, is charged or recorded.
    const on = await serve(true);
    try {
        const batch = (q) => postJson(`${on.base}/api/v1/tools/batch${q}`, { calls: [{ tool: 'slugify', input: { text: 'Hi There' } }] }, AUTH);
        let r = await batch('?dry_run=1');
        assert.deepStrictEqual([r.body.results[0].status, r.body.results[0].body.result.dry_run, r.body.results[0].body.result.executed], [200, true, false], `batch ?dry_run=1: ${JSON.stringify(r.body)}`);
        r = await batch(`?${PAD}&dry_run=1`);
        assert.deepStrictEqual([r.body.results[0].status, r.body.results[0].body.result.executed], [200, false], 'batch: dry_run past 1000 parameters is still a dry run');
        r = await batch('?dry_run=yes');
        assert.deepStrictEqual([r.body.results[0].status, r.body.results[0].body.code], [400, 'tools.run.invalid'], 'batch: a bad dry_run refuses, never runs');
        assert.deepStrictEqual(on.seen, { ran: 0, charged: 0, recorded: 0 }, 'a batch dry run runs and charges nothing');

        const rpc = (path, args) => postJson(`${on.base}/mcp${path}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_tool', arguments: args } }, AUTH);
        const callText = async (path, name, args) => {
            const b = name === 'run_tool' ? await rpc(path, args)
                : await postJson(`${on.base}/mcp${path}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, AUTH);
            return b.body.result;
        };
        let m = await callText('?dry_run=1', 'run_tool', { tool: 'slugify', input: { text: 'Hi There' } });
        assert.deepStrictEqual([m.isError, JSON.parse(m.content[0].text).dry_run, JSON.parse(m.content[0].text).executed], [undefined, true, false], `mcp ?dry_run=1: ${m.content[0].text}`);
        m = await callText('?dry_run=1', 'run_tools', { calls: [{ tool: 'slugify', input: { text: 'Hi There' } }] });
        assert.deepStrictEqual([m.isError, JSON.parse(JSON.parse(m.content[0].text)[0].result).executed], [undefined, false], 'mcp run_tools ?dry_run=1 previews too');
        m = await callText('?dry_run=yes', 'run_tool', { tool: 'slugify', input: { text: 'Hi There' } });
        assert.match(m.content[0].text, /dry_run is 1 or true/, 'mcp: a bad dry_run refuses, never runs');
        assert.deepStrictEqual(on.seen, { ran: 0, charged: 0, recorded: 0 }, 'an mcp dry run runs and charges nothing');

        for (const [method, suffix, body] of [['POST', '?dry_run=1', { text: 'Hi There' }], ['GET', '?text=Hi%20There&dry_run=1', undefined]]) {
            const res = await fetch(`${on.base}/hooks/mth_${'A'.repeat(43)}${suffix}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
            const b = await res.json().catch(() => null);
            assert.deepStrictEqual([res.status, b && b.code], [501, 'tools.run.dry_run_off'], `hook ${method} ${suffix}: ${JSON.stringify(b)}`);
        }
        assert.deepStrictEqual(on.seen, { ran: 0, charged: 0, recorded: 0 }, 'a trigger link dry run runs, charges and records nothing');

        // Without dry_run (or with dry_run=false) each door still runs for real.
        r = await batch('?dry_run=false');
        assert.deepStrictEqual([r.body.results[0].body.state, r.body.results[0].body.result], ['succeeded', { text: 'hi-there' }], 'batch dry_run=false runs');
        m = await callText('', 'run_tool', { tool: 'slugify', input: { text: 'Hi There' } });
        assert.strictEqual(m.content[0].text, 'hi-there', 'mcp without dry_run runs');
        const hooked = await postJson(`${on.base}/hooks/mth_${'A'.repeat(43)}`, { text: 'Hi There' });
        assert.deepStrictEqual([hooked.status, hooked.body.state, hooked.body.result], [200, 'succeeded', { text: 'hi-there' }], 'hook without dry_run runs');
        assert.deepStrictEqual(on.seen, { ran: 3, charged: 3, recorded: 1 }, 'the real runs ran, the hook run recorded');
    } finally { on.server.close(); }

    // Dry runs off: every door refuses instead of running for real (the batch and MCP per call).
    const off = await serve(undefined);
    try {
        let r = await postJson(`${off.base}/api/v1/tools/batch?dry_run=1`, { calls: [{ tool: 'slugify', input: { text: 'Hi There' } }] }, AUTH);
        assert.deepStrictEqual([r.body.results[0].status, r.body.results[0].body.code], [501, 'tools.run.dry_run_off'], 'batch, dry runs off: refused per call');
        const m = await postJson(`${off.base}/mcp?dry_run=1`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_tool', arguments: { tool: 'slugify', input: { text: 'Hi There' } } } }, AUTH);
        assert.deepStrictEqual([m.body.result.isError, /Dry runs are off here/.test(m.body.result.content[0].text)], [true, true], 'mcp, dry runs off: refused, never run');
        assert.deepStrictEqual(off.seen, { ran: 0, charged: 0, recorded: 0 }, 'with dry runs off nothing ran');
    } finally { off.server.close(); }
    console.log('dry run on batch, trigger link and mcp: ?dry_run=1 previews or refuses and never runs for real (on or off, past the query limit, bad values refused), the trigger link refuses 501 and records nothing; without dry_run each door still runs: all checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
