'use strict';
// 12-11 (the owner: the feed "is missing stuff and missing some sites"): Tools publishes its new tools and the week's
// risers for the one feed (openvibe-shared/feed-source), from the same counts as /api/v1/tools/trending.
const assert = require('assert');
const { createDiscovery } = require('../server/registry/discovery');
const { normaliseItem } = require('openvibe-shared/feed-source');

(async () => {
    const HOUR = 3600000;
    const at = Date.parse('2026-12-11T12:30:00Z');
    const hour = Math.floor(at / HOUR);
    const tools = [
        { id: 'opengraph', name: 'Open Graph Preview', tagline: 'See a link as social sites show it.', family: 'dev', url: 'https://opengraph.openvibe.tools/', status: 'stable' },
        { id: 'scan', name: 'Barcode Scanner', tagline: 'Read a barcode with your camera.', family: 'codes', url: 'https://openvibe.tools/scan', status: 'stable' },
        { id: 'ssl', name: 'SSL Checker', tagline: 'Check a certificate.', family: 'dev', url: 'https://ssl.openvibe.tools/', status: 'stable' },
    ];
    const rows = [
        { tool: 'opengraph', week: 47, previous_week: 2, today: 5, current_hour: 1, previous_hour: 0 },
        { tool: 'ssl', week: 10, previous_week: 20, today: 1, current_hour: 0, previous_hour: 0 },
    ];
    const d = createDiscovery({ db: { many: async () => rows }, registry: { get: () => ({ tools, updated: 1 }) }, now: () => at });
    void hour;
    const items = await d.feedItems();
    const served = items.map((x) => normaliseItem(x, { origin: 'https://openvibe.tools' })).filter(Boolean);
    assert.strictEqual(served.length, items.length, 'every item is one the feed takes');
    assert.deepStrictEqual(served.map((x) => [x.type, x.id, x.title]), [
        ['trend', 'opengraph-2026-12-11', 'Open Graph Preview: 47 uses this week, up from 2'],
        ['tool', 'scan', 'New tool: Barcode Scanner'],
    ], 'a riser (not one that fell) and a new tool');
    assert.strictEqual(served[1].at, '2026-10-25T00:00:00.000Z', 'on the day it launched');
    console.log('tools-feed: new tools and the week\'s risers in the one feed');
})().catch((e) => { console.error(e); process.exit(1); });
