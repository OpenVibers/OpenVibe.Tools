'use strict';
// The JavaScript minifier and beautifier by API (POST /api/v1/tools/:id/run) on a real gateway process:
//   • both run with no account, with a schema, an example and limits, and answer tools.run@1 documents
//   • the page loads terser from this gateway (/vendor/terser@<v>/terser.min.js, not a CDN), and the
//     page's own P.jsminify / P.jsformat, run over that file, give exactly the API's answer
//   • code that does not parse fails with the line and column
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const contracts = require('openvibe-contracts');
const { startApp } = require('../../_shared/test/spawn');
const { SPECS } = require('../server/dev/descriptors');
const vendor = require('../server/codes/vendor').files();
const DevEngine = require('../public/js/dev-engine');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-jsminify-api-'));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'dev.html'), 'utf8');
const spec = (id) => SPECS.find(s => s.id === id);
let ipN = 1;

/** dev.html's own P.<id>, run over the terser file the page loads (no DOM: the note helpers are stubs). */
function pageTool(id, Terser) {
    const line = html.split('\n').find(l => l.startsWith(`P.${id}=`));
    assert.ok(line, `dev.html has P.${id}`);
    const ctx = vm.createContext({ P: {}, DevEngine, terser: async () => Terser, withNote: (code) => ({ code }), saved: () => '' });
    vm.runInContext(line, ctx);
    return async (s, m) => { const r = await ctx.P[id](s, m); return typeof r === 'string' ? r : r.code; };
}

(async () => {
    // The page asks for the file the server serves, pinned to the version the API requires.
    const pageUrl = (html.match(/loadScript\('([^']*terser[^']*)'\)/) || [])[1];
    assert.strictEqual(pageUrl, vendor.urls.terser, 'dev.html loads the gateway\'s own terser');
    assert.strictEqual(vendor.urls.terser, `/vendor/terser@${require('terser/package.json').version}/terser.min.js`);

    const gw = await startApp('gateway', {
        DATA_DIR: tmp, TOOLS_GUARD: 'enforce',
        OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry',
    });
    try {
        const file = await fetch(`${gw.base}${pageUrl}`, { headers: { Host: 'js-minifier.openvibe.tools' } });
        assert.strictEqual(file.status, 200, 'the minifier host serves the terser file');
        assert.match(file.headers.get('content-type'), /javascript/);
        const browser = vm.createContext({});
        vm.runInContext(await file.text(), browser);
        assert.strictEqual(typeof browser.Terser.minify, 'function', 'the file gives the page window.Terser');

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

        for (const id of ['jsminify', 'jsformat']) {
            const d = await (await fetch(`${gw.base}/api/v1/tools/${id}`)).json();
            assert.deepStrictEqual([d.api, d.limits.timeoutMs, d.input.properties.text.maxLength], [true, 10000, 512 * 1024], `${id}: api, 10 s, 512 KiB`);
        }

        // ── The examples, by API and on the page ──
        const minifyPage = pageTool('jsminify', browser.Terser);
        const formatPage = pageTool('jsformat', browser.Terser);
        let r = await run('jsminify', spec('jsminify').example.input);
        assert.strictEqual(r.state, 'succeeded', JSON.stringify(r));
        assert.strictEqual(r.result.text, 'function greet(name){const message="Hello, "+name+"!";return console.log(message),message}greet("OpenVibe");');
        assert.strictEqual(await minifyPage(spec('jsminify').example.input.text, 'Minify'), r.result.text, 'the page gives the same');
        r = await run('jsformat', spec('jsformat').example.input);
        assert.strictEqual(r.result.text, 'function greet(n) {\n  const m = "Hello, " + n + "!";\n  console.log(m);\n  return m;\n}\n\ngreet("OpenVibe");');
        assert.strictEqual(await formatPage(spec('jsformat').example.input.text), r.result.text, 'the page gives the same');

        // Every mode is the page's button of the same name.
        const code = '/*! keep me */\nexport function total(items, taxRate) {\n  // add it up\n  let sum = 0;\n  for (const item of items) { sum += item.price * item.count; }\n  return sum * (1 + taxRate);\n}\n';
        for (const [mode, button] of [['minify', 'Minify'], ['mangle', 'Minify + mangle'], ['whitespace', 'Whitespace only']]) {
            r = await run('jsminify', { text: code, mode });
            assert.strictEqual(r.result.text, await minifyPage(code, button), `${mode}: the API and the page's "${button}" agree`);
        }
        assert.ok(!r.result.text.includes('add it up') && r.result.text.includes('keep me') && r.result.text.includes('taxRate'), 'whitespace: comments go, licence comments and names stay');
        r = await run('jsminify', { text: code, mode: 'mangle' });
        assert.ok(!r.result.text.includes('taxRate'), 'mangle shortens local names');

        // ── Code that does not parse says where ──
        r = await run('jsformat', { text: 'const a = {\n  b: 1,,\n};' });
        assert.strictEqual(r.state, 'failed');
        assert.match(r.error.detail, /^Line 2, column \d+: Unexpected token/);
        await assert.rejects(formatPage('const a = {\n  b: 1,,\n};'), { message: r.error.detail }, 'the page says the same');
    } finally {
        await gw.kill('SIGTERM');
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log('JavaScript minifier and beautifier by API: examples run, the page gives the same answer over the gateway\'s own terser, a parse error names the line');
})().catch((err) => { console.error(err); process.exit(1); });
