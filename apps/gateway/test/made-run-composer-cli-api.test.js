'use strict';
// One private prompt, one owner, the real made-tool handler and a local AI double.
// OV_CODES_DIR points at an OpenVibe.Codes checkout for its tools run command.
// No client checkout or browser is downloaded; CI without either still checks both HTTP contracts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const h = require('openvibe-shared/browser-harness');
const { createDb } = require('openvibe-sdk/db');
const { openToolsDb } = require('../../_shared/db');
const { ajvFrom } = require('../../_shared/tools/run');
const { createMadeTools } = require('../server/made/store');
const { createPromptRunner } = require('../server/made/prompt');
const { createMadeToolRoutes } = require('../server/made/routes');

const subject = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const identity = { sub: 7, subject_id: subject };
const fixture = 'test.' + Buffer.from(JSON.stringify(identity)).toString('base64url') + '.local';
const codes = process.env.OV_CODES_DIR || path.resolve(__dirname, '../../../../OpenVibe.Codes');
const input = { text: 'A short note' };

(async () => {
    const { db, ready } = openToolsDb({ createDb, service: 'tools-test', log: { info() {}, log() {}, warn() {}, error() {} } });
    await ready;
    const app = express();
    let readOnly = false, exhausted = false;
    const calls = [], runs = [];
    const store = createMadeTools({ db });
    const runner = createPromptRunner({
        aiUrl: 'https://ai.example', tokens: { getToken: async () => 'fixture' },
        fetchImpl: async (_, init) => {
            const body = JSON.parse(init.body);
            calls.push(body);
            if (exhausted) return Response.json({ code: 'ai.allowance_spent', detail: 'Allowance used.' }, { status: 402 });
            const content = body.input.messages[0].content.split('\n')[0];
            return Response.json({ run: { status: 'succeeded', output: { choices: [{ message: { content } }] } } });
        },
    });
    const routes = createMadeToolRoutes({
        store, runner, ...ajvFrom(require),
        extractToken: req => (req.headers.authorization || '').replace(/^Bearer /, ''),
        verify: async token => token === fixture ? (readOnly ? { ...identity, delegated: { scope: 'read' } } : identity) : null,
    });
    app.use((req, res, next) => {
        if (req.method === 'POST' && req.path.endsWith('/run')) {
            const send = res.json.bind(res);
            res.json = body => { runs.push({ path: req.originalUrl, status: res.statusCode, body }); return send(body); };
        }
        next();
    });
    // Same mounts as server/index.js, with the catalogue empty for this fixture.
    app.post('/api/v1/tools/:id/run', express.json({ limit: '256kb' }), routes.runRoute);
    app.use('/api/v1/made-tools', routes);
    app.get('/api/v1/tools/popular', (_, res) => res.json({ tools: [] }));
    app.get('/api/v1/tools', (_, res) => res.json({ tools: [] }));
    const shared = path.dirname(require.resolve('openvibe-shared/package.json'));
    app.get('/ov-composer.js', (_, res) => res.sendFile(path.join(shared, 'ov-composer.js')));
    app.get('/', (_, res) => res.send(`<!doctype html><meta charset="utf-8"><div id="box"></div>
        <script>window.OV_TOOLS_URL=location.origin; window.OV_MADE_TOOLS=true;
        window.OpenVibeNavbar={token:()=>${JSON.stringify(fixture)}};</script>
        <script src="/ov-composer.js"></script><script>OpenVibeComposer.mount(document.getElementById('box'),{preset:'chat',id:'c1'});</script>`));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const call = async (url, body, method = 'POST') => {
        const r = await fetch(base + url, { method, headers: { authorization: 'Bearer ' + fixture, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json();
        if (!url.endsWith('/run')) assert.ok(r.ok, JSON.stringify(j));
        return j;
    };
    let browser;
    try {
        const tool = await call('/api/v1/made-tools', {
            slug: 'short-note', name: 'Short note', summary: 'Shorten the note.', kind: 'prompt', visibility: 'private',
            input: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
            output: { kind: 'text' }, prompt: { instructions: 'First version.', model: 'auto' },
        });
        const made = '/api/v1/made-tools/' + tool.id;
        const api = '/api/v1/tools/' + tool.id + '/run';
        const clients = new Map([['API', () => call(api, { input })], ['made route', () => call(made + '/run', { input })]]);
        if (process.env.OV_CODES_DIR || fs.existsSync(path.join(codes, 'bin/tools.js'))) {
            const { tools } = require(path.resolve(codes, 'bin/tools.js'));
            process.env.OPENVIBE_TOOLS_URL = base;
            process.env.OPENVIBE_TOOLS_TOKEN = fixture;
            clients.set('CLI', async expected => {
                let answer;
                const exit = await tools(['run', tool.id, '--input', JSON.stringify(input)], {
                    json: true, out: line => { answer = JSON.parse(line); },
                });
                assert.equal(exit, expected.ok ? 0 : 1, JSON.stringify(answer));
                assert.equal(answer.ok ? answer.result : answer.error.code, expected.value);
            });
        } else console.log('Codes CLI skipped: set OV_CODES_DIR');
        if (process.env.OV_SKIP_BROWSER !== '1' && h.findChrome()) {
            browser = await h.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
            clients.set('composer', async expected => {
                const n = runs.length;
                const ctx = await browser.newContext();
                try {
                    const p = await h.openPage(browser, ctx, { width: 390, height: 844 });
                    await p.goto(base + '/', { maxMs: 5000 });
                    const until = expr => h.eventually(async () => assert.ok(await p.evaluate(expr), expr));
                    await until('!!document.querySelector("#c1 textarea")');
                    await p.evaluate(`const t=document.querySelector('#c1 textarea'); t.value=${JSON.stringify(input.text)};
                        t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.ovc-more').click();`);
                    await until('!!document.querySelector(".ovc-add-row[data-tool=tools]")');
                    await p.evaluate('document.querySelector(".ovc-add-row[data-tool=tools]").click()');
                    await until('!!document.querySelector(".ovc-tools .ovc-repo-row")');
                    await p.evaluate('document.querySelector(".ovc-tools .ovc-repo-row").click()');
                    await until('!!document.querySelector(".ovc-tools-go")');
                    await p.evaluate('document.querySelector(".ovc-tools-go").click()');
                    await h.eventually(() => assert.equal(runs.length, n + 1, 'composer POST finished'));
                    const selector = expected.ok ? '.ovc-tools-out' : '.ovc-tools .ovc-repo-note';
                    await until(`document.querySelector('${selector}')?.textContent.includes(${JSON.stringify(expected.message || expected.value)})`);
                } finally { await ctx.dispose(); }
            });
        } else if (process.env.OV_REQUIRE_BROWSER === '1') throw Error('Chrome required');
        else console.log('Composer skipped: Chrome unavailable or disabled');

        async function check(expected) {
            for (const [name, invoke] of clients) {
                const before = calls.length, n = runs.length;
                await invoke(expected);
                assert.equal(runs.length, n + 1, name + ' sends one request');
                const { path: sent, status, body } = runs[n];
                assert.equal(sent, name === 'API' ? api : made + '/run');
                assert.equal(status, expected.status || 200, name);
                assert.equal(body.result?.text ?? body.error?.code ?? body.code, expected.value, name);
                assert.equal(calls.length - before, expected.status ? 0 : 1, name + ' model calls');
                if (!expected.status) {
                    assert.deepEqual(calls[before].on_behalf_of, { type: 'user', id: subject }, name);
                    assert.deepEqual(JSON.parse(calls[before].input.messages[1].content), input, name);
                }
            }
        }
        assert.equal(tool.version, 1);
        await check({ ok: true, value: 'First version.' });
        readOnly = true;
        await check({ ok: false, status: 403, value: 'capability.denied', message: 'only read' });
        readOnly = false;
        // Change only the schema first: a cached validator for v1 must not accept this same input at v2.
        const strict = await call(made, { input: { ...tool.input, properties: { text: { type: 'string', minLength: 40 } } } }, 'PATCH');
        assert.equal(strict.version, 2);
        await check({ ok: false, status: 422, value: 'tools.input.invalid', message: 'input schema' });
        const updated = await call(made, { input: tool.input, prompt: { instructions: 'Third version.', model: 'auto' } }, 'PATCH');
        assert.equal(updated.version, 3);
        exhausted = true;
        await check({ ok: false, value: 'ai.allowance_spent', message: 'Allowance used.' });
        exhausted = false;
        await check({ ok: true, value: 'Third version.' });
        console.log([...clients.keys()].join(', ') + ': one tool, same caller, scope, allowance and current version');
    } finally {
        if (browser) await browser.close();
        server.close();
        await db.close();
    }
})().catch(err => { console.error(err); process.exitCode = 1; });
