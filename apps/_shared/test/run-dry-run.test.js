'use strict';
// A dry run of the run API (apps/_shared/tools/run.js, plan card 88 PRODUCT-03): ?dry_run=1 passes every check a
// run passes and answers what would run, while nothing runs, nothing is charged and no key is kept. Off by default,
// and while off a request asking for one is refused instead of run for real. One declared safe tool (an inline
// slugify that counts its runs), a probe that needs its own capability, a page-only tool and an unavailable one;
// a stand-in guard grants capabilities by token. Two job tools: served as the gateway serves them (forwarded to a
// satellite; resize's is up, convert's port is unknown, so a run and a dry run both answer 404) and as the satellite
// serves them (its own job). A dry run forwards nothing, starts no job, and takes no upload.
const assert = require('assert');
const http = require('http');
const { dep } = require('./deps');
const { createRunApi, createInputValidator } = require('../tools/run');

const express = dep('express');
const contracts = dep('openvibe-contracts');
const Ajv = dep('ajv/dist/2020');

const base = { status: 'stable', api: true, run: {}, files: null, quotaClass: 'tools-run', cost: 1, egress: false, hosts: ['openvibe.tools'] };
const text = { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string' } } };
const TOOLS = [
    { ...base, id: 'slugify', execution: 'sync', auth: { anonymous: true, capability: 'tools.tool.run' }, input: text },
    { ...base, id: 'ping', execution: 'sync', egress: true, quotaClass: 'tools-probe', cost: 3, auth: { anonymous: false, capability: 'tools.net.probe' }, input: { type: 'object', properties: { target: { type: 'string' } } } },
    { ...base, id: 'yt', execution: 'job', api: false, run: null, auth: { anonymous: true, capability: 'tools.tool.run' } },
    { ...base, id: 'heic', execution: 'job', status: 'unavailable', statusReason: 'libheif is missing', auth: { anonymous: true, capability: 'tools.tool.run' } },
    ...['resize', 'convert'].map((id) => ({ ...base, id, execution: 'job', quotaClass: 'tools-job', cost: 5, files: { min: 1, max: 1, maxBytes: 1024, accept: ['image/png'] }, auth: { anonymous: true, capability: 'tools.tool.run' }, input: { type: 'object', properties: { width: { type: 'integer' } } } })),
];
const UP = new Set(['resize']);   // the satellites whose port the gateway knows
const TOKENS = { runner: ['tools.tool.run'], prober: ['tools.net.probe'], reader: ['tools.tool.read'] };

function serve(dryRun, { as = 'inline' } = {}) {
    const seen = { ran: 0, charged: 0, forwarded: 0, jobs: 0 };
    const guard = {
        caller(req) {
            const m = /^Bearer (\w+)$/.exec(String(req.headers.authorization || ''));
            return m && TOKENS[m[1]] ? { kind: 'principal', key: `p:${m[1]}`, claims: { caps: TOKENS[m[1]] } } : { kind: 'anonymous', key: 'a:1' };
        },
        tokens: { hasCapability: (claims, cap) => claims.caps.includes(cap) },
        record() {}, originOk: () => true, target: () => true,
        async charge() { seen.charged++; return true; },
    };
    const api = createRunApi({
        guard, contracts, dryRun, log: { error() {}, warn() {} },
        snapshot: () => ({ tools: TOOLS, gone: new Map() }),
        validate: createInputValidator(Ajv.default || Ajv),
        parseJson: express.json({ limit: '1mb' }),
        runs: (d) => (d.execution === 'sync' ? 'inline' : as === 'satellite' && d.execution === 'job' ? 'job' : null),
        async inline(d, input) { seen.ran++; return { text: String(input.text || input.target).toLowerCase().replace(/\W+/g, '-') }; },
        // The satellite's own jobs: any use of them is a job started.
        jobs: { system() { seen.jobs++; throw new Error('a job was started'); }, receive() { seen.jobs++; throw new Error('an upload was received'); } },
        // The gateway's forwarding: only to a satellite whose port it knows (run/index.js proxy and proxies).
        ...(as === 'gateway' ? {
            proxies: (d) => d.execution === 'job' && UP.has(d.id),
            proxy(d, req, res) {
                if (d.execution !== 'job' || !UP.has(d.id)) return false;
                seen.forwarded++;
                res.status(202).json({ state: 'queued', tool: d.id });
                return true;
            },
        } : {}),
    });
    const app = express();
    app.use(api.handle);
    const server = http.createServer(app);
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ seen, server, url: `http://127.0.0.1:${server.address().port}` })));
}

async function call(url, id, body, { query = '', token, key } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (key) headers['Idempotency-Key'] = key;
    const r = await fetch(`${url}/api/v1/tools/${id}/run${query}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: r.status, dry: r.headers.get('x-ov-dry-run'), body: await r.json() };
}
/** A multipart run (one PNG upload), as a page or curl -F sends it. */
async function upload(url, id, query) {
    const form = new FormData();
    form.append('input', JSON.stringify({ width: 64 }));
    form.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'a.png');
    const r = await fetch(`${url}/api/v1/tools/${id}/run${query}`, { method: 'POST', body: form });
    return { status: r.status, dry: r.headers.get('x-ov-dry-run'), body: await r.json() };
}
// 1000 other parameters before dry_run: Express's query parser keeps only the first 1000, so req.query has no dry_run.
const PAD = Array.from({ length: 1000 }, (_, i) => `p${i}=1`).join('&');
const refused = (r, status, code, where) => assert.deepStrictEqual([r.status, r.body.code], [status, code], `${where}: ${JSON.stringify(r.body)}`);

(async () => {
    // Off (the default): asking for a dry run is refused, and the tool does not run.
    const off = await serve(undefined);
    refused(await call(off.url, 'slugify', { input: { text: 'Hi There' } }, { query: '?dry_run=1' }), 501, 'tools.run.dry_run_off', 'off');
    refused(await call(off.url, 'slugify', { input: { text: 'Hi There' } }, { query: `?${PAD}&dry_run=1` }), 501, 'tools.run.dry_run_off', 'off, dry_run after 1000 parameters');
    assert.deepStrictEqual(off.seen, { ran: 0, charged: 0, forwarded: 0, jobs: 0 }, 'a dry run asked of a gateway with them off never runs');
    off.server.close();

    const on = await serve(true);
    const U = on.url;
    // A preview: every check, what would run, and nothing ran or was charged.
    let r = await call(U, 'slugify', { input: { text: 'Hi There' } }, { query: '?dry_run=1', key: 'preview-key-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.dry, 'true');
    const check = contracts.validate('common.resource-control-result@1', r.body);
    assert.ok(check.valid, JSON.stringify(check.errors));
    assert.deepStrictEqual([r.body.action, r.body.state, r.body.result.dry_run, r.body.result.executed, r.body.result.tool], ['run', 'done', true, false, 'slugify']);
    assert.deepStrictEqual(r.body.result.would, { execution: 'sync', capability: 'tools.tool.run', quota_class: 'tools-run', cost: 1, egress: false, files: 0 });
    assert.deepStrictEqual(on.seen, { ran: 0, charged: 0, forwarded: 0, jobs: 0 }, 'a dry run runs nothing and charges nothing');

    // dry_run after 1000 other parameters is still a dry run; named twice or in qs's bracket forms, it is refused.
    r = await call(U, 'slugify', { input: { text: 'Hi There' } }, { query: `?${PAD}&dry_run=1` });
    assert.deepStrictEqual([r.status, r.dry, r.body.result && r.body.result.executed], [200, 'true', false], JSON.stringify(r.body));
    refused(await call(U, 'slugify', { input: { text: 'x' } }, { query: `?${PAD}&dry_run=1&dry_run=1` }), 400, 'tools.run.invalid', 'dry_run twice, after 1000 parameters');
    refused(await call(U, 'slugify', { input: { text: 'x' } }, { query: '?dry_run=0&dry_run=1' }), 400, 'tools.run.invalid', 'dry_run twice');
    for (const q of ['?dry_run[]=1', '?dry_run[a]=1', '?%5Bdry_run%5D=1']) refused(await call(U, 'slugify', { input: { text: 'x' } }, { query: q }), 400, 'tools.run.invalid', q);
    assert.deepStrictEqual(on.seen, { ran: 0, charged: 0, forwarded: 0, jobs: 0 }, 'a dry run hidden past the query limit runs nothing');

    // The allowed run: the same key was not kept by the preview, so another input under it is no conflict.
    r = await call(U, 'slugify', { input: { text: 'Other Words' } }, { key: 'preview-key-1', query: '?dry_run=false' });
    assert.ok(contracts.validate('tools.run@1', r.body).valid, JSON.stringify(r.body));
    assert.deepStrictEqual([r.status, r.dry, r.body.state, r.body.result], [200, null, 'succeeded', { text: 'other-words' }]);
    assert.deepStrictEqual(on.seen, { ran: 1, charged: 1, forwarded: 0, jobs: 0 });

    // Refusals come from the same checks a run has.
    refused(await call(U, 'slugify', { input: { text: 'x' } }, { query: '?dry_run=yes' }), 400, 'tools.run.invalid', 'bad dry_run');
    r = await call(U, 'slugify', { input: { words: 'x' } }, { query: '?dry_run=1' });
    refused(r, 422, 'tools.input.invalid', 'schema');
    assert.ok(r.body.errors.some(e => e.path === '/text'));
    refused(await call(U, 'slugify', { input: { text: 'x' }, files: [{ media_id: `med_${'0'.repeat(26)}` }] }, { query: '?dry_run=1' }), 400, 'tools.run.invalid', 'takes no files');
    refused(await call(U, 'yt', {}, { query: '?dry_run=1' }), 404, 'tools.tool.not_runnable', 'unsupported: page only');
    refused(await call(U, 'heic', {}, { query: '?dry_run=1' }), 503, 'tools.tool.unavailable', 'unsupported: unavailable');
    refused(await call(U, 'nope', {}, { query: '?dry_run=1' }), 404, 'tools.tool.not_found', 'unknown');
    // A capability for this tool only: a preview is no way around it.
    refused(await call(U, 'ping', { input: { target: 'example.org' } }, { query: '?dry_run=1' }), 401, 'token.missing', 'probe, nobody');
    refused(await call(U, 'ping', { input: { target: 'example.org' } }, { query: '?dry_run=1', token: 'runner' }), 403, 'capability.denied', 'probe, a runner token');
    refused(await call(U, 'slugify', { input: { text: 'x' } }, { query: '?dry_run=1', token: 'reader' }), 403, 'capability.denied', 'read is not run');
    r = await call(U, 'ping', { input: { target: 'example.org' } }, { query: '?dry_run=1', token: 'prober' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.result.would, { execution: 'sync', capability: 'tools.net.probe', quota_class: 'tools-probe', cost: 3, egress: true, files: 0 });
    assert.deepStrictEqual(on.seen, { ran: 1, charged: 1, forwarded: 0, jobs: 0 }, 'no refused or allowed dry run ran or charged anything');
    on.server.close();

    // A job tool on the gateway: previewed there (never forwarded) while its satellite is reachable; while its port is
    // unknown the dry run answers 404 as the real run does, not a 200 the run would break. An upload is refused.
    const gw = await serve(true, { as: 'gateway' });
    const ref = { media_id: `med_${'1'.repeat(26)}` };
    r = await call(gw.url, 'resize', { input: { width: 64 }, files: [ref] }, { query: '?dry_run=1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.dry, 'true');
    assert.ok(contracts.validate('common.resource-control-result@1', r.body).valid, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.result.would, { execution: 'job', capability: 'tools.tool.run', quota_class: 'tools-job', cost: 5, egress: false, files: 1 });
    refused(await call(gw.url, 'resize', { input: { width: 64 } }, { query: '?dry_run=1' }), 400, 'tools.run.invalid', 'gateway: a job tool missing its file');
    refused(await call(gw.url, 'convert', { input: { width: 64 }, files: [ref] }, { query: '?dry_run=1' }), 404, 'tools.tool.not_runnable', 'gateway: dry run, satellite port unknown');
    refused(await call(gw.url, 'convert', { input: { width: 64 }, files: [ref] }), 404, 'tools.tool.not_runnable', 'gateway: real run, satellite port unknown');
    refused(await upload(gw.url, 'resize', '?dry_run=1'), 400, 'tools.run.invalid', 'gateway: a dry run with an upload');
    assert.deepStrictEqual(gw.seen, { ran: 0, charged: 0, forwarded: 0, jobs: 0 }, 'a dry run on the gateway forwards nothing');
    assert.strictEqual((await call(gw.url, 'resize', { input: { width: 64 }, files: [ref] })).status, 202, 'the real run is forwarded');
    assert.strictEqual(gw.seen.forwarded, 1);
    gw.server.close();

    // The same job tool on its satellite: previewed without starting a job or receiving an upload.
    const sat = await serve(true, { as: 'satellite' });
    r = await call(sat.url, 'resize', { input: { width: 64 }, files: [ref] }, { query: '?dry_run=1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual(r.body.result.would, { execution: 'job', capability: 'tools.tool.run', quota_class: 'tools-job', cost: 5, egress: false, files: 1 });
    refused(await upload(sat.url, 'resize', '?dry_run=1'), 400, 'tools.run.invalid', 'satellite: a dry run with an upload');
    assert.deepStrictEqual(sat.seen, { ran: 0, charged: 0, forwarded: 0, jobs: 0 }, 'a dry run on the satellite starts no job and takes no upload');
    sat.server.close();
    console.log('run API dry run: off refuses instead of running, a preview runs and charges nothing and keeps no key, a run still runs, unsupported tools and wrong capabilities refuse as a run does, a job tool previews on the gateway and its satellite without forwarding or a job, an unreachable satellite answers 404 as its run does, an upload is refused: all checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
