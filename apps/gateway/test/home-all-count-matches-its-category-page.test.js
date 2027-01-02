'use strict';
// The home's "All N <category>" link (and the count beside the category's name) must name the number of
// tools on the page that link opens. The category page also lists tools whose main family is elsewhere
// (alsoIn), so counting main-family tools only undercounts that page.
const assert = require('assert');
const site = require('../server/pages/site');
const registry = require('../server/registry');
const html = site.pageIndex();
const { families } = registry.get();

/** The home's block for a category, or null when the home has none (it drops a family with no main-family tool). */
function blockOf(home, id) {
    const at = home.indexOf(`id="job-${id}"`);
    return at < 0 ? null : home.slice(at).split('</section>')[0];
}

function check(f, home) {
    // What the category page itself says at its head: "N tools".
    const page = site.pageFamily(f);
    const onPage = page.match(/<h2>(\d+) tools?<\/h2>/);
    assert.ok(onPage, `${f.id}: its category page states its tool count`);
    const block = blockOf(home, f.id);
    assert.ok(block, `${f.id}: the home has a block for it (its page lists ${onPage[1]})`);
    const inFold = block.match(/<span class="fold-n">(\d+) tools?<\/span>/);
    assert.ok(inFold, `${f.id}: the home fold shows its count`);
    assert.equal(Number(inFold[1]), Number(onPage[1]), `${f.id}: the home fold count (${inFold[1]}) is the count on its category page (${onPage[1]})`);
    const link = block.match(/<a class="more" href="[^"]*">All (\d+) /);
    if (link) assert.equal(Number(link[1]), Number(onPage[1]), `${f.id}: "All ${link[1]}" is the count on the page it opens (${onPage[1]})`);
}

const withPath = families.filter(f => f.path);
assert.ok(withPath.length, 'some categories have a page');
for (const f of withPath) check(f, html);

// A category the home has no block for (as when a family holds only alsoIn tools) fails with its name,
// not with a TypeError from reading past a missing block.
const gone = withPath[0];
const without = html.split(`id="job-${gone.id}"`).join('id="job-elsewhere"');
assert.throws(() => check(gone, without), (e) => e instanceof assert.AssertionError && e.message.includes(`${gone.id}: the home has a block for it`),
    'a missing home block is a clear assertion');
console.log('home all counts: every "All N" link and fold count matches its category page');
