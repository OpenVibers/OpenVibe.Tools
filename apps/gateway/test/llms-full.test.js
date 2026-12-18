'use strict';
// Discovery: /llms-full.txt (every public page llms.txt lists, as text) and the IndexNow key file
// (served only when INDEXNOW_KEY is set). Fetched from the real HTTP layer over a stand-in Express
// app, the same wiring server/index.js mounts.
const assert = require('assert');
const http = require('http');
const express = require('express');
const site = require('../server/pages/site');
const registry = require('../server/registry');
const { mountToolsIndexNow } = require('../server/seo/indexnow');

const HOST = 'openvibe.tools';
// Format-valid placeholder (8-128 alphanumeric, what createIndexNow accepts), not a secret.
const KEY = 'testtesttesttest';

function serve(app) {
    const srv = http.createServer(app);
    return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

(async () => {
    // ── /llms-full.txt ──────────────────────────────────────
    const app = express();
    app.use(site.createSiteRouter());
    const srv = await serve(app);
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
        const r = await fetch(`${base}/llms-full.txt`);
        assert.strictEqual(r.status, 200, 'llms-full is served');
        assert.ok(/^text\/plain/.test(r.headers.get('content-type') || ''), 'llms-full is text/plain');
        const body = await r.text();
        assert.ok(body.startsWith('# OpenVibe.Tools\n'), 'llms-full opens with the llms.txt header');
        // Same summary line as llms.txt (llmsFull builds its header from the same llmsTxt call).
        const idx = await (await fetch(`${base}/llms.txt`)).text();
        const summary = idx.split('\n').find((l) => l.startsWith('> '));
        assert.ok(summary && body.includes(summary), 'the same summary as llms.txt');
        // Every public page llms.txt lists: each tool, under its family heading, with its text.
        const { tools, families } = registry.get();
        for (const f of families.filter((x) => x.path)) {
            assert.ok(body.includes(`## ${f.name}`), `section for ${f.name}`);
            for (const t of tools.filter((x) => x.family === f.id)) {
                assert.ok(body.includes(t.url), `${t.id} URL is listed`);
                assert.ok(body.includes(t.description), `${t.id} carries its description`);
            }
        }
        // Nothing robots keeps out of crawlers leaks into the model-readable document (the catalog URL
        // in the summary is the one path robots explicitly allows, so only /auth/ and /search can appear).
        assert.ok(!body.includes('/auth/') && !body.includes('/search') && !body.includes('Disallow'), 'no private paths');
        // llms.txt points at the full document.
        assert.ok(idx.includes('/llms-full.txt'), 'llms.txt lists llms-full.txt');
        // The MCP server is an endpoint, not a page: llms.txt links it as it is, never as a twin (11-28: /mcp.md was a
        // 404 to agents); Make a tool has its twin.
        assert.ok(idx.includes('(https://openvibe.tools/mcp)') && !idx.includes('/mcp.md'), 'the MCP endpoint keeps its own address');
        const { createAgentPages } = require('../server/pages/agent-pages');
        const make = await createAgentPages().renderPublicPage('/make');
        assert.ok(make && /Make a tool/.test(make.html), 'the /make twin renders the page');
        // AGT-5: each of the site's own pages at its Markdown twin (the developer guide has one since 11-03), an
        // Optional section last. A tool on another subdomain keeps its URL.
        assert.ok(idx.includes('[Developer guide](https://openvibe.tools/developers.md)'), 'the guide links its twin');
        const devTwin = await require('../server/pages/agent-pages').createAgentPages().renderPublicPage('/developers');
        assert.ok(devTwin && /Tools API for developers/.test(devTwin.html), 'and the twin renders the guide');
        assert.ok(idx.includes('[Sitemap](https://openvibe.tools/sitemap.xml)'), 'the sitemap is listed in Optional');
        assert.match(idx, /\n## Optional\n/);
        assert.strictEqual(idx.lastIndexOf('\n## '), idx.indexOf('\n## Optional'), 'Optional is the last section');
        const own = [...idx.matchAll(/\]\((https:\/\/openvibe\.tools[^)\s]*)\)( \(HTML\))?/g)];
        assert.ok(own.length >= 4, String(own.length));
        for (const [, url, html] of own) {
            const p = new URL(url).pathname;
            assert.ok(p.endsWith('.md') || /\.[a-z0-9]+$/.test(p) || p.startsWith('/api/') || html, `${url} is a twin, a file or marked (HTML)`);
        }
    } finally { srv.close(); }

    // ── IndexNow key file ───────────────────────────────────
    const mount = (key) => {
        const a = express();
        const client = mountToolsIndexNow(a, `https://${HOST}`, key);
        a.use((_req, res) => res.status(404).end());
        return { app: a, client };
    };
    const disabled = mount('');
    const off = await serve(disabled.app);
    const offBase = `http://127.0.0.1:${off.address().port}`;
    try {
        assert.strictEqual(disabled.client, null, 'unset key is off');
        const r = await fetch(`${offBase}/${KEY}.txt`);
        assert.strictEqual(r.status, 404, 'unset key: the key file is not served');
    } finally { off.close(); }
    assert.throws(() => mount('bad!'), /8–128/, 'malformed keys still fail fast');
    const configured = mount(KEY);
    const on = await serve(configured.app);
    const onBase = `http://127.0.0.1:${on.address().port}`;
    try {
        const r = await fetch(`${onBase}/${KEY}.txt`);
        assert.strictEqual(r.status, 200, 'set key: the key file answers');
        assert.ok(/^text\/plain/.test(r.headers.get('content-type') || ''), 'the key file is text/plain');
        assert.strictEqual((await r.text()).trim(), KEY, 'the key file carries the key');
        const head = await fetch(`${onBase}/${KEY}.txt`, { method: 'HEAD' });
        assert.strictEqual(head.status, 200, 'key HEAD works with the same mounted route');
        assert.strictEqual(await head.text(), '');
        assert.strictEqual((await fetch(`${onBase}/different-key.txt`)).status, 404, 'unrelated file does not match');
        if (process.env.NODE_ENV === 'test') {
            assert.strictEqual(configured.client.enabled, false, 'test suppresses outbound ping');
            assert.strictEqual(configured.client.pingSoon(['/developers']), 0, 'test does not queue a ping');
        }
    } finally { on.close(); }

    console.log('llms-full + IndexNow: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
