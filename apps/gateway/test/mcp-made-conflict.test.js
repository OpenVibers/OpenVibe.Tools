'use strict';
// MCP make_tool and bring_tool against the real made-tools routes and store (a real in-memory PGlite database), the
// twin of the make page's 409 (make-page-run.test.js):
//   - a person at the tool limit (200) is told so, after one save: before, any 409 counted as "the name is taken",
//     so the agent saved three times and answered "its name is taken. Try other words.";
//   - a short name they already use (the real store's 409 tools.made.slug_taken) is still made under another,
//     made-body.js's freshSlug: the draft's start and four letters or digits.
const assert = require('assert');
const http = require('http');
const express = require('express');
const { createDb } = require('openvibe-sdk/db');
const { openToolsDb } = require('../../_shared/db');
const { ajvFrom } = require('../../_shared/tools/run');
const { createMadeTools } = require('../server/made/store');
const { createMadeToolRoutes } = require('../server/made/routes');
const { createToolsMcp } = require('../server/mcp');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const STEP = 'export default defineComponent({ async run() { return 1; } })';

(async () => {
    const { db, ready } = openToolsDb({ createDb, service: 'tools-test', log: { warn() {}, info() {}, log() {}, error() {} } });
    await ready;
    const runner = { async run() { return { data: { name: 'Meeting notes', summary: 'Its actions.', instructions: 'List the actions.', inputs: [{ label: 'Note', kind: 'long' }], answer: 'text', fields: [] }, model: 'm' }; } };
    const real = createMadeTools({ db });
    // stale: the list a draft reads is a moment old (the name was taken since), so only the save can say so.
    let stale = false;
    const store = { ...real, listMine: async (sub) => (stale ? [] : real.listMine(sub)) };
    const saves = [];
    const app = express();
    app.use((req, res, next) => { if (req.method === 'POST' && req.path === '/api/v1/made-tools') saves.push(req.path); next(); });
    app.use('/api/v1/made-tools', createMadeToolRoutes({
        store, runner, origin: 'https://openvibe.tools', log: { error() {}, log() {} },
        verify: async (t) => (t === 'ada' ? { sub: ADA, username: 'ada' } : null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || null,
        ...ajvFrom(require),
    }));
    const mcp = createToolsMcp({
        address: () => server.address(), snapshot: () => ({ tools: [] }), store,
        verify: async (t) => (t === 'ada' ? { sub: 4242, subject_id: ADA, username: 'ada', role: 'user' } : null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || null,
    });
    app.post('/mcp', express.json(), (req, res) => mcp.handle(req, res));
    const server = http.createServer(app).listen(0, '127.0.0.1');
    await new Promise((ok) => server.once('listening', ok));
    let n = 0;
    const call = async (name, args) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ada' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) });
        const b = await res.json();
        return { error: !!b.result.isError, text: b.result.content[0].text };
    };
    const tool = (slug) => ({ slug, name: slug, summary: 's', kind: 'prompt', input: { type: 'object', properties: {} }, output: { kind: 'text' }, prompt: { instructions: 'x', model: 'auto' } });
    try {
        // ── a short name already used, seen only by the save: made under another ──
        await real.create(ADA, tool('meeting-notes'));
        await real.create(ADA, tool('one'));
        stale = true;
        const made = await call('make_tool', { description: 'Turn a meeting note into its actions' });
        assert.ok(!made.error, made.text);
        const mt = JSON.parse(made.text).made;
        const row = await real.get(mt.id);
        assert.match(row.slug, /^meeting-notes-[a-z0-9]{4}$/, 'another short name, made-body.js\'s');
        assert.strictEqual(saves.length, 2, 'saved twice: the taken name, then another');
        saves.length = 0;
        const brought = await call('bring_tool', { from: 'pipedream', code: STEP, name: 'one' });
        assert.ok(!brought.error, brought.text);
        assert.match((await real.get(JSON.parse(brought.text).made.id)).slug, /^one-[a-z0-9]{4}$/);
        assert.strictEqual(saves.length, 2);
        stale = false;

        // ── at the tool limit: said once, as it is ──
        const have = (await real.listMine(ADA)).length;
        for (let i = have; i < 200; i++) await real.create(ADA, tool(`t-${i}`));
        for (const [name, args] of [['make_tool', { description: 'Turn a meeting note into its actions' }], ['bring_tool', { from: 'pipedream', code: STEP, name: 'two' }]]) {
            saves.length = 0;
            const out = await call(name, args);
            assert.deepStrictEqual([out.error, out.text], [true, 'A person keeps at most 200 tools: delete one first'], `${name}: the limit, not "its name is taken"`);
            assert.strictEqual(saves.length, 1, `${name}: saved once, not tried again`);
        }
        assert.strictEqual((await real.listMine(ADA)).length, 200, 'nothing more made');
    } finally {
        server.close();
    }
    console.log('mcp made conflict: a taken short name is made under another (made-body.js); at the tool limit make_tool and bring_tool say so after one save');
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
