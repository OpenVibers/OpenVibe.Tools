'use strict';
// A tool people made has no dry run (plan card 88, PRODUCT-03; server/made/routes.js runRoute): POST
// /api/v1/tools/mtl_…/run?dry_run=1 is answered by the made-tool route before the run API sees it, and a run there is a
// real one (a model asked as the caller, chain steps run and charged to them, the tool's runs counted). So any dry_run,
// whatever its value, is refused 501 tools.run.dry_run_off on both addresses (the one index.js intercepts and the
// mounted /api/v1/made-tools/:id/run), and nothing runs or is counted. Without dry_run the same request still runs.
// On a real in-memory PGlite database, with a stand-in OpenVibe.AI and a stand-in catalogue tool for chain steps.
const assert = require('assert');
const http = require('http');
const express = require('express');
const cookieParser = require('cookie-parser');
const { createDb } = require('openvibe-sdk/db');
const { openToolsDb } = require('../../_shared/db');
const { ajvFrom } = require('../../_shared/tools/run');
const { createMadeTools } = require('../server/made/store');
const { createPromptRunner } = require('../server/made/prompt');
const { createMadeToolRoutes } = require('../server/made/routes');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const BO = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAY';
const MADE_TOOL_ID = /^mtl_[0-9A-HJKMNP-TV-Z]{26}$/;
const PAD = Array.from({ length: 1000 }, (_, i) => `p${i}=1`).join('&');

(async () => {
    const { db, ready } = openToolsDb({ createDb, service: 'tools-test', log: { warn() {}, info() {}, log() {}, error() {} } });
    await ready;
    const aiCalls = [];
    const fakeAi = async (url, init) => {
        aiCalls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ run: { id: 'run_1', status: 'succeeded', output: { model: 'gpt-5-nano', choices: [{ message: { role: 'assistant', content: '{"reply":"Thank you."}' } }] }, usage: { tokens_in: 10, tokens_out: 4, cost_usd: 0.00001 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const store = createMadeTools({ db });
    const runner = createPromptRunner({ aiUrl: 'https://ai.example', tokens: { getToken: async () => 'svc-token' }, fetchImpl: fakeAi });
    const app = express();
    app.use(cookieParser());
    let server;
    const routes = createMadeToolRoutes({
        store, runner, origin: 'https://openvibe.tools', log: { error() {}, log() {} },
        verify: async (t) => ({ ada: { sub: ADA, username: 'ada' }, bo: { sub: BO, username: 'bo' } }[t] || null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || (req.cookies && req.cookies.ov_token) || null,
        ...ajvFrom(require),
        address: () => server.address(),
    });
    // As index.js: an mtl_ id at the run API's address goes to the made-tool run; anything else to a stand-in catalogue
    // tool (a chain step, charged to the caller: counted here).
    const stepRuns = [];
    const madeRunBody = express.json({ limit: '256kb' });
    app.post('/api/v1/tools/:id/run', (req, res, next) => (MADE_TOOL_ID.test(req.params.id) ? madeRunBody(req, res, (err) => (err ? next(err) : routes.runRoute(req, res))) : next()));
    app.post('/api/v1/tools/:id/run', express.json(), (req, res) => {
        stepRuns.push({ tool: req.params.id, auth: req.headers.authorization || null });
        res.json({ state: 'succeeded', tool: req.params.id, result: { data: { text: String(req.body.input.text || '').toUpperCase() } } });
    });
    app.use('/api/v1/made-tools', routes);
    server = http.createServer(app).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const root = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, { as, body } = {}) => {
        const res = await fetch(root + path, { method, headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* empty */ }
        return { status: res.status, body: json };
    };
    try {
        const prompt = await call('POST', '/api/v1/made-tools', { as: 'ada', body: {
            slug: 'reply-kindly', name: 'Reply kindly', summary: 'Drafts a short, kind reply to a message.', kind: 'prompt',
            input: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } },
            output: { kind: 'json', schema: { type: 'object', required: ['reply'], properties: { reply: { type: 'string' } } } },
            prompt: { instructions: 'Write a short, kind reply to the message.', model: 'gpt-5-nano' }, visibility: 'public',
        } });
        assert.strictEqual(prompt.status, 201, JSON.stringify(prompt.body));
        const chain = await call('POST', '/api/v1/made-tools', { as: 'ada', body: {
            slug: 'shout', name: 'Shout', summary: 'Upper-cases a message, twice.', kind: 'chain',
            input: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } }, output: { kind: 'json', schema: { type: 'object' } },
            chain: { steps: [{ tool: 'upper', name: 'Shout it', input: { text: '{{input.text}}' } }, { tool: 'upper', name: 'Again', input: { text: '{{steps.0.text}}' } }] }, visibility: 'public',
        } });
        assert.strictEqual(chain.status, 201, JSON.stringify(chain.body));
        const inputs = { [prompt.body.id]: { message: 'You did great.' }, [chain.body.id]: { text: 'you rock' } };

        // Every dry_run, on both addresses, signed in or not: refused, and nothing ran, was asked or was counted.
        for (const id of Object.keys(inputs)) {
            for (const base of [`/api/v1/tools/${id}/run`, `/api/v1/made-tools/${id}/run`]) {
                // The last: dry_run after 1000 other parameters, past what Express's query parser keeps in req.query.
                for (const q of ['?dry_run=1', '?dry_run=true', '?dry_run=0', '?dry_run=false', '?dry_run', '?dry_run=yes', '?dry_run[]=1', `?${PAD}&dry_run=1`]) {
                    for (const as of ['bo', undefined]) {
                        const r = await call('POST', base + q, { as, body: { input: inputs[id] } });
                        assert.deepStrictEqual([r.status, r.body && r.body.code], [501, 'tools.run.dry_run_off'], `${base}${q.slice(0, 40)} as ${as || 'nobody'}: ${JSON.stringify(r.body)}`);
                    }
                }
            }
        }
        assert.deepStrictEqual([aiCalls.length, stepRuns.length], [0, 0], 'a dry run of a made tool asks no model and runs no step');
        for (const id of Object.keys(inputs)) assert.strictEqual((await call('GET', `/api/v1/made-tools/${id}`)).body.runs, 0, 'a dry run is not counted');

        // Without dry_run the same request is the real run it always was.
        const ran = await call('POST', `/api/v1/tools/${prompt.body.id}/run`, { as: 'bo', body: { input: inputs[prompt.body.id] } });
        assert.deepStrictEqual([ran.status, ran.body.state, ran.body.result.data.reply], [200, 'succeeded', 'Thank you.'], JSON.stringify(ran.body));
        const chained = await call('POST', `/api/v1/made-tools/${chain.body.id}/run`, { as: 'bo', body: { input: inputs[chain.body.id] } });
        assert.deepStrictEqual([chained.status, chained.body.state], [200, 'succeeded'], JSON.stringify(chained.body));
        assert.deepStrictEqual([aiCalls.length, stepRuns.length, stepRuns[0].auth], [1, 2, 'Bearer bo'], 'the real runs ran, the steps as the caller');
        console.log('made tools dry run: any dry_run on /api/v1/tools/mtl_…/run and /api/v1/made-tools/:id/run is refused 501 tools.run.dry_run_off; no model, no chain step, no count; without it the run still runs: all checks passed');
    } finally {
        server.close();
    }
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
