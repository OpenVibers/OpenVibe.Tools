'use strict';
// A tool marked unavailable after people opened it must not reappear in Popular and link onward:
// the home builds its people counts (`opened`) from every tool, so the status filter belongs there.
const assert = require('assert');
const registry = require('../server/registry');
const site = require('../server/pages/site');

const tools = registry.get().tools.filter((t) => t.status !== 'unavailable');
const heldOut = new Set(['fancy', 'case', 'count', 'json', 'mergepdf', 'compress', 'dns']);
const pool = tools.filter((t) => !heldOut.has(t.id));
assert.ok(pool.length >= 7, 'need one unavailable tool and six available ones to prove this');
const unavailable = pool[0];
const available = pool.slice(1, 7);
// The most-opened tool first, so on the unfixed page it also takes a place from the sixth tool.
const top = [{ tool: unavailable.id, opens: 900 }, ...available.map((t, i) => ({ tool: t.id, opens: 800 - 50 * i }))];

const previous = unavailable.status;
let html;
try {
    unavailable.status = 'unavailable';
    html = site.pageIndex(top, { available: true, uses_today: 0, popular: [], hour: [], week: [], newest: [] });
} finally {
    unavailable.status = previous;
}

const popular = html.split('<section class="lists"')[1].split('data-pane="rising"')[0];
const href = (t) => `href="${t.url.replace(/&/g, '&amp;')}"`;
assert.ok(!popular.includes(href(unavailable)), `${unavailable.id} is unavailable, so Popular must not link to it`);
assert.ok(!popular.includes(unavailable.name), `${unavailable.id} is unavailable, so Popular must not name it`);
for (const t of available) assert.ok(popular.includes(href(t)), `${t.id} (available, opened) is in Popular`);
assert.match(popular, /800 people/, 'the people counts still show for available tools');

console.log('home-popular-omits-unavailable-tool-that-was-opened: ok');
