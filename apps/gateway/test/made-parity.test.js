'use strict';
// One tool, whichever way it is made (plan new 355): the make page (/make) and the command line, MCP and agents
// (POST /draft or /import, then POST its body as it is: `openvibe-codes tools make`, `tools bring`, make_tool) make
// the same tool, on a real in-memory PGlite database:
//   - the page loads public/js/made-body.js before make.js and keeps no copy of its rules; run as a browser runs it,
//     that file builds exactly the body the server answers for a draft;
//   - a prompt tool, a code tool and a brought Pipedream step made on the page and made from the command line are the
//     same tool (kind, name, summary, input, output, prompt or code, net, hosting, visibility, version);
//   - made second, the command line's tool still gets made: the draft's body names a short name the person does not
//     use yet (before, it stopped at "You already have a tool called …");
//   - both are listed as the person's own and run the same way.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const express = require('express');
const { createDb } = require('openvibe-sdk/db');
const { openToolsDb } = require('../../_shared/db');
const { ajvFrom } = require('../../_shared/tools/run');
const { createMadeTools } = require('../server/made/store');
const { createMadeToolRoutes } = require('../server/made/routes');
const { bodyFromDraft } = require('../server/made/prompt');
const { pageMake } = require('../server/pages/site');

const ADA = 'usr_01JCZ3NDEKTSV4RRFFQ69G5FAW';
const plain = (v) => JSON.parse(JSON.stringify(v));
// What a tool is, without what tells two tools apart (their id, short name, times, run and code addresses).
const shape = (t) => plain({ kind: t.kind, name: t.name, summary: t.summary, input: t.input, output: t.output, prompt: t.prompt, code: t.code && { ...t.code, source: undefined }, net: t.net, hosting: t.hosting, visibility: t.visibility, version: t.version, owner: t.owner.subject });

const STEP = `export default defineComponent({
  props: { city: { type: "string", label: "City" } },
  async run({ steps, $ }) { return \`Hello, \${this.city}\`; },
})`;

(async () => {
    // ── the page ──
    const html = pageMake();
    assert.match(html, /<script src="\/js\/made-body\.js" defer><\/script>\s*<script src="\/js\/make\.js" defer><\/script>/, 'made-body.js loads first');
    const makeJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'make.js'), 'utf8');
    assert.ok(!/function (bodyOf|keyOf|slugOf)\s*\(/.test(makeJs), 'the page keeps no copy of the rules');
    // The file as a browser runs it: no module, window.OVMadeBody.
    const win = {};
    win.self = win;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'made-body.js'), 'utf8'), win);
    const MB = win.OVMadeBody;
    assert.ok(MB && typeof MB.bodyOf === 'function', 'window.OVMadeBody');
    const sample = { kind: 'prompt', name: 'Meeting notes', summary: '', instructions: 'Find the actions.', inputs: [{ label: 'Note', kind: 'long' }, { label: 'Note', kind: 'short' }, { label: '3 people', kind: 'number' }], answer: 'fields', fields: [{ label: 'Actions' }] };
    assert.deepStrictEqual(plain(MB.bodyOf(MB.formOfDraft(sample, { kind: 'prompt', model: 'auto', visibility: 'private' }))), plain(bodyFromDraft(sample)), 'the page\'s body of a draft is the server\'s');
    assert.deepStrictEqual(Object.keys(bodyFromDraft(sample).input.properties), ['note', 'note_2', 'f_3_people']);
    assert.strictEqual(bodyFromDraft(sample).summary, 'Meeting notes', 'no summary: its name, on the page too');
    assert.match(MB.freshSlug('meeting-notes'), /^meeting-notes-[a-z0-9]{4}$/);
    assert.strictEqual(MB.freshSlug('a'.repeat(33) + '-x', 'abcd'), `${'a'.repeat(33)}-abcd`, 'at most 39 letters, no double hyphen');

    // ── the API ──
    const { db, ready } = openToolsDb({ createDb, service: 'tools-test', log: { warn() {}, info() {}, log() {}, error() {} } });
    await ready;
    const runs = [];
    const runner = {
        async run(tool, input, opts) {
            if (tool.slug === 'draft' && /price/.test(input.description)) {
                return { data: { name: 'Price with tax', summary: 'Adds 10% tax to a price.', source: 'function run(input) { return String(input.price * 1.1); }', inputs: [{ label: 'Price', kind: 'number' }], answer: 'text', fields: [] }, model: 'gpt-5-nano' };
            }
            if (tool.slug === 'draft') {
                return { data: { name: 'Meeting notes', summary: 'Turns a meeting note into its actions.', instructions: 'List each action and who does it.', inputs: [{ label: 'Note', kind: 'long text' }, { label: 'People', kind: 'number' }], answer: 'fields', fields: [{ label: 'Actions' }, 'Owner'] }, model: 'gpt-5-nano' };
            }
            runs.push({ prompt: tool.prompt, output: tool.output, input, subject: opts.subject });
            return { data: { actions: 'Send the notes', owner: 'Ada' }, model: 'gpt-5-nano' };
        },
    };
    const app = express();
    app.use('/api/v1/made-tools', createMadeToolRoutes({
        store: createMadeTools({ db }), runner, origin: 'https://openvibe.tools', log: { error() {}, log() {} },
        verify: async (t) => (t === 'ada' ? { sub: ADA, username: 'ada' } : null),
        extractToken: (req) => (req.headers.authorization || '').replace(/^Bearer /, '') || null,
        ...ajvFrom(require),
    }));
    const server = http.createServer(app).listen(0);
    const call = async (method, p, body) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/made-tools${p}`, { method, headers: { Authorization: 'Bearer ada', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        return { status: res.status, body: await res.json().catch(() => null) };
    };
    // /make: the draft into the form (what the person chose stays), the form's body, another short name on a 409.
    const onPage = async (draftPath, ask, keep) => {
        const d = await call('POST', draftPath, ask);
        assert.strictEqual(d.status, 200, JSON.stringify(d.body));
        const form = MB.formOfDraft(draftPath === '/draft' ? d.body.draft : Object.assign({}, d.body.draft, { kind: 'code' }), draftPath === '/draft' ? keep : { visibility: keep.visibility, net: d.body.net });
        let made = await call('POST', '/', plain(MB.bodyOf(form)));
        if (made.status === 409) { form.slug = MB.freshSlug(MB.slugOf(form.name)); made = await call('POST', '/', plain(MB.bodyOf(form))); }
        assert.strictEqual(made.status, 201, JSON.stringify(made.body));
        return made.body;
    };
    // The command line (and MCP's make_tool): the answer's body, posted as it is.
    const fromCli = async (draftPath, ask) => {
        const d = await call('POST', draftPath, ask);
        assert.strictEqual(d.status, 200, JSON.stringify(d.body));
        const made = await call('POST', '/', { ...d.body.body, visibility: 'private' });
        assert.strictEqual(made.status, 201, `made from the command line after the page: ${JSON.stringify(made.body)}`);
        return { made: made.body, slug: d.body.body.slug };
    };
    try {
        // A prompt tool.
        const page = await onPage('/draft', { description: 'turn meeting notes into actions', kind: 'prompt' }, { kind: 'prompt', source: '', model: 'auto', visibility: 'private' });
        const cli = await fromCli('/draft', { description: 'turn meeting notes into actions', kind: 'prompt' });
        assert.strictEqual(page.slug, 'meeting-notes');
        assert.match(cli.slug, /^meeting-notes-[a-z0-9]{4}$/, 'the draft names a short name Ada does not use yet');
        assert.deepStrictEqual(shape(cli.made), shape(page), 'the same prompt tool');
        assert.deepStrictEqual(Object.keys(page.input.properties), ['note', 'people']);
        assert.deepStrictEqual(page.output.schema.required, ['actions', 'owner']);

        // A code tool.
        const codePage = await onPage('/draft', { description: 'add sales tax to a price', kind: 'code' }, { kind: 'code', source: '', model: 'auto', visibility: 'private' });
        const codeCli = await fromCli('/draft', { description: 'add sales tax to a price', kind: 'code' });
        assert.strictEqual(codePage.kind, 'code');
        assert.match(codePage.code.sha256, /^[0-9a-f]{64}$/);
        assert.deepStrictEqual(shape(codeCli.made), shape(codePage), 'the same code tool, the same code');

        // A brought Pipedream step (`openvibe-codes tools bring --pipedream`).
        const ask = { code: STEP, name: 'greet city' };
        const pdPage = await onPage('/import/pipedream', ask, { visibility: 'private' });
        const pdCli = await fromCli('/import/pipedream', ask);
        assert.deepStrictEqual([pdPage.kind, pdPage.net], ['code', 'deny']);
        assert.deepStrictEqual(shape(pdCli.made), shape(pdPage), 'the same brought tool');

        // A brought val or step whose input is called "constructor": the body's input is the key its code reads (a key
        // is taken only by an earlier input, never by Object.prototype), on the server and on the page alike.
        const val = await call('POST', '/import/val', { code: 'export function greet(constructor) { return "hi " + constructor; }', name: 'greet' });
        assert.strictEqual(val.status, 200, JSON.stringify(val.body));
        assert.match(val.body.draft.source, /input\["constructor"\]/);
        assert.deepStrictEqual(val.body.body.input.required, ['constructor'], 'the val\'s code reads input.constructor');
        const step = await call('POST', '/import/pipedream', { code: 'export default defineComponent({ props: { constructor: { type: "string", label: "constructor" } }, async run({ steps, $ }) { return this.constructor; } })', name: 'ctor step' });
        assert.strictEqual(step.status, 200, JSON.stringify(step.body));
        assert.match(step.body.draft.source, /input\["constructor"\]/);
        assert.deepStrictEqual(step.body.body.input.required, ['constructor'], 'the step\'s code reads input.constructor');
        assert.deepStrictEqual(Object.keys(MB.bodyOf(MB.formOfDraft(val.body.draft, { kind: 'code' })).input.properties), ['constructor'], 'the page\'s too');
        assert.deepStrictEqual(Object.keys(bodyFromDraft({ ...sample, inputs: [{ label: 'Constructor', kind: 'short' }, { label: 'constructor', kind: 'short' }] }).input.properties), ['constructor', 'constructor_2']);

        // Listed as Ada's own, and run the same way.
        const mine = await call('GET', '/?mine=1');
        assert.strictEqual(mine.body.count, 6);
        for (const t of [page, cli.made]) assert.ok(mine.body.tools.some((x) => x.id === t.id), `${t.id} is listed`);
        const a = await call('POST', `/${page.id}/run`, { input: { note: 'Ada sends the notes', people: 2 } });
        const b = await call('POST', `/${cli.made.id}/run`, { input: { note: 'Ada sends the notes', people: 2 } });
        assert.deepStrictEqual([a.body.state, b.body.state], ['succeeded', 'succeeded'], JSON.stringify([a.body, b.body]));
        assert.deepStrictEqual(b.body.result, a.body.result);
        assert.deepStrictEqual(runs[1], runs[0], 'the model is asked the same way, as Ada');
        assert.strictEqual(runs[0].subject, ADA);
    } finally {
        server.close();
    }
    console.log('made-parity: one made-body.js for the page and the server; a prompt, code and brought tool made on /make and from the command line are the same tool; the second gets a free short name; both list and run alike');
})().catch((err) => { console.error(err); process.exit(1); });
