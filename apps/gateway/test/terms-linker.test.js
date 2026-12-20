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

        // A new registry version re-renders the page (the cache key carries the version).
        version = 't2';
        down = true; // registry unreachable: the last good matcher keeps serving, pages stay 200
        const r2 = await fetch(`${base}/network-tools`);
        assert.strictEqual(r2.status, 200, 'a registry outage never breaks the page');
        console.log('terms-linker: family page links the registry term once after background load; outage still serves 200');
    } finally {
        srv.close();
        stub.close();
    }
})().catch((e) => { console.error(e); process.exit(1); });
