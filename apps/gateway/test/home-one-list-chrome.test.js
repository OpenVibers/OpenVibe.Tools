'use strict';
// One list of popular tools (12-30, after #698). The home showed what people use five times over: "Trending this hour",
// "Most popular" (uses in seven days), "Trending this week", "Newest tools" and "Most opened this week" (people in seven
// days). Now it is one block, "Tools people use", with one row of chips: Popular (uses and people as one ranking), Rising
// (this hour and this week) and New. Each list keeps its numbers; all three are in the HTML, Popular first, for crawlers
// and readers without script; the strip under the box stays. Between 641 and 1023 px the categories are folds, as on a
// phone, side by side (all open, with the usage lists, the page was 7 900 to 9 400 px high there).
// In real Chrome with script off, at 390 (touch, dark), 700 and 900 (dark) and 1280 (light): the chips pick the list, a
// chip is a 44 px target on touch, no sideways scroll, and the page is about as long between 641 and 1023 px as at 1280.
//   node apps/gateway/test/home-one-list-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const shared = require('openvibe-shared/serve');
const site = require('../server/pages/site');
const registry = require('../server/registry');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

const tools = registry.get().tools.filter((t) => t.status !== 'unavailable');
const ranked = (from) => tools.slice(from, from + 6).map((t, i) => ({ id: t.id, name: t.name, url: t.url, icon: t.icon, description: t.tagline, uses: 900 - 37 * i, increase: 40 - 3 * i }));
const activity = { available: true, uses_today: 1607, hour: ranked(3), popular: ranked(10), week: ranked(20), newest: ranked(40).map((t) => ({ ...t, added_at: '2026-12-29' })) };
// The people counts: the two most used tools, then four others.
const top = [...tools.slice(10, 12), ...tools.slice(60, 64)].map((t, i) => ({ tool: t.id, opens: 400 - 50 * i }));
const html = site.pageIndex(top, activity);
const href = (t) => `href="${t.url.replace(/&/g, '&amp;')}"`;

// ── The HTML ──
const block = html.split('<section class="lists"')[1].split('</section>')[0];
assert.strictEqual((html.match(/<section class="lists"/g) || []).length, 1, 'one block of lists');
assert.match(html, /<section class="lists" aria-labelledby="lists-h" data-ov-fold="lists"><h2 id="lists-h">Tools people use<\/h2>/, 'a block of the fold, under its own heading');
for (const gone of ['Trending this hour', 'Most popular', 'Trending this week', 'Newest tools', 'Most opened this week']) assert.ok(!html.includes(gone), `"${gone}" is no section of its own any more`);
assert.ok(!/data-ov-fold="(?:hour|popular|week|newest|top)"/.test(html), 'the five old blocks are gone');
const radios = [...block.matchAll(/<input type="radio" name="lists" value="([a-z]+)"( checked)?>/g)].map((m) => m[1] + (m[2] ? '*' : ''));
assert.deepStrictEqual(radios, ['popular*', 'rising', 'new'], 'one row of chips: Popular (picked), Rising, New');
assert.match(block, /role="radiogroup" aria-label="Which list"/, 'the chips are named');
const panes = [...block.matchAll(/<div class="lists-pane" data-pane="([a-z]+)"><h3>([A-Za-z]+)<\/h3>/g)].map((m) => `${m[1]}:${m[2]}`);
assert.deepStrictEqual(panes, ['popular:Popular', 'rising:Rising', 'new:New'], 'all three lists are in the HTML, Popular first, each under its heading');
const pane = (id) => block.split(`data-pane="${id}"`)[1].split('<div class="lists-pane"')[0];
// Popular: one ranking of uses and people; a tool on both lists has both numbers in its row, and comes first.
const popular = pane('popular');
const both = tools[10];
assert.ok(popular.split('<li')[1].includes(href(both)), 'the tool first on both lists comes first');
assert.match(popular.split('<li')[1], /class="ovk-row-meta">900 uses · 400 people</, 'its row keeps both numbers');
assert.match(popular, /class="ovk-row-meta">863 uses · 350 people</, 'and so does the second');
assert.match(popular, /class="ovk-row-meta">826 uses</, 'a tool only used keeps its uses');
assert.match(popular, /class="ovk-row-meta">300 people</, 'a tool only opened keeps its people');
assert.strictEqual((popular.match(/<li/g) || []).length, 8, 'Popular holds eight tools');
for (const t of tools) assert.ok((popular.split(href(t)).length - 1) <= 1, `${t.id} is in Popular once at most`);
// Rising: this hour and this week, each with its uses and its rise.
const rising = pane('rising');
assert.ok(rising.includes('<h4>This hour</h4>') && rising.includes('<h4>This week</h4>'), 'Rising names this hour and this week');
for (const list of ['hour', 'week']) for (const t of activity[list]) assert.ok(rising.includes(href(t)), `${t.id} rises this ${list}`);
assert.match(rising, /class="ovk-row-meta">900 uses<\/span>[\s\S]*?aria-label="Up 40 uses"/, 'a riser keeps its uses and its rise');
// New: when each was added.
for (const t of activity.newest) assert.ok(pane('new').includes(href(t)), `${t.id} is new`);
assert.match(pane('new'), /class="ovk-row-meta">Added 2026-12-29</, 'a new tool keeps its date');
// The strip under the box stays the quick way in.
assert.match(html, /<nav class="quick-strip" data-ovk-scroll="drift" aria-label="Popular tools">/, 'the strip under the box stays');
// No usage: Popular and Rising say so, and New, with nothing new, is no chip.
const none = site.pageIndex([], { available: false }).split('<section class="lists"')[1].split('</section>')[0];
assert.ok((none.match(/Usage is temporarily unavailable/g) || []).length === 3 && !none.includes('value="new"'), 'no usage: each list says so, and no empty New');

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('home-one-list-chrome requires Chrome');
        console.log('home-one-list-chrome: HTML ok; browser part skipped (no Chrome)');
        return;
    }
    const app = express();
    app.get('/', (_q, res) => res.type('html').send(html));
    app.use('/shared', shared.handler());
    app.use(express.static(path.join(__dirname, '..', 'public')));
    const srv = await new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    const b = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tools-one-list-')) });
    const shown = `[...document.querySelectorAll('.lists-pane')].filter((p) => getComputedStyle(p).display !== 'none').map((p) => p.dataset.pane)`;
    const heights = {};
    try {
        for (const [width, theme] of [[390, 'dark'], [700, 'dark'], [900, 'dark'], [1280, 'light']]) {
            const where = `${width}px ${theme}`;
            // Script off: the chips are radios and the CSS picks the list.
            const p = await h.openPage(b, await b.newContext(), { width, height: width < 700 ? 844 : 900, js: false, block: ['https://*'] });
            try {
                await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
                await p.goto(`http://127.0.0.1:${srv.address().port}/`, { quietMs: 300, maxMs: 20000 });
                const s = await p.evaluate(`({ shown: ${shown}, height: document.documentElement.scrollHeight, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    chips: [...document.querySelectorAll('.lists .ovk-seg-item span')].map((c) => Math.round(c.getBoundingClientRect().height)),
                    folded: [...document.querySelectorAll('.job .fold-body')].filter((f) => getComputedStyle(f).display === 'none').length,
                    jobs: document.querySelectorAll('.job .fold-body').length })`);
                heights[width] = s.height;
                assert.deepStrictEqual(s.shown, ['popular'], `${where}: Popular shows, the others wait behind their chips`);
                assert.strictEqual(s.wide, false, `${where}: no sideways scroll`);
                if (width < 700) assert.ok(s.chips.length === 3 && s.chips.every((x) => x >= 44), `${where}: each chip is a 44 px target on touch (${s.chips})`);
                if (width > 640 && width < 1024) assert.strictEqual(s.folded, s.jobs, `${where}: the categories are folds, closed`);
                if (width >= 1024) assert.strictEqual(s.folded, 0, `${where}: the categories are open`);
                await p.evaluate("document.querySelector('.lists input[value=rising]').closest('label').click()");
                assert.deepStrictEqual(await p.evaluate(shown), ['rising'], `${where}: the Rising chip shows Rising instead`);
                await p.evaluate("document.querySelector('.lists input[value=new]').closest('label').click()");
                assert.deepStrictEqual(await p.evaluate(shown), ['new'], `${where}: the New chip shows New`);
                assert.strictEqual(await p.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), false, `${where}: no sideways scroll on New either`);
                console.log(`home-one-list-chrome ${where}: ok (height ${s.height}, chips ${s.chips})`);
            } finally { await p.close(); }
        }
        // 7 900 to 9 400 px between 641 and 1023 before, against 6 300 at 1280: now about as long.
        for (const w of [700, 900]) assert.ok(heights[w] <= heights[1280] * 1.25, `the home at ${w} px is about as long as at 1280 (${heights[w]}, ${heights[1280]})`);
    } finally {
        await b.close();
        srv.close();
    }
    console.log('home-one-list-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
