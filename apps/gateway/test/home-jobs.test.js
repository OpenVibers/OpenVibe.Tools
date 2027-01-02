'use strict';
const assert = require('assert');
const site = require('../server/pages/site');
const registry = require('../server/registry');
const html = site.pageIndex();
const all = site.pageAll();
const { tools, families } = registry.get();
const href = (t) => `href="${t.url.replace(/&/g, '&amp;')}"`;
// Each category on the home: its heading, its best few (four at most) and one link to the rest. Every tool is one click from
// /all-tools, which the home links to (the full list made the home 19 650 px high at 1280 px).
for (const f of families) {
    const list = tools.filter(t => t.family === f.id);
    if (!list.length) continue;
    const block = html.split(`id="job-${f.id}"`)[1].split('</section>')[0];
    assert.ok(block.includes(`<h2 id="job-${f.id}-h">`), f.id + ' has a real heading');
    const shown = list.filter(t => block.includes(href(t)));
    assert.ok(shown.length >= Math.min(list.length, 1) && shown.length <= 4, `${f.id}: its best few on the home (${shown.length})`);
    if (f.path) assert.strictEqual((block.match(new RegExp(`<a class="more" href="${f.path}">`, 'g')) || []).length, 1, `${f.id}: one link to the rest`);
    // The number is the category page's own count, which also lists alsoIn tools (pageFamily), not the main-family count above.
    const total = tools.filter(t => t.family === f.id || (t.alsoIn || []).includes(f.id)).length;
    if (total > 4) assert.ok(block.includes(`>All ${total} `), `${f.id}: the link says how many there are on its page`);
}
for (const t of tools) assert.ok(all.includes(href(t)), t.id + ' is on /all-tools');
assert.match(html, /<a class="more" href="\/all-tools">All tools<\/a>/, 'the home links to /all-tools');
const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m => { const v = JSON.parse(m[1]); return Array.isArray(v) ? v : [v]; });
const lists = scripts.filter(s => s['@type'] === 'ItemList');
assert.equal(lists.length, 1, 'one ItemList on home (#2392)');
// The list names what the page shows, nothing else (12-31: all 184 were named, 44 stood in its text; the release check in a
// real browser calls that a fault, and search engines ask for it). /all-tools holds every tool and names every tool.
const ldLists = (page) => [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m => { const v = JSON.parse(m[1]); return Array.isArray(v) ? v : [v]; }).filter(n => ['ItemList', 'BreadcrumbList'].includes(n['@type']));
// &amp; last, so &amp;lt; stays the literal text &lt; instead of becoming <.
const textOf = (page) => page.replace(/<(script|style|template)[^>]*>[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&#x27;/gi, "'").replace(/&amp;/g, '&');
// A future tool name with <, > or an apostrophe arrives escaped in the page but plain in JSON-LD: decoding is what stops the names-in-text check below false-failing on it.
assert.ok(textOf(`<p>A &lt;B&gt; &amp; &apos;C&apos; &#39;D&#39; &#x27;E&#x27; &quot;F&quot;</p>`).includes(`A <B> & 'C' 'D' 'E' "F"`), 'textOf decodes <, > and apostrophe entities, so a tool name using them stands in the page text');
assert.ok(textOf('<p>&amp;lt;</p>').includes('&lt;'), 'textOf does not double-decode &amp;lt;');
const nameOf = (e) => e.name || (e.item && e.item.name);
const homeText = textOf(html), named = lists[0].itemListElement.map(nameOf);
assert.ok(named.length >= 20 && named.length < tools.length, `the home names its best few of each category (${named.length})`);
assert.deepEqual(named.filter(n => !homeText.includes(n)), [], 'every tool the list names stands on the page');
assert.equal(new Set(named).size, named.length, 'none twice');
const allPage = site.pageAll(), allLists = ldLists(allPage), allText = textOf(allPage);
assert.deepEqual(allLists.map(l => l['@type']), ['ItemList'], '/all-tools: one ItemList, no competing breadcrumb ListItems');
assert.equal(allLists[0].itemListElement.length, tools.length, '/all-tools names every tool');
assert.deepEqual(allLists[0].itemListElement.map(nameOf).filter(n => !allText.includes(n)), [], 'and shows every one');
for (const f of families) {
    const list = tools.filter(t => t.family === f.id);
    if (!list.length) continue;
    const fh = site.pageFamily(f);
    const fl = [...fh.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m => { const v = JSON.parse(m[1]); return Array.isArray(v) ? v : [v]; }).filter(n => n['@type'] === 'ItemList');
    assert.equal(fl.length, 1, f.id + ': one ItemList, no competing breadcrumb ListItems');
}
assert.match(html, /data-ovk-scroll="drift"/);
// One box: the hero's search asks which tool too (/ask-tool), with the examples it answers; no second box below it.
assert.strictEqual((html.match(/<form /g) || []).length, 1, 'one form on the home');
assert.match(html, /<form class="search" action="\/ask-tool" method="get" role="search" data-ov-trending-items="\[&quot;I want to merge PDFs&quot;/);
assert.ok(!html.includes('Ask Vibe which tool') && !html.includes('Find a tool'), 'no second "Ask Vibe which tool" box');
assert.strictEqual((html.match(/href="\/all-tools"/g) || []).length, 2, '/all-tools is linked once in the page and once in the empty search line');
assert.match(html.split('data-pane="popular"')[1].split('</div>')[0], /Usage is temporarily unavailable/, 'no usage: the Popular list says so');
console.log('home categories: best few, every tool on /all-tools, one box and category JSON-LD passed');
