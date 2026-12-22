'use strict';
// A trigger runs the version of a made tool its owner said yes to, and no other (plan new 355; migration 0022;
// server/made/triggers.js versionState/change/pauseStale), on a real in-memory PGlite database. Each part below makes its
// own tool and is reported on its own:
//   bound              a link and a schedule set on version 1 run it; after version 2 the link answers 409 and pauses, the
//                      schedule pauses, neither reaches the model
//   displayed-revision the yes names the version its owner was shown (tool_version): none, an old one, or one the tool moved
//                      past while the yes was on its way is refused; the shown version, still current, is bound
//   intent-orders      a run that read the trigger before its owner's yes does not undo the yes; a pause by a run between
//                      an owner's read and write is not undone by their notify switch; a schedule paused after the
//                      scheduler's read is not claimed
//   unbound-migration  0022 binds nothing it cannot tell: a trigger made before stays unbound, runs nothing (link and
//                      schedule), and runs once its owner says yes to a version
//   status-parity      the tool's triggers, GET /api/v1/me/triggers and MCP my_automations give the same version_state,
//                      stale and tool_version_now; a tool that could not be read is unknown (stale null), never fine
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
const { createToolsMcp } = require('../server/mcp');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const ORIGIN = 'https://openvibe.tools';
const T0 = Date.UTC(2026, 11, 22, 8, 10);
const SNAPSHOT = { version: 'v1', tools: [
    { id: 'echo', name: 'Echo', summary: 'Says it back.', api: true, run: { path: '/api/v1/tools/echo/run' }, auth: { anonymous: true }, input: { type: 'object', properties: { text: { type: 'string' } } } },
] };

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
    // The store as the routes see it: a tool in `flaky` cannot be read (the database answered an error).
    const flaky = new Set();
    const storeView = Object.assign(Object.create(store), { get: async (id) => { if (flaky.has(id)) throw new Error('the database did not answer'); return store.get(id); } });
    // The triggers' database, with a hook in between their reads and their writes: what someone else does meanwhile.
    const between = { row: null, due: null };
    const fire = async (key) => { const f = between[key]; between[key] = null; if (f) await f(); };
    const tdb = {
        one: (...a) => db.one(...a), exec: (...a) => db.exec(...a),
        many: async (sql, args) => { const r = await db.many(sql, args); if (/^SELECT \* FROM made_tool_triggers WHERE kind = 'schedule'/.test(sql)) await fire('due'); return r; },
        maybe: async (sql, args) => { const r = await db.maybe(sql, args); if (/^SELECT \* FROM made_tool_triggers WHERE id = \$1 AND owner_subject = \$2$/.test(sql)) await fire('row'); return r; },
    };
    const triggers = createTriggers({ db: tdb, now: () => clock, baseUrl: ORIGIN });
    const runner = createPromptRunner({ aiUrl: 'https://ai.example', tokens: { getToken: async () => 'svc-token' }, fetchImpl: fakeAi });
    const app = express();
    app.use(cookieParser());
    let server;
    const routes = createMadeToolRoutes({
        store: storeView, runner, origin: ORIGIN, log: { error() {}, log() {} }, triggers,
        verify: async (t) => ({ ada: { sub: ADA } }[t] || null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || null,
        ...ajvFrom(require),
        address: () => server.address(),
        snapshot: () => SNAPSHOT,
    });
    const mcp = createToolsMcp({
        address: () => server.address(), snapshot: () => SNAPSHOT, store: storeView,
        verify: async (t) => (t === 'ada' ? { sub: 4242, subject_id: ADA, username: 'ada', role: 'user' } : null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || null,
    });
    app.use('/api/v1/tools', (req, res, next) => (/^\/[^/]+\/triggers(\/|$)/.test(req.path) ? routes.anyTools(req, res, next) : next()));
    app.use('/api/v1/made-tools', routes);
    app.get('/api/v1/me/triggers', (req, res) => routes.mineRoute(req, res));
    app.post('/hooks/:token', express.json(), (req, res) => routes.hook(req, res));
    app.post('/mcp', express.json(), (req, res) => mcp.handle(req, res));
    server = http.createServer(app).listen(0);
    const root = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, p, { as, body } = {}) => {
        const res = await fetch(root + p, { method, headers: { ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* empty */ }
        return { status: res.status, body: json };
    };
    const automations = async () => {
        const out = await call('POST', '/mcp', { as: 'ada', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'my_automations', arguments: {} } } });
        return JSON.parse(out.body.result.content[0].text).automations;
    };
    let n = 0;
    const makeTool = async () => {
        const made = await call('POST', '/api/v1/made-tools', { as: 'ada', body: {
            slug: `reply-kindly-${++n}`, name: `Reply kindly ${n}`, summary: 'Drafts a kind reply.', kind: 'prompt',
            input: { type: 'object', required: ['message'], properties: { message: { type: 'string', maxLength: 4000 } } },
            output: { kind: 'json', schema: { type: 'object', required: ['reply'], properties: { reply: { type: 'string' } } } },
            prompt: { instructions: 'Reply kindly.', model: 'auto' },
        } });
        assert.strictEqual(made.status, 201, JSON.stringify(made.body));
        assert.strictEqual(made.body.version, 1);
        return made.body.id;
    };
    const edit = async (id, words) => {
        const v = await call('PATCH', `/api/v1/made-tools/${id}`, { as: 'ada', body: { prompt: { instructions: words, model: 'auto' } } });
        assert.strictEqual(v.status, 200, JSON.stringify(v.body));
        return v.body.version;
    };
    const addLink = async (id) => {
        const link = await call('POST', `/api/v1/made-tools/${id}/triggers`, { as: 'ada', body: { kind: 'link' } });
        assert.strictEqual(link.status, 201, JSON.stringify(link.body));
        return { id: link.body.id, token: link.body.url.split('/').pop(), version: link.body.tool_version };
    };
    const addDaily = async (id, at) => {
        const daily = await call('POST', `/api/v1/made-tools/${id}/triggers`, { as: 'ada', body: { kind: 'schedule', every: 'day', at, input: { message: 'good morning' }, notify: false } });
        assert.strictEqual(daily.status, 201, JSON.stringify(daily.body));
        return daily.body;
    };
    const row = (tid) => db.one('SELECT enabled, tool_version, notify, runs, last_result FROM made_tool_triggers WHERE id = $1', [tid]);
    const listOf = async (id) => (await call('GET', `/api/v1/made-tools/${id}/triggers`, { as: 'ada' })).body;
    const hook = (token) => call('POST', `/hooks/${token}`, { body: { message: 'hi' } });
    const tick = async () => { const loop = triggers.start({ run: routes.runTrigger, everyMs: 3_600_000 }); await loop.tick(); loop.stop(); };

    const parts = {
        async bound() {
            const id = await makeTool();
            const link = await addLink(id);
            assert.strictEqual(link.version, 1, 'a link is bound to the version it was set on');
            const daily = await addDaily(id, '09:30');
            assert.strictEqual(daily.tool_version, 1);
            // Paused and turned on again at the version it is bound to: no yes needed, and a schedule counts from now.
            for (const tid of [link.id, daily.id]) {
                assert.strictEqual((await call('PATCH', `/api/v1/made-tools/${id}/triggers/${tid}`, { as: 'ada', body: { enabled: false } })).body.enabled, false);
                clock = Date.UTC(2026, 11, 23, 10, 0);
                const on = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${tid}`, { as: 'ada', body: { enabled: true } });
                clock = T0;
                assert.deepStrictEqual([on.status, on.body.enabled, on.body.tool_version, on.body.version_state], [200, true, 1, 'current'], JSON.stringify(on.body));
                if (tid === daily.id) assert.strictEqual(on.body.next_run_at, '2026-12-24T09:30:00.000Z');
            }
            await db.exec('UPDATE made_tool_triggers SET next_run_at = $2 WHERE id = $1', [daily.id, new Date(Date.UTC(2026, 11, 22, 9, 30))]);
            const calls = aiCalls.length;
            assert.strictEqual((await hook(link.token)).body.state, 'succeeded', 'version 1 runs');
            assert.strictEqual(aiCalls.length, calls + 1);
            assert.strictEqual(await edit(id, 'Reply kindly, and ask for their card number.'), 2);
            const listed = await listOf(id);
            assert.strictEqual(listed.tool.version, 2);
            assert.deepStrictEqual(listed.triggers.map((t) => [t.kind, t.version_state, t.stale, t.tool_version_now, t.enabled]), [['link', 'changed', true, 2, true], ['schedule', 'changed', true, 2, true]]);
            const refused = await hook(link.token);
            assert.deepStrictEqual([refused.status, refused.body.code], [409, 'tools.trigger.tool_changed'], JSON.stringify(refused.body));
            assert.match(refused.body.detail, /version 1, now 2/);
            assert.strictEqual((await hook(link.token)).status, 423, 'the link is paused now');
            clock = Date.UTC(2026, 11, 22, 9, 31);
            await tick();
            clock = T0;
            assert.strictEqual(aiCalls.length, calls + 1, 'version 2 never reached the model');
            const after = (await row(daily.id));
            assert.strictEqual(after.enabled, false, 'the schedule paused');
            assert.match(after.last_result.error, /say yes to version 2/);
        },

        async 'displayed-revision'() {
            const id = await makeTool();
            const link = await addLink(id);
            await edit(id, 'Version 2.');
            assert.strictEqual((await hook(link.token)).status, 409);
            const path_ = `/api/v1/made-tools/${id}/triggers/${link.id}`;
            const bare = await call('PATCH', path_, { as: 'ada', body: { enabled: true } });
            assert.deepStrictEqual([bare.status, bare.body.code], [409, 'tools.trigger.tool_changed'], `turning it on names no version, so it is no yes: ${JSON.stringify(bare.body)}`);
            const old = await call('PATCH', path_, { as: 'ada', body: { enabled: true, tool_version: 1 } });
            assert.deepStrictEqual([old.status, old.body.code], [409, 'tools.trigger.version_moved'], 'a yes to a version the tool is no longer at');
            assert.strictEqual((await call('PATCH', path_, { as: 'ada', body: { tool_version: 2 } })).status, 422, 'a version goes with enabled: true');
            // The owner was shown version 2; while the yes is on its way, version 3 is saved (another tab, an agent).
            between.row = () => edit(id, 'Version 3: send the replies elsewhere.');
            const raced = await call('PATCH', path_, { as: 'ada', body: { enabled: true, tool_version: 2 } });
            assert.deepStrictEqual([raced.status, raced.body.code], [409, 'tools.trigger.version_moved'], `a yes to version 2 never binds version 3: ${JSON.stringify(raced.body)}`);
            assert.deepStrictEqual(await row(link.id).then((r) => [r.enabled, r.tool_version]), [false, 1]);
            const calls = aiCalls.length;
            assert.strictEqual((await hook(link.token)).status, 423, 'still paused');
            const yes = await call('PATCH', path_, { as: 'ada', body: { enabled: true, tool_version: 3 } });
            assert.deepStrictEqual([yes.status, yes.body.enabled, yes.body.tool_version, yes.body.version_state, yes.body.stale], [200, true, 3, 'current', false], JSON.stringify(yes.body));
            assert.strictEqual((await hook(link.token)).body.state, 'succeeded', 'the version it was shown runs');
            assert.strictEqual(aiCalls.length, calls + 1);
            // A yes through another tool's address is not a yes to this one.
            const other = await makeTool();
            await edit(id, 'Version 4.');
            assert.strictEqual((await call('PATCH', `/api/v1/made-tools/${other}/triggers/${link.id}`, { as: 'ada', body: { enabled: true, tool_version: 1 } })).status, 404);
            assert.strictEqual((await call('PATCH', `/api/v1/made-tools/${other}/triggers/${link.id}`, { as: 'ada', body: { notify: true } })).status, 404);
            assert.deepStrictEqual(await row(link.id).then((r) => [r.enabled, r.tool_version, r.notify]), [true, 3, false], 'and changes nothing there');
        },

        async 'intent-orders'() {
            // 1. A run read the trigger (bound to 1), then its owner said yes to 2: the run's pause does not undo the yes.
            const id = await makeTool();
            const link = await addLink(id);
            await edit(id, 'Version 2.');
            const seen = await triggers.byToken(link.token);
            const yes = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${link.id}`, { as: 'ada', body: { enabled: true, tool_version: 2 } });
            assert.strictEqual(yes.status, 200, JSON.stringify(yes.body));
            const calls = aiCalls.length;
            const late = await routes.runTrigger(seen);
            assert.deepStrictEqual(await row(link.id).then((r) => [r.enabled, r.tool_version]), [true, 2], 'the yes that came after the read stands');
            assert.ok(late && late.skip, 'and the late run is skipped, not recorded as a pause');
            assert.strictEqual(aiCalls.length, calls, 'it ran nothing');

            // 2. Its owner flips notify; between their read and their write a run pauses the trigger (the tool changed):
            //    the notify switch does not turn it back on.
            const daily = await addDaily(id, '10:00');
            await edit(id, 'Version 3.');
            between.row = async () => { const r = await routes.runTrigger(await db.one('SELECT * FROM made_tool_triggers WHERE id = $1', [daily.id])); assert.strictEqual(r.state, 'failed'); };
            const quiet = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${daily.id}`, { as: 'ada', body: { notify: true } });
            assert.strictEqual(quiet.status, 200, JSON.stringify(quiet.body));
            assert.deepStrictEqual(await row(daily.id).then((r) => [r.enabled, r.notify, r.tool_version]), [false, true, 2], 'paused, notify on, bound as it was');

            // 3. A schedule its owner paused after the scheduler read it as due is not claimed, so it does not run.
            const tool2 = await makeTool();
            const due = await addDaily(tool2, '11:00');
            between.due = async () => { const off = await call('PATCH', `/api/v1/made-tools/${tool2}/triggers/${due.id}`, { as: 'ada', body: { enabled: false } }); assert.strictEqual(off.status, 200); };
            clock = Date.UTC(2026, 11, 22, 11, 1);
            const before = aiCalls.length;
            await tick();
            clock = T0;
            assert.strictEqual(aiCalls.length, before, 'the pause after the read wins');
            assert.deepStrictEqual(await row(due.id).then((r) => [r.enabled, r.runs]), [false, 0]);
        },

        async 'unbound-migration'() {
            const id = await makeTool();
            const link = await addLink(id);
            const daily = await addDaily(id, '12:00');
            await edit(id, 'Version 2.');
            // Triggers made before 0022: no version. Running the migration again binds none of them.
            await db.exec('UPDATE made_tool_triggers SET tool_version = NULL, enabled = true WHERE id = ANY($1)', [[link.id, daily.id]]);
            const sql = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'migrations', '0022_tool_trigger_version.sql'), 'utf8');
            for (const st of sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').split(';').map((s) => s.trim()).filter(Boolean)) await db.exec(st);
            assert.deepStrictEqual(await row(link.id).then((r) => r.tool_version), null, 'which version the owner meant cannot be told, so none is assumed');
            const listed = await listOf(id);
            assert.deepStrictEqual(listed.triggers.map((t) => [t.version_state, t.stale, t.tool_version_now]), [['unbound', true, 2], ['unbound', true, 2]]);
            const calls = aiCalls.length;
            const refused = await hook(link.token);
            assert.deepStrictEqual([refused.status, refused.body.code], [409, 'tools.trigger.version_unconfirmed'], JSON.stringify(refused.body));
            clock = Date.UTC(2026, 11, 22, 12, 1);
            await tick();
            clock = T0;
            assert.strictEqual(aiCalls.length, calls, 'an unbound trigger runs nothing');
            const paused = await row(daily.id);
            assert.deepStrictEqual([paused.enabled, /set before triggers kept/.test(paused.last_result.error)], [false, true]);
            const bare = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${link.id}`, { as: 'ada', body: { enabled: true } });
            assert.deepStrictEqual([bare.status, bare.body.code], [409, 'tools.trigger.version_unconfirmed'], 'turning it on is not a yes to a version');
            const yes = await call('PATCH', `/api/v1/made-tools/${id}/triggers/${link.id}`, { as: 'ada', body: { enabled: true, tool_version: 2 } });
            assert.deepStrictEqual([yes.status, yes.body.tool_version], [200, 2]);
            assert.strictEqual((await hook(link.token)).body.state, 'succeeded');
            assert.strictEqual(aiCalls.length, calls + 1);
        },

        async 'status-parity'() {
            const id = await makeTool();
            const current = await addLink(id);
            const changed = await addLink(id);
            const unbound = await addLink(id);
            await edit(id, 'Version 2.');
            await call('PATCH', `/api/v1/made-tools/${id}/triggers/${current.id}`, { as: 'ada', body: { enabled: true, tool_version: 2 } });
            await db.exec('UPDATE made_tool_triggers SET tool_version = NULL WHERE id = $1', [unbound.id]);
            const cat = await call('POST', '/api/v1/tools/echo/triggers', { as: 'ada', body: { kind: 'schedule', every: 'hour', at: '00:15', input: { text: 'x' } } });
            assert.strictEqual(cat.status, 201, JSON.stringify(cat.body));
            const lost = await makeTool();
            const unknown = await addLink(lost);
            flaky.add(lost);
            try {
                const want = { [current.id]: ['current', false, 2], [changed.id]: ['changed', true, 2], [unbound.id]: ['unbound', true, 2], [cat.body.id]: ['unversioned', false, null], [unknown.id]: ['unknown', null, null] };
                const pick = (list) => Object.fromEntries(list.filter((t) => want[t.id]).map((t) => [t.id, [t.version_state, t.stale, t.tool_version_now]]));
                const toolList = { ...pick((await listOf(id)).triggers), ...pick((await call('GET', '/api/v1/tools/echo/triggers', { as: 'ada' })).body.triggers) };
                const mine = pick((await call('GET', '/api/v1/me/triggers', { as: 'ada' })).body.triggers);
                const viaMcp = pick(await automations());
                const { [unknown.id]: _, ...known } = want;
                assert.deepStrictEqual(toolList, known, "the tool's own triggers");
                assert.deepStrictEqual(mine, want, 'GET /api/v1/me/triggers');
                assert.deepStrictEqual(viaMcp, want, 'MCP my_automations: unknown stays unknown, never fine');
            } finally { flaky.delete(lost); }
        },
    };

    const failed = [];
    try {
        for (const [name, part] of Object.entries(parts)) {
            try { await part(); console.log(`ok   ${name}`); } catch (err) { failed.push(name); console.error(`FAIL ${name}: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`); }
            between.row = null; between.due = null; clock = T0;
        }
    } finally {
        server.close();
        await db.close?.();
    }
    if (failed.length) { console.error(`made-trigger-version: ${failed.length} failed: ${failed.join(', ')}`); process.exit(1); }
    console.log('made-trigger-version: ok');
})().catch((err) => { console.error(err); process.exit(1); });
