'use strict';
// The shared footer's site columns are folded: their header row (<span class="ovf-fold-n">, the first sites' marks
// or a link count) is what a visitor without script — or before the fold opens on the home page — reads against the
// links listed inside the column. siteFooter removes a placeholder/retired site's link; the column header must then
// count (and show) only the sites still listed, and a column with no sites left must not stand at all.
//   node apps/gateway/test/footer-column-count-matches-links-still-listed.test.js
const assert = require('assert');

const manifest = (id, status, origin) => ({ id, name: `OpenVibe.${id}`, status, publicOrigin: origin, domains: [], runtime: { status: 'up', checked_at: '2026-09-22T00:00:00Z' } });
const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ services: [
    manifest('network', 'stable', 'https://openvibe.network'),
    manifest('community', 'alpha', 'https://community.example.org'),
    manifest('games', 'placeholder', 'https://openvibe.games'),
    manifest('fun', 'placeholder', 'https://openvibe.fun'),
    manifest('inventory', 'placeholder', 'https://openvibe.my'),
    manifest('casino', 'placeholder', 'https://openvibe.casino'),
    manifest('surf', 'placeholder', 'https://openvibe.surf'),
    manifest('quest', 'placeholder', 'https://openvibe.quest'),
    manifest('meme', 'placeholder', 'https://openvibe.meme'),
    manifest('media', 'beta', 'https://openvibe.media'),
    manifest('live', 'placeholder', 'https://openvibe.live'),
    manifest('wiki', 'placeholder', 'https://openvibe.wiki'),
], contracts_version: '0.7.0' }) });

const glyphOf = (html) => (html.match(/<i\b[^>]*data-icon="([^"]+)"/) || [])[1];

(async () => {
    try {
        const registry = require('../server/registry');
        const site = require('../server/pages/site');
        await registry.services.refresh();
        const html = site.pageIndex();

        // The setup really removed sites (otherwise this test would prove nothing).
        assert.ok(!html.includes('data-ovf-site="live"'), 'the placeholder Live link is removed');
        assert.ok(!html.includes('data-ovf-site="wiki"'), 'the placeholder Wiki link is removed');

        // A column whose every site is a placeholder does not stand.
        assert.ok(!html.includes('data-ovf-fold="site:play"'), 'the Play column, emptied by the registry, is gone');

        const columns = [...html.matchAll(/<nav class="ovf-col ovf-site-group"[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/nav>/g)];
        assert.ok(columns.length >= 5, `the footer still lists site columns (${columns.length})`);
        for (const [, label, body] of columns) {
            const head = (body.match(/<span class="ovf-fold-n">([\s\S]*?)<\/span>/) || [])[1] || '';
            const links = [...body.matchAll(/<a href="[^"]*" data-ovf-site="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
            assert.ok(links.length > 0, `${label}: a listed column has links`);
            const listedMarks = links.slice(0, 4).map(([, , inner]) => glyphOf(inner));
            const shownMarks = [...head.matchAll(/<i\b[^>]*data-icon="([^"]+)"/g)].map((m) => m[1]);
            assert.deepStrictEqual(shownMarks, listedMarks, `${label}: the folded header shows only the first sites still listed`);
            const count = head.replace(/<[^>]+>/g, '').trim().match(/^(\d+) links?$/);
            if (count) assert.strictEqual(Number(count[1]), links.length, `${label}: the printed link count matches the links listed`);
        }
        console.log(`footer-column-count-matches-links-still-listed: ok (${columns.length} columns)`);
    } finally {
        globalThis.fetch = realFetch;
    }
})().catch((err) => { console.error(err); process.exit(1); });
