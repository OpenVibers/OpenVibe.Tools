'use strict';
// The home's "All N <category>" link (and the count beside the category's name) must name the number of
// tools on the page that link opens. The category page also lists tools whose main family is elsewhere
// (alsoIn), so counting main-family tools only undercounts that page.
const assert = require('assert');
const site = require('../server/pages/site');
const registry = require('../server/registry');
const html = site.pageIndex();
const { families } = registry.get();
for (const f of families) {
    if (!f.path) continue;
    // What the category page itself says at its head: "N tools".
    const page = site.pageFamily(f);
    const onPage = page.match(new RegExp(`<h2>(\\d+) tools?</h2>`));
    assert.ok(onPage, `${f.id}: its category page states its tool count`);
    const block = html.split(`id="job-${f.id}"`)[1].split('</section>')[0];
    assert.ok(block, `${f.id}: the home has a block for it`);
    const inFold = block.match(/<span class="fold-n">(\d+) tools?<\/span>/);
    assert.ok(inFold, `${f.id}: the home fold shows its count`);
    assert.equal(Number(inFold[1]), Number(onPage[1]), `${f.id}: the home fold count (${inFold[1]}) is the count on its category page (${onPage[1]})`);
    const link = block.match(/<a class="more" href="[^"]*">All (\d+) /);
    if (link) assert.equal(Number(link[1]), Number(onPage[1]), `${f.id}: "All ${link[1]}" is the count on the page it opens (${onPage[1]})`);
}
console.log('home all counts: every "All N" link and fold count matches its category page');
