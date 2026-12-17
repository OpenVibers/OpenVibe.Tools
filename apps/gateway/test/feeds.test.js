'use strict';
// RSS and Atom feeds on OpenVibe.Tools: new tools and the week's updated/rising tools through
// openvibe-shared/seo.feedXml, newest first. Unavailable, unknown and private tools stay out. Feeds send
// public max-age=300 with ETag/304; pages carry RSS and Atom head links via seo.feedLinkTags, and llms.txt names them.
const assert = require('assert');
const http = require('http');
const express = require('express');
const { createDiscovery } = require('../server/registry/discovery');
const site = require('../server/pages/site');

(async () => {
    const at = Date.parse('2026-12-17T12:30:00Z');
    const tools = [
        { id: 'opengraph', name: 'Open Graph Preview', tagline: 'See a link as social sites show it.', family: 'dev', url: 'https://opengraph.openvibe.tools/', status: 'stable', icon: 'link' },
        { id: 'scan', name: 'Barcode Scanner', tagline: 'Read a barcode with your camera.', family: 'codes', url: 'https://openvibe.tools/scan', status: 'stable', icon: 'scan' },
        { id: 'datamatrix', name: 'Hidden Draft Tool', tagline: 'Draft secret.', family: 'codes', url: 'https://openvibe.tools/secret', status: 'unavailable', icon: 'qr' },
    ];
    const rows = [
        { tool: 'opengraph', week: 47, previous_week: 2, today: 5, current_hour: 1, previous_hour: 0 },
        { tool: 'datamatrix', week: 99, previous_week: 1, today: 9, current_hour: 3, previous_hour: 0 },
        { tool: 'unknown-secret', week: 50, previous_week: 1, today: 9, current_hour: 3, previous_hour: 0 },
    ];
    const discovery = createDiscovery({ db: { many: async () => rows }, registry: { get: () => ({ tools, updated: 1 }) }, now: () => at });
    const app = express();
    app.use(site.createSiteRouter({ discovery }));
    const srv = http.createServer(app);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const get = (p, headers = {}) => fetch(base + p, { headers });
    try {
        const rss = await get('/feed.xml');
        const rssText = await rss.text();
        assert.strictEqual(rss.status, 200, rssText);
        assert.match(rss.headers.get('content-type'), /^application\/rss\+xml/);
        assert.strictEqual(rss.headers.get('cache-control'), 'public, max-age=300');
        assert.ok(rss.headers.get('etag'), 'RSS has an ETag');
        assert.match(rssText, /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<rss version="2\.0"/);
        assert.ok(rssText.includes('<title>Open Graph Preview: 47 uses this week, up from 2</title>'), 'updated/rising tool is included');
        assert.ok(rssText.includes('<title>New tool: Barcode Scanner</title>'), 'new tool is included');
        assert.ok(rssText.includes('<link>https://openvibe.tools/scan</link>'));
        assert.ok(rssText.includes('<guid isPermaLink="false">urn:openvibe.tools:tool:scan</guid>'));
        assert.ok(rssText.includes('<guid isPermaLink="false">urn:openvibe.tools:trend:opengraph-2026-12-17</guid>'));
        assert.ok(rssText.indexOf('Open Graph Preview') < rssText.indexOf('Barcode Scanner'), 'newest first');
        for (const hidden of ['Hidden Draft Tool', 'Draft secret', 'unknown-secret']) assert.ok(!rssText.includes(hidden), `${hidden} stays out of RSS`);
        const rss304 = await get('/feed.xml', { 'if-none-match': rss.headers.get('etag') });
        assert.strictEqual(rss304.status, 304, 'RSS If-None-Match revalidates with 304');

        const atom = await get('/feed.atom');
        const atomText = await atom.text();
        assert.strictEqual(atom.status, 200, atomText);
        assert.match(atom.headers.get('content-type'), /^application\/atom\+xml/);
        assert.strictEqual(atom.headers.get('cache-control'), 'public, max-age=300');
        assert.ok(atom.headers.get('etag'), 'Atom has an ETag');
        assert.match(atomText, /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
        assert.ok(atomText.includes('<title>Open Graph Preview: 47 uses this week, up from 2</title>'));
        assert.ok(atomText.includes('<link href="https://openvibe.tools/scan"/>'));
        assert.ok(atomText.includes('New tool: Barcode Scanner'));
        for (const hidden of ['Hidden Draft Tool', 'Draft secret', 'unknown-secret']) assert.ok(!atomText.includes(hidden), `${hidden} stays out of Atom`);
        const atom304 = await get('/feed.atom', { 'if-none-match': atom.headers.get('etag') });
        assert.strictEqual(atom304.status, 304, 'Atom If-None-Match revalidates with 304');

        for (const p of ['/', '/all-tools']) {
            const page = await (await get(p)).text();
            assert.ok(page.includes('<link rel="alternate" type="application/rss+xml" title="OpenVibe.Tools — new and updated tools" href="/feed.xml">'), `${p}: RSS head link`);
            assert.ok(page.includes('<link rel="alternate" type="application/atom+xml" title="OpenVibe.Tools — new and updated tools" href="/feed.atom">'), `${p}: Atom head link`);
        }
        const llms = await (await get('/llms.txt')).text();
        assert.ok(llms.includes('- [Feeds](https://openvibe.tools/feed.xml): RSS and Atom (https://openvibe.tools/feed.atom) for new and updated tools'), llms);
        console.log('feeds: new/updated tools RSS and Atom, exclusions, validators, head links and llms line passed');
    } finally { srv.close(); process.exit(0); }
})().catch((e) => { console.error(e); process.exit(1); });
