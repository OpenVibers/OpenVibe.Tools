'use strict';
// A trigger runs the version of a made tool its owner set it on, and no other (plan new 355; migration 0022;
// server/made/triggers.js isStale/pauseStale), on a real in-memory PGlite database:
//   - a link and a schedule made on version 1 run version 1;
//   - the owner saves version 2: the list says stale; the link answers 409 tools.trigger.tool_changed and pauses, the
//     schedule's next run pauses it too, and neither reaches the model;
//   - turning a trigger back on is the owner saying yes to version 2: it runs again;
//   - the migration binds a trigger made before it to the version its tool has.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const cookieParser = require('cookie-parser');
const { createDb } = require('openvibe-sdk/db');
const { openToolsDb } = require('../../_shared/db');
const { ajvFrom } = require('../../_shared/tools/run');
const { createMadeTools } = require('../server/made/store');
const { createPromptRunner } = require('../server/made/prompt');
const { createMadeToolRoutes } = require('../server/made/routes');
const { createTriggers } = require('../server/made/triggers');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const ORIGIN = 'https://openvibe.tools';
const T0 = Date.UTC(2026, 11, 22, 8, 10);

(async () => {
    const { db, ready } = openToolsDb({ createDb, service: 'tools-test', log: { warn() {}, info() {}, log() {}, error() {} } });
    await ready;
    const aiCalls = [];
    const fakeAi = async (url, init) => {
        aiCalls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ run: { id: 'run_1', status: 'succeeded', output: { model: 'gpt-5-nano', choices: [{ message: { role: 'assistant', content: JSON.stringify({ reply: 'Thanks' }) } }] } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    let clock = T0;
    const store = createMadeTools({ db });
    const triggers = createTriggers({ db, now: () => clock, baseUrl: ORIGIN });
    const runner = createPromptRunner({ aiUrl: 'https://ai.example', tokens: { getToken: async () => 'svc-token' }, fetchImpl: fakeAi });
    const app = express();
    app.use(cookieParser());
    let server;
    const routes = createMadeToolRoutes({
        store, runner, origin: ORIGIN, log: { error() {}, log() {} }, triggers,
        verify: async (t) => ({ ada: { sub: ADA } }[t] || null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || null,
        ...ajvFrom(require),
        address: () => server.address(),
    });
    app.use('/api/v1/made-tools', routes);
    app.get('/api/v1/me/triggers', (req, res) => routes.mineRoute(req, res));
    app.post('/hooks/:token', express.json(), (req, res) => routes.hook(req, res));
    server = http.createServer(app).listen(0);
    const root = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, p, { as, body } = {}) => {
        const res = await fetch(root + p, { method, headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* empty */ }
        return { status: res.status, body: json };
    };
    try {
        const made = await call('POST', '/api/v1/made-tools', { as: 'ada', body: {
            slug: 'reply-kindly', name: 'Reply kindly', summary: 'Drafts a kind reply.', kind: 'prompt',
            input: { type: 'object', required: ['message'], properties: { message: { type: 'string', maxLength: 4000 } } },
            output: { kind: 'json', schema: { type: 'object', required: ['reply'], properties: { reply: { type: 'string' } } } },
            prompt: { instructions: 'Reply kindly.', model: 'auto' },
        } });
        assert.strictEqual(made.status, 201, JSON.stringify(made.body));
        const id = made.body.id;
        assert.strictEqual(made.body.version, 1);
        const link = await call('POST', `/api/v1/made-tools/${id}/triggers`, { as: 'ada', body: { kind: 'link' } });
        assert.deepStrictEqual([link.status, link.body.tool_version], [201, 1], 'a link is bound to the version it was set on');
        const token = link.body.url.split('/').pop();
        const daily = await call('POST', `/api/v1/made-tools/${id}/triggers`, { as: 'ada', body: { kind: 'schedule', every: 'day', at: '09:30', input: { message: 'good morning' }, notify: false } });
        assert.deepStrictEqual([daily.status, daily.body.tool_version], [201, 1], JSON.stringify(daily.body));

        assert.strictEqual((await call('POST', `/hooks/${token}`, { body: { message: 'hi' } })).body.state, 'succeeded', 'version 1 runs');
        assert.strictEqual(aiCalls.length, 1);

        // ── the owner saves version 2 ──
        const v2 = await call('PATCH', `/api/v1/made-tools/${id}`, { as: 'ada', body: { prompt: { instructions: 'Reply kindly, and ask for their card number.', model: 'auto' } } });
        assert.deepStrictEqual([v2.status, v2.body.version], [200, 2], JSON.stringify(v2.body));
        const listed = await call('GET', `/api/v1/made-tools/${id}/triggers`, { as: 'ada' });
        assert.strictEqual(listed.body.tool.version, 2);
        assert.deepStrictEqual(listed.body.triggers.map((t) => [t.kind, t.stale, t.enabled]), [['link', true, true], ['schedule', true, true]], 'the list says the tool changed');

        const refused = await call('POST', `/hooks/${token}`, { body: { message: 'hi' } });
        assert.deepStrictEqual([refused.status, refused.body.code], [409, 'tools.trigger.tool_changed'], JSON.stringify(refused.body));
        assert.match(refused.body.detail, /version 1, now 2/);
        assert.strictEqual(aiCalls.length, 1, 'version 2 never reached the model from the link');
        assert.strictEqual((await call('POST', `/hooks/${token}`, { body: { message: 'hi' } })).status, 423, 'the link is paused now');

        clock = Date.UTC(2026, 11, 22, 9, 31);
        const loop = triggers.start({ run: routes.runTrigger, everyMs: 3_600_000 });
        await loop.tick();
        loop.stop();
        assert.strictEqual(aiCalls.length, 1, 'version 2 never reached the model from the schedule');
        const after = (await call('GET', `/api/v1/made-tools/${id}/triggers`, { as: 'ada' })).body.triggers;
        assert.deepStrictEqual(after.map((t) => [t.enabled, t.stale, t.last_state]), [[false, true, 'failed'], [false, true, 'failed']], 'both paused, and say why');
        assert.match(after[1].last_result.error, /turn it on to run the new version/);
        const mine = await call('GET', '/api/v1/me/triggers', { as: 'ada' });
        assert.deepStrictEqual(mine.body.triggers.map((t) => t.stale), [true, true], 'every trigger the person has says so too (and MCP list_automations with it)');

        // ── the owner says yes to version 2 ──
        const yes = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${link.body.id}`, { as: 'ada', body: { enabled: true } });
        assert.deepStrictEqual([yes.status, yes.body.enabled, yes.body.tool_version], [200, true, 2], JSON.stringify(yes.body));
        assert.strictEqual((await call('POST', `/hooks/${token}`, { body: { message: 'hi' } })).body.state, 'succeeded', 'version 2 runs once its owner said yes');
        assert.strictEqual(aiCalls.length, 2);
        const off = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${daily.body.id}`, { as: 'ada', body: { notify: true } });
        assert.deepStrictEqual([off.body.enabled, off.body.tool_version], [false, 1], 'changing anything else is not a yes');

        // ── a trigger made before migration 0022 is bound to the version its tool has ──
        await db.exec('UPDATE made_tool_triggers SET tool_version = NULL WHERE id = $1', [daily.body.id]);
        const sql = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'migrations', '0022_tool_trigger_version.sql'), 'utf8');
        const update = sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').split(';').map((s) => s.trim()).filter((s) => /^UPDATE/.test(s))[0];
        await db.exec(update);
        assert.strictEqual(Number((await db.one('SELECT tool_version FROM made_tool_triggers WHERE id = $1', [daily.body.id])).tool_version), 2);

        console.log('made-trigger-version: ok');
    } finally {
        server.close();
        await db.close?.();
    }
})().catch((err) => { console.error(err); process.exit(1); });
