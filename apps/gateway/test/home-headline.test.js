'use strict';
// The home's headline, "Small tools that …" (the owner, 2026-11-09: slogans that "animate between" the many tools).
// Its last words change, and each phrase is a real link to its tool, already in the page: stacked in one grid cell
// so the swap never moves what is below, and readable by a crawler as plain links. The old one swapped bare text from
// a data attribute, linked nowhere, looped for ever and fell back to "help with <tool name>".
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const site = require('../server/pages/site');

(async () => {
    const app = express();
    app.use(site.createSiteRouter());
    const srv = http.createServer(app);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    try {
        // A tagline that names a thing never finishes the sentence; one that says what the tool does does (2026-11-10: the
        // fallback once referred to a list it could not see and the home answered 500 on production).
        assert.strictEqual(site.headlineClause({ tagline: 'One reputation report for a domain or IP.' }), null);
        assert.strictEqual(site.headlineClause({ tagline: 'Look up DNS records for any domain: A, AAAA, MX' }), 'look up DNS records for any domain');
        assert.strictEqual(site.headlineClause({ tagline: 'Check a domain\'s SPF and DMARC policy?' }), 'check a domain\'s SPF and DMARC policy');
        const res = await fetch(`http://127.0.0.1:${srv.address().port}/`);
        assert.strictEqual(res.status, 200, 'the home answers');
        const home = await res.text();
        const h1 = home.match(/<h1>([\s\S]*?)<\/h1>/)[1].replace(/<[^>]+>/g, '');
        assert.strictEqual(h1, 'Use free browser tools to convert files, merge PDFs, format text, look up DNS records and more.', 'the opening sentence says what the site does (#2359)');
        assert.ok(!home.includes('id="tool-headline"'), 'no rotating niche-tool headline');
        const footer = home.split('<footer id="ov-footer"')[1] || '';
        for (const href of ['/developers', '/llms.txt', '/api/v1/openapi.json']) assert.ok(footer.includes(`href="${href}"`), `footer links ${href} (#2369)`);
        const siteJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
        for (const href of ['/developers', '/llms.txt', '/api/v1/openapi.json']) assert.ok(siteJs.includes(`url: '${href}'`), `footer links survive hydration: ${href}`);
        console.log('home-headline: static opening sentence, API/docs footer links');
    } finally {
        srv.close();
    }
})().catch((e) => { console.error(e); process.exit(1); });
