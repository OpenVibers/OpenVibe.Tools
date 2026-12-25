'use strict';
// Registry terms on Tools pages: family (and tool) copy goes through the shared linker
// (openvibe-shared/ov-terms-linker, tested there). This only checks the site is wired right: a family page
// links a registry term once the registry has loaded (the linker's version rides the page-cache key), never
// links its own subject, and `autolink: false` on the registry entry opts the page out.
const assert = require('assert');
const http = require('http');
const express = require('express');

const TERMS = [
    { id: 'ssl-certificate', label: 'SSL certificate', aliases: ['SSL certificate'], url: 'https://openvibe.wiki/ssl-certificate', kind: 'concept', site: 'wiki' },
    { id: 'tools-net', label: 'mail server', aliases: ['mail server'], url: 'https://net.openvibe.tools/', kind: 'product', site: 'tools' },
];
const stub = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: 'v1', count: TERMS.length, terms: TERMS }));
});
const ssl = /check an <a class="ov-term" href="https:\/\/openvibe\.wiki\/ssl-certificate"[^>]*>SSL certificate<\/a>/;

(async () => {
    await new Promise((r) => stub.listen(0, '127.0.0.1', r));
    process.env.OV_NETWORK_URL = `http://127.0.0.1:${stub.address().port}`;
    const site = require('../server/pages/site');
    const app = express().use(site.createSiteRouter());
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const page = async () => (await fetch(`http://127.0.0.1:${srv.address().port}/network-tools`)).text();
    try {
        await page(); // the first render may be unlinked and is cached
        await site.terms.refresh();
        const html = await page();
        assert.ok(!html.includes('href="https://net.openvibe.tools/" data-ov-term'), 'the page never links its own subject');
        assert.match(html, ssl, 'the cached family page re-renders with the registry term linked');
        const f = require('../server/registry').get().families.find((x) => x.id === 'net');
        assert.doesNotMatch(site.pageFamily({ ...f, autolink: false }), ssl, 'autolink: false opts the page out');
        console.log('site-terms: family page linked after load, self skipped, opt-out kept');
    } finally {
        srv.close();
        stub.close();
        site.terms.close();
    }
})().catch((e) => { console.error(e); process.exit(1); });
