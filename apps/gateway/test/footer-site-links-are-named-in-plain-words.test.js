'use strict';
// The shared footer's site links are named in plain words. A screen reader reads a dot inside a word as a pause
// (VoiceOver: "user (pause) name") or says the word "dot" (NVDA's eSpeak), so no footer site link's name holds a dot
// inside a word: its label is the site's name as shown, with that dot as a space. The link still shows the name as the
// shared footer printed it, and the label holds every word a person sees there (WCAG 2.5.3 leaves punctuation out).
//   node apps/gateway/test/footer-site-links-are-named-in-plain-words.test.js
const assert = require('assert');
const site = require('../server/pages/site');

const html = site.pageIndex();
const links = [...html.matchAll(/<a href="([^"]*)" data-ovf-site="([^"]*)"(?:\s+aria-label="([^"]*)")?[^>]*>([\s\S]*?)<\/a>/g)]
    .map(([, href, id, label, inner]) => ({ href, id, label, shown: ((inner.match(/<span>([\s\S]*?)<\/span>/) || [])[1] || '').replace(/<[^>]+>/g, '') }));
assert.ok(links.length >= 5, `the shared footer links the network's sites (${links.length})`);
for (const { id, label, shown } of links) {
    assert.ok(shown, `the footer link for ${id} shows its site's name`);
    assert.ok(label !== undefined, `the footer link for ${shown} is named in plain words (no label yet)`);
    assert.ok(!/\.[A-Za-z]/.test(label), `the label of ${shown} holds no dot inside a word (${label})`);
    assert.strictEqual(label, shown.replace(/\.(?=[A-Za-z])/g, ' '), `${shown}: the label is its name in plain words`);
}
console.log(`footer-site-links-are-named-in-plain-words: ok (${links.length} links)`);
