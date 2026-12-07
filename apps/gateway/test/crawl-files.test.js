'use strict';
// Every tool's own host has its robots.txt, sitemap.xml and llms.txt (server/registry/crawl-files.js), whichever app serves the
// host: json. and pdf. answered them with a web page, qr. with a 404 (2026-12-06).
const assert = require('assert');
const express = require('express');
const registry = require('../server/registry');
const { hostRoles } = require('../server/registry/host-middleware');

(async () => {
    const app = express();
    app.use(hostRoles({ hostOf: (req) => req.headers['x-test-host'], isLegacyHost: () => false, enforce: true }));
    app.use((req, res) => res.type('html').send(`<title>the page of ${req.headers['x-test-host']}</title>`));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = async (host, path, o = {}) => { const r = await fetch(base + path, { redirect: 'manual', ...o, headers: { 'x-test-host': host, accept: '*/*', ...(o.headers || {}) } }); return { status: r.status, type: r.headers.get('content-type') || '', location: r.headers.get('location'), text: await r.text() }; };
    try {
        const { tools, families } = registry.get();
        const own = tools.filter((t) => !t.external);
        assert.ok(own.length > 100);
        for (const t of own) {
            const host = t.hosts.canonical;
            const [robots, map, llms] = await Promise.all(['/robots.txt', '/sitemap.xml', '/llms.txt'].map((p) => get(host, p)));
            assert.ok(robots.status === 200 && /^text\/plain/.test(robots.type) && /^User-agent: \*$/m.test(robots.text), `${host}: robots.txt`);
            assert.ok(robots.text.includes(`Sitemap: https://${host}/sitemap.xml`) && /^User-agent: GPTBot$/m.test(robots.text), `${host}: names its sitemap, welcomes AI`);
            const kept = new Set([...robots.text.matchAll(/^Disallow: (.*)$/gm)].map((m) => m[1]));
            assert.deepEqual([...kept].filter((p) => !['/api/v1/tools/*/run', '/api/v1/jobs', '/auth/', '/oauth/'].includes(p)), [], `${host}: every page is open`);
            assert.ok(map.status === 200 && /^application\/xml/.test(map.type), `${host}: sitemap`);
            assert.deepEqual([...map.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), [`https://${host}/`], `${host}: lists its own page only`);
            assert.ok(llms.status === 200 && /^text\/plain/.test(llms.type) && llms.text.startsWith(`# ${t.name}`), `${host}: llms.txt is about ${t.name}`);
        }
        // a short host answers for the canonical one; an alias still moves; the page itself is untouched
        const short = own.find((t) => t.hosts.short && !t.port);
        assert.ok((await get(short.hosts.short, '/robots.txt')).text.includes(`Sitemap: https://${short.hosts.canonical}/sitemap.xml`));
        const alias = own.find((t) => t.hosts.aliases.length);
        assert.equal((await get(alias.hosts.aliases[0], '/robots.txt')).status, 301);
        assert.match((await get(short.hosts.canonical, '/')).text, /the page of/);
        assert.match((await get(short.hosts.canonical, '/robots.txt', { method: 'POST' })).text, /the page of/, 'only GET and HEAD');
        // a tool that runs from code says how
        const yaml = await get('yaml.openvibe.tools', '/llms.txt');
        assert.ok(yaml.text.includes('POST https://openvibe.tools/api/v1/tools/yaml/run') && yaml.text.includes('https://openvibe.tools/mcp'));
        // a family's host lists its tools
        const fam = families.find((f) => f.hosts && !f.external);
        const map = (await get(fam.hosts.canonical, '/sitemap.xml')).text;
        assert.ok(map.includes(`<loc>https://${fam.hosts.canonical}/</loc>`) && (map.match(/<loc>/g) || []).length > 3, `${fam.id} lists its tools`);
        // the apex and an unknown host are not its business
        assert.match((await get('openvibe.tools', '/robots.txt')).text, /the page of/);
        assert.equal((await get('poopy.openvibe.tools', '/robots.txt')).location, 'https://openvibe.tools/');
        console.log(`crawl-files: ${own.length} tool hosts each have their own robots.txt, sitemap.xml and llms.txt`);
    } finally { server.close(); }
    process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
