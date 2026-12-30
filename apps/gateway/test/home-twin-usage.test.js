'use strict';
// The home's Markdown twin says what the home says about use (PR #700, "Tools people use"). The twin is the same
// pageIndex renderer (pages/agent-pages.js), so it must get the same two reads as the page's own route: the week's
// opens and the usage snapshot. Without the snapshot an agent read no uses in Popular, "Usage is temporarily
// unavailable" under Rising while usage was fine, and no New list at all. And when the snapshot does fail, the page
// and its twin say the uses are missing instead of showing the people counts as if they were the whole list.
// Real code throughout: the site router, the agent layer as index.js mounts it, createDiscovery and createOpens,
// with stub databases (one answers, one fails).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const site = require('../server/pages/site');
const registry = require('../server/registry');
const { createAgentPages } = require('../server/pages/agent-pages');
const { createDiscovery } = require('../server/registry/discovery');
const { createOpens } = require('../server/registry/opens');

const tools = registry.get().tools;
const ids = tools.slice(0, 6).map((t) => t.id);
// Uses: ids[0] 900 this week (100 the week before), ids[1] 9 this hour (1 the hour before); scan launched 10-25.
const usageRows = [
    { tool: ids[0], week: 900, previous_week: 100, today: 40, current_hour: 2, previous_hour: 2 },
    { tool: ids[1], week: 50, previous_week: 60, today: 9, current_hour: 9, previous_hour: 1 },
];
const opensRows = ids.slice(2, 6).map((tool, i) => ({ tool, opens: 300 - i * 10 }));
const usageDb = (fail) => ({ many: async () => { if (fail) throw new Error('usage read failed'); return usageRows; } });
const opensDb = { many: async () => opensRows, exec: async () => {} };

async function serve({ failUsage }) {
    const opens = createOpens({ db: opensDb, log: {} });
    const discovery = createDiscovery({ db: usageDb(failUsage), registry });
    const app = express();
    app.use(site.createSiteRouter({ opens, discovery }));
    require('openvibe-shared/agent-layer').mount(app, {
        descriptor: require('../server/agent-descriptor'),
        render: createAgentPages({ opens, discovery }).renderPublicPage,
    });
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => srv.once('listening', resolve));
    return { srv, base: `http://127.0.0.1:${srv.address().port}` };
}
const twinOf = async (base) => {
    const res = await fetch(`${base}/`, { headers: { accept: 'text/markdown' } });
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /markdown/);
    return res.text();
};
const section = (md, from, to) => { const a = md.indexOf(from); assert.ok(a >= 0, `the twin has "${from}"`); const b = to ? md.indexOf(to, a + from.length) : -1; return md.slice(a, b < 0 ? undefined : b); };

(async () => {
    // index.js hands the agent pages the same discovery the site router gets.
    const index = fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8');
    assert.match(index, /createAgentPages\(\{[^}]*\bdiscovery\b[^}]*\}\)/, 'index.js gives the twin the usage snapshot');

    {
        const { srv, base } = await serve({ failUsage: false });
        try {
            const md = await twinOf(base);
            const popular = section(md, '### Popular', '### Rising');
            assert.match(popular, /900 uses/, 'the twin\'s Popular has the week\'s uses, as the page does');
            assert.match(popular, /300 people/, 'and the people');
            assert.ok(!popular.includes('temporarily unavailable'), 'usage was read: nothing says it is missing');
            const rising = section(md, '### Rising', '### New');
            assert.ok(!rising.includes('temporarily unavailable'), 'Rising is not said to be unavailable while usage is read');
            assert.match(rising, /9 uses[\s\S]*\+8/, 'this hour\'s riser with its rise');
            assert.match(rising, /900 uses[\s\S]*\+800/, 'this week\'s riser with its rise');
            assert.match(section(md, '### New', '\n## '), /Added 2026-10-25/, 'the twin has the New list');
            const page = await (await fetch(`${base}/`, { headers: { accept: 'text/html' } })).text();
            assert.ok(page.includes('data-pane="new"') && /900 uses/.test(page), 'the page itself has the same lists');
        } finally { srv.close(); }
    }

    {
        const { srv, base } = await serve({ failUsage: true });
        try {
            const page = await (await fetch(`${base}/`, { headers: { accept: 'text/html' } })).text();
            const popular = page.split('data-pane="popular"')[1].split('data-pane="rising"')[0];
            assert.match(popular, /300 people/, 'usage failed: the people still show');
            assert.match(popular, /Uses are temporarily unavailable/, 'and the Popular list says the uses are missing, not none');
            const md = await twinOf(base);
            assert.match(section(md, '### Popular', '### Rising'), /Uses are temporarily unavailable/, 'the twin says so too');
            assert.match(section(md, '### Rising', '\n## '), /Usage is temporarily unavailable/, 'Rising says usage is unavailable');
        } finally { srv.close(); }
    }
    console.log('home twin: the same uses, risers and new tools as the page; a failed usage read is said, not shown as none passed');
})().catch((err) => { console.error(err); process.exit(1); });
