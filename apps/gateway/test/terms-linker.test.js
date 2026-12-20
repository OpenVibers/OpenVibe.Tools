'use strict';
/**
 * Registry terms on Tools pages (plan-link-graph-1218 piece 5, Tools consumer): family and tool page
 * copy links registry terms through the shared linker. Pages render synchronously from the page cache,
 * so the matcher loads in the background and the cache key carries the registry version: the first
 * render after boot may be unlinked, the next serve (version now known) links. A registry outage
 * serves pages unlinked, never broken.
 */
const assert = require('assert');
const http = require('http');
const express = require('express');

let version = 't1';
let down = false;
const stub = http.createServer((req, res) => {
    if (req.url.startsWith('/api/v1/terms')) {
        if (down) { res.writeHead(503).end(); return; }
        res.writeHead(200, { 'content-type': 'application/json', etag: `"${version}"` });
        return res.end(JSON.stringify({
            version, count: 1,
            terms: [{ id: 'ssl-certificate', label: 'SSL certificate', aliases: ['SSL certificate'], url: 'https://openvibe.wiki/ssl-certificate', kind: 'concept', site: 'wiki', summary: 'A certificate that proves a site identity.' }],
        }));
    }
    res.writeHead(404).end();
});

(async () => {
    await new Promise((r) => stub.listen(0, '127.0.0.1', r));
    process.env.OV_NETWORK_URL = `http://127.0.0.1:${stub.address().port}`;
    const site = require('../server/pages/site');
    const app = express();
    app.use(site.createSiteRouter());
    const srv = http.createServer(app);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const linkRe = /<a[^>]*href="https:\/\/openvibe\.wiki\/ssl-certificate"[^>]*>SSL certificate<\/a>/g;
    try {
        // The matcher loads in the background: poll until the cached page picks the terms version up.
        let html = '';
        for (let i = 0; i < 40; i++) {
            const r = await fetch(`${base}/network-tools`);
            assert.strictEqual(r.status, 200, `family page ${r.status}`);
            html = await r.text();
            if (linkRe.test(html)) break;
            await new Promise((r2) => setTimeout(r2, 100));
        }
        assert.ok(/check an <a[^>]*>SSL certificate<\/a>, test a port/.test(html), 'the mention sits inside the family description, linked');

        // The real tool HTML route serves the linked directory page (not a bare redirect), with the
        // tool's primary host as its canonical — one canonical address per tool, as on the twin.
        const toolRes = await fetch(`${base}/tool/yt`);
        assert.strictEqual(toolRes.status, 200, 'tool HTML route serves the page');
        const toolHtml = await toolRes.text();
        assert.ok(toolHtml.includes('<link rel="canonical" href="https://youtube-downloader.openvibe.tools/">'), 'tool page canonical is the primary host');
        assert.ok(toolHtml.includes('youtube-downloader.openvibe.tools'), 'tool page body renders with its hosts');
        assert.ok(toolHtml.includes('data-tool-open') && toolHtml.includes('location.search'), 'the Open CTA forwards the page query in the browser');

        // Query values (prefill, job resume) are forwarded client-side only: they never enter
        // the shared cached HTML.
        const toolQ = await (await fetch(`${base}/tool/yt?ref=directory&job=secret123`)).text();
        assert.ok(!toolQ.includes('secret123'), 'private query values are not baked into the cached page');

        // The served page carries an ETag and honours If-None-Match while the registry is unchanged.
        const e1 = (await fetch(`${base}/network-tools`)).headers.get('etag');
        assert.ok(e1, 'the family page serves an etag');
        assert.strictEqual((await fetch(`${base}/network-tools`, { headers: { 'if-none-match': e1 } })).status, 304, 'unchanged registry: conditional request is 304');

        // A new registry version re-renders the page (the cache key carries the version).
        version = 't2';
        down = true; // registry unreachable: the last good matcher keeps serving, pages stay 200
        const r2 = await fetch(`${base}/network-tools`);
        assert.strictEqual(r2.status, 200, 'a registry outage never breaks the page');

        // Unit (fake clock): version() itself recovers the matcher after a cold outage — send()
        // reads it on cache hits that never re-render, so recovery cannot depend on a render
        // happening — and one linked pass dedupes a term across paragraphs.
        const { createTermsLinker } = require('../server/terms-linker');
        const TERM = { id: 'ssl-certificate', label: 'SSL certificate', aliases: ['SSL certificate'], url: 'https://openvibe.wiki/ssl-certificate', kind: 'concept', site: 'wiki', summary: 's' };
        let t = 1000000, calls = 0;
        const lk = createTermsLinker({
            now: () => t,
            fetchImpl: async () => { calls++; if (calls === 1) throw new Error('down'); return { ok: true, json: async () => ({ version: 'v9', terms: [TERM] }) }; },
            log: { warn: () => {} },
        });
        lk.version(); // kicks attempt 1, which fails
        await new Promise((r) => setTimeout(r, 30));
        assert.strictEqual(lk.version(), '', 'a failed first load leaves the version empty, and the retry floor holds');
        t += 11000;
        lk.version(); // floor passed: attempt 2 runs and lands
        await new Promise((r) => setTimeout(r, 30));
        assert.strictEqual(lk.version(), 'v9', 'version() recovers the matcher after the outage with no render in between');
        const linked = lk.linkFragment('<p>An SSL certificate here.</p><p>Another SSL certificate there.</p>');
        assert.strictEqual((linked.match(/href="https:\/\/openvibe\.wiki\/ssl-certificate"/g) || []).length, 1, 'one linked pass links a term once across paragraphs');

        // Fresh-page renders honour the same backoff: repeated linkFragment/version calls
        // inside the floor window share the one failed attempt, never one fetch per render.
        let t2 = 5000000, calls2 = 0;
        const lk2 = createTermsLinker({ now: () => t2, fetchImpl: async () => { calls2++; throw new Error('down'); }, log: { warn: () => {} } });
        lk2.linkFragment('<p>x</p>');
        lk2.linkFragment('<p>y</p>');
        lk2.version();
        await new Promise((r) => setTimeout(r, 30));
        assert.strictEqual(calls2, 1, 'renders inside the backoff window share one attempt');
        console.log('terms-linker: family page links the registry term once after background load; outage still serves 200; recovery + dedupe hold');
    } finally {
        srv.close();
        stub.close();
    }
})().catch((e) => { console.error(e); process.exit(1); });
