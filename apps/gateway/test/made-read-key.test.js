'use strict';
// A delegated key the person granted only reading in Tools (Connect's Apps page; `delegated: { scope: 'read' }`) reads
// /api/v1/made-tools as on /mcp, and nothing more (server/made/routes.js person(), server/key-scope.js). With it, a run,
// a make, a draft, an import, a change or delete of a tool, and every trigger change (on a made tool and on a catalogue
// tool) are refused 403 capability.denied before anything runs, is asked of a model or is saved; its lists still answer.
// A key with no scope or an unknown one counts as read. A read-and-write key and the person's own sign-in still run.
// On a real in-memory PGlite database, with a stand-in OpenVibe.AI that counts every call.
const assert = require('assert');
const http = require('http');
const express = require('express');
const cookieParser = require('cookie-parser');
const { createDb } = require('openvibe-sdk/db');
const { openToolsDb } = require('../../_shared/db');
const { ajvFrom } = require('../../_shared/tools/run');
const { createMadeTools } = require('../server/made/store');
const { createPromptRunner } = require('../server/made/prompt');
const { createTriggers } = require('../server/made/triggers');
const { createMadeToolRoutes } = require('../server/made/routes');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const delegated = (scope) => ({ sub: 4242, subject_id: ADA, username: 'ada', role: 'user', typ: 'delegated', delegated: { by: 'ck_01JCZ3NDEKTSV4RRFFQ69G5FA0', ...(scope ? { scope } : {}), services: ['tools'] } });
const TOKENS = {
    ada: { sub: 4242, subject_id: ADA, username: 'ada' },
    'ada-read': delegated('read'),
    'ada-write': delegated('write'),
    'ada-noscope': delegated(null),
    'ada-odd': delegated('admin'),
    'ada-typ-only': { sub: 4242, subject_id: ADA, username: 'ada', typ: 'delegated' },
};
const SNAPSHOT = { version: 'v1', tools: [
    { id: 'echo', name: 'Echo', summary: 'Says it back.', api: true, run: { path: '/api/v1/tools/echo/run' }, auth: { anonymous: true }, input: { type: 'object', properties: { text: { type: 'string' } } } },
] };

(async () => {
    const { db, ready } = openToolsDb({ createDb, service: 'tools-test', log: { warn() {}, info() {}, log() {}, error() {} } });
    await ready;
    let aiCalls = 0;
    const fakeAi = async () => {
        aiCalls++;
        return new Response(JSON.stringify({ run: { id: 'run_1', status: 'succeeded', output: { model: 'gpt-5-nano', choices: [{ message: { role: 'assistant', content: '{"reply":"Thank you."}' } }] }, usage: { tokens_in: 10, tokens_out: 4, cost_usd: 0.00001 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    let valCalls = 0;
    const store = createMadeTools({ db });
    const runner = createPromptRunner({ aiUrl: 'https://ai.example', tokens: { getToken: async () => 'svc-token' }, fetchImpl: fakeAi });
    const triggers = createTriggers({ db, baseUrl: 'https://openvibe.tools' });
    const app = express();
    app.use(cookieParser());
    let server;
    const routes = createMadeToolRoutes({
        store, runner, triggers, origin: 'https://openvibe.tools', log: { error() {}, log() {} },
        verify: async (t) => TOKENS[t] || null,
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || (req.cookies && req.cookies.ov_token) || null,
        valFetch: async () => { valCalls++; return new Response('{}', { status: 404 }); },
        fetchImpl: async () => { valCalls++; return new Response('{}', { status: 404 }); },
        snapshot: () => SNAPSHOT, ...ajvFrom(require),
        address: () => server.address(),
    });
    // As index.js mounts them.
    const madeRunBody = express.json({ limit: '256kb' });
    app.post('/api/v1/tools/:id/run', (req, res, next) => (/^mtl_/.test(req.params.id) ? madeRunBody(req, res, (err) => (err ? next(err) : routes.runRoute(req, res))) : next()));
    app.use('/api/v1/tools', (req, res, next) => (/^\/[^/]+\/triggers(\/|$)/.test(req.path) ? routes.anyTools(req, res, next) : next()));
    app.get('/api/v1/me/triggers', (req, res) => routes.mineRoute(req, res));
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
    const toolBody = (slug) => ({
        slug, name: 'Reply kindly', summary: 'Drafts a short, kind reply to a message.', kind: 'prompt',
        input: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } },
        output: { kind: 'json', schema: { type: 'object', required: ['reply'], properties: { reply: { type: 'string' } } } },
        prompt: { instructions: 'Write a short, kind reply to the message.', model: 'gpt-5-nano' }, visibility: 'private',
    });
    try {
        const made = await call('POST', '/api/v1/made-tools', { as: 'ada', body: toolBody('reply-kindly') });
        assert.strictEqual(made.status, 201, JSON.stringify(made.body));
        const id = made.body.id;
        const trig = await call('POST', `/api/v1/made-tools/${id}/triggers`, { as: 'ada', body: { kind: 'schedule', every: 'day', at: '09:30', input: { message: 'good morning' } } });
        assert.strictEqual(trig.status, 201, JSON.stringify(trig.body));
        const tid = trig.body.id;
        const catTrig = await call('POST', '/api/v1/tools/echo/triggers', { as: 'ada', body: { kind: 'schedule', every: 'day', at: '10:00', input: { text: 'hi' } } });
        assert.strictEqual(catTrig.status, 201, JSON.stringify(catTrig.body));
        const before = { tool: (await call('GET', `/api/v1/made-tools/${id}`, { as: 'ada' })).body, triggers: (await call('GET', '/api/v1/me/triggers', { as: 'ada' })).body };

        // Everything that runs, makes, drafts or changes: refused to a read key, a key with no scope and one with an odd scope.
        const changes = [
            ['POST', `/api/v1/made-tools/${id}/run`, { input: { message: 'hello' } }],
            ['POST', `/api/v1/tools/${id}/run`, { input: { message: 'hello' } }],
            ['POST', '/api/v1/made-tools', toolBody('reply-again')],
            ['POST', '/api/v1/made-tools/draft', { description: 'A tool that writes a kind reply to a message' }],
            ['POST', '/api/v1/made-tools/import/val', { url: 'https://www.val.town/x/ada/reply' }],
            ['POST', '/api/v1/made-tools/import/pipedream', { url: 'https://pipedream.com/apps/x/actions/y' }],
            ['PATCH', `/api/v1/made-tools/${id}`, { name: 'Taken over' }],
            ['DELETE', `/api/v1/made-tools/${id}`],
            ['POST', `/api/v1/made-tools/${id}/triggers`, { kind: 'link' }],
            ['PATCH', `/api/v1/made-tools/${id}/triggers/${tid}`, { enabled: false }],
            ['DELETE', `/api/v1/made-tools/${id}/triggers/${tid}`],
            ['POST', '/api/v1/tools/echo/triggers', { kind: 'link' }],
            ['PATCH', `/api/v1/tools/echo/triggers/${catTrig.body.id}`, { enabled: false }],
            ['DELETE', `/api/v1/tools/echo/triggers/${catTrig.body.id}`],
        ];
        for (const as of ['ada-read', 'ada-noscope', 'ada-odd', 'ada-typ-only']) {
            for (const [method, path, body] of changes) {
                const r = await call(method, path, { as, body });
                assert.deepStrictEqual([r.status, r.body && r.body.code], [403, 'capability.denied'], `${method} ${path} as ${as}: ${JSON.stringify(r.body)}`);
                assert.match(r.body.detail, /may only read/);
            }
        }
        assert.deepStrictEqual([aiCalls, valCalls], [0, 0], 'a read key asks no model and fetches nothing');
        const after = { tool: (await call('GET', `/api/v1/made-tools/${id}`, { as: 'ada' })).body, triggers: (await call('GET', '/api/v1/me/triggers', { as: 'ada' })).body };
        assert.deepStrictEqual(after, before, 'a read key changed no tool, no run count and no trigger');
        assert.strictEqual((await call('GET', '/api/v1/made-tools?mine=1', { as: 'ada' })).body.count, 1, 'a read key made no tool');

        // Its reads still answer.
        const mine = await call('GET', '/api/v1/made-tools?mine=1', { as: 'ada-read' });
        assert.deepStrictEqual([mine.status, mine.body.count], [200, 1], JSON.stringify(mine.body));
        assert.strictEqual((await call('GET', `/api/v1/made-tools/${id}`, { as: 'ada-read' })).status, 200);
        const listed = await call('GET', `/api/v1/made-tools/${id}/triggers`, { as: 'ada-read' });
        assert.deepStrictEqual([listed.status, listed.body.triggers.length], [200, 1], JSON.stringify(listed.body));
        assert.strictEqual((await call('GET', '/api/v1/tools/echo/triggers', { as: 'ada-read' })).status, 200);
        assert.deepStrictEqual([(await call('GET', '/api/v1/me/triggers', { as: 'ada-read' })).body.count], [2]);

        // A read-and-write key and the person themself still run, at both addresses.
        for (const [as, path] of [['ada-write', `/api/v1/made-tools/${id}/run`], ['ada', `/api/v1/tools/${id}/run`]]) {
            const ran = await call('POST', path, { as, body: { input: { message: 'hello' } } });
            assert.deepStrictEqual([ran.status, ran.body.state], [200, 'succeeded'], `${as}: ${JSON.stringify(ran.body)}`);
        }
        assert.strictEqual(aiCalls, 2);
        const off = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${tid}`, { as: 'ada-write', body: { enabled: false } });
        assert.deepStrictEqual([off.status, off.body.enabled], [200, false], JSON.stringify(off.body));
        console.log('made tools read key: a read-only delegated key reads, and is refused 403 before every run, make, draft, import, change and trigger change; read and write keys still run: all checks passed');
    } finally {
        server.close();
    }
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
