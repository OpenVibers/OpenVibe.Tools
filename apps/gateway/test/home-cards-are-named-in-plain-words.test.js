'use strict';
// The other sites' cards are named in plain words. A screen reader reads a dot inside a word as a pause (VoiceOver:
// "user (pause) name") or says the word "dot" (NVDA's eSpeak), so no card's label holds a dot inside a word: it is the
// site's name in plain words and then its line. The card still shows the name as written, and the label holds every word
// a person sees there (WCAG 2.5.3 leaves punctuation out of the name).
//   node apps/gateway/test/home-cards-are-named-in-plain-words.test.js
const assert = require('assert');
const site = require('../server/pages/site');

const html = site.pageIndex();
const net = html.split('<div class="net">')[1].split('</div>')[0];
const cards = [...net.matchAll(/<a class="tool" href="[^"]*" aria-label="([^"]*)">([\s\S]*?)<\/a>/g)]
    .map(([, label, inner]) => ({ label, name: (inner.match(/<b>([\s\S]*?)<\/b>/) || [])[1], line: (inner.match(/<small>([\s\S]*?)<\/small>/) || [])[1] }));
assert.ok(cards.length >= 5, `the other sites are cards (${cards.length})`);
for (const { label, name, line } of cards) {
    const shown = String(name).replace(/<[^>]+>/g, '');
    assert.match(shown, /^OpenVibe\.[A-Z][a-z]+$/, `the card shows its name as written (${shown})`);
    assert.ok(!/\.[A-Za-z]/.test(label), `the label of ${shown} holds no dot inside a word (${label})`);
    assert.strictEqual(label, `${shown.replace(/\.(?=[A-Za-z])/g, ' ')} ${line}`, `${shown}: the label is its name in plain words, then its line`);
}
console.log(`home-cards-are-named-in-plain-words: ok (${cards.length} cards)`);
