'use strict';
// The regex tester's and the XML minifier's engine (public/js/dev-engine.js), which the page and the run API share:
//   • truncated says there were more matches than were given: exactly 1000 matches is complete, 1001 is not
//   • an empty match steps on by a whole code point under u (no endless empty matches before an emoji)
//   • XML is judged as a browser's DOMParser judges it: names in any script and a DOCTYPE whose literals hold > or ]
//     pass; duplicate attributes, undefined entities, CDATA outside the root, characters XML does not allow (NUL) and
//     unbound namespace prefixes fail with the line and the reason, and the minifier never turns NUL into "undefined"
//   • a DOCTYPE that never closes is refused in time linear in its length, however many comments it holds
//   node apps/gateway/test/regex-xml-engine.test.js
const assert = require('assert');
const E = require('../public/js/dev-engine.js');
const { ENGINES } = require('../server/dev/engines');

const fails = (fn, re, what) => assert.throws(fn, (e) => re.test(e.message) || assert.fail(`${what}: ${e.message}`), what);

// ── Truncation at the cap ──
let r = E.regexMatches('a', 'a'.repeat(1000));
assert.deepStrictEqual([r.matches.length, r.truncated], [1000, false], 'exactly 1000 matches: all of them, not truncated');
r = E.regexMatches('a', 'a'.repeat(1001));
assert.deepStrictEqual([r.matches.length, r.truncated], [1000, true], '1001 matches: the first 1000, truncated');
r = E.regexMatches('x*', 'ab', 'g', 3);
assert.deepStrictEqual([r.matches.map(m => m.index), r.truncated], [[0, 1, 2], false], 'three empty matches under a cap of 3 are complete');
let d = ENGINES.regex({ pattern: 'a', text: 'a'.repeat(1000) }).data;
assert.deepStrictEqual([d.count, d.truncated], [1000, false], 'the API at exactly 1000');
d = ENGINES.regex({ pattern: 'a', text: 'a'.repeat(1001) }).data;
assert.deepStrictEqual([d.count, d.matches.length, d.truncated], [1000, 1000, true], 'the API over 1000');
assert.strictEqual(E.regexMatches('a', 'a'.repeat(5000), 'gm', Infinity).matches.length, 5000, 'no cap: every match (the page)');

// ── An empty match steps by code point under u ──
r = E.regexMatches('x*', '\u{1F600}b', 'gu');
assert.deepStrictEqual(r.matches.map(m => m.index), [0, 2, 3], 'u: before the emoji, before b, at the end');
assert.deepStrictEqual(E.regexMatches('x*', '\u{1F600}b', 'g').matches.map(m => m.index), [0, 1, 2, 3], 'without u: by code unit');
r = E.regexMatches('x*', '\u{1F600}'.repeat(600), 'gu');
assert.deepStrictEqual([r.matches.length, r.truncated, new Set(r.matches.map(m => m.index)).size], [601, false, 601], 'no duplicate empty matches');
d = ENGINES.regex({ pattern: 'x*', text: '\u{1F600}\u{1F600}', flags: 'u' }).data;
assert.deepStrictEqual(d.matches.map(m => m.index), [0, 2, 4]);

// ── XML a browser accepts ──
const ok = (xml, out, what) => assert.strictEqual(E.xmlMinify(xml), out, what);
ok('<名前>1</名前>', '<名前>1</名前>', 'a name that starts with a non-ASCII letter');
ok('<données><élément attribut="é">x</élément></données>', '<données><élément attribut="é">x</élément></données>');
ok('<!DOCTYPE r SYSTEM "x>y.dtd">\n<r/>', '<!DOCTYPE r SYSTEM "x>y.dtd"><r/>', 'a > in the DOCTYPE system literal');
ok('<!DOCTYPE r [\n  <!ENTITY e "a]>b">\n  <!-- ] > -->\n]>\n<r>&e;</r>', '<!DOCTYPE r [\n  <!ENTITY e "a]>b">\n  <!-- ] > -->\n]>\n<r>&e;</r>', '] and > in an entity value and a comment of the internal subset; the entity is declared');
ok('<?xml version="1.0"?>\n<!-- c -->\n<a xmlns:p="urn:p">\n  <p:b p:x="1 &amp; &#x41;"/>\n  <![CDATA[ <kept>  ]]>\n</a>', '<?xml version="1.0"?><a xmlns:p="urn:p"><p:b p:x="1 &amp; &#x41;"/>\n  <![CDATA[ <kept>  ]]>\n</a>', 'namespaces, references, CDATA kept');
ok('\uFEFF<r> x <!-- c --> y </r>', '<r> x  y </r>', 'a BOM and text around a comment');
ok('<a>\n  <![CDATA[Hello]]> <!-- c --><![CDATA[world]]>\n</a>', '<a>\n  <![CDATA[Hello]]> <![CDATA[world]]>\n</a>', 'a space beside a CDATA section may be text: it stays');
ok('<a><![CDATA[Hello]]> <b>world</b></a>', '<a><![CDATA[Hello]]> <b>world</b></a>', 'a space after CDATA on the same line stays');
ok('<a><b>Hello</b> <![CDATA[world]]></a>', '<a><b>Hello</b> <![CDATA[world]]></a>', 'and one before it');
ok('<a><![CDATA[Hello]]><b>world</b></a>', '<a><![CDATA[Hello]]><b>world</b></a>', 'no space, none made');
ok('<a xml:space="preserve">\n  <![CDATA[Hello]]>\n<b> </b>\n<c xml:space="default">\n  <d/>\n</c>\n</a>', '<a xml:space="preserve">\n  <![CDATA[Hello]]>\n<b> </b>\n<c xml:space="default">\n  <d/>\n</c>\n</a>', 'a document that names xml:space keeps every space it has');
ok('<a xml:space="pre&#115;er&#x76;e"><![CDATA[Hello]]>\n<b>world</b></a>', '<a xml:space="pre&#115;er&#x76;e"><![CDATA[Hello]]>\n<b>world</b></a>', 'its value may be written with references');
{
    const dtd = '<!DOCTYPE a [<!ATTLIST a xml:space (default|preserve) "preserve">]>';
    ok(dtd + '<a>\n<b/>\n</a>', dtd + '<a>\n<b/>\n</a>', 'the DOCTYPE may give it');
    ok(dtd + '<a xml:space="default">\n<b/>\n</a>', dtd + '<a xml:space="default">\n<b/>\n</a>', 'a document with rules of its own keeps every space');
    ok('<a title="see xml:space=default">\n<b/>\n</a>', '<a title="see xml:space=default">\n<b/>\n</a>', 'named anywhere: nothing is guessed');
}
ok('<r>x<!--c--> </r>', '<r>x </r>', 'text that runs into a comment is kept whole');

// ── XML a browser rejects ──
fails(() => E.xmlMinify('<r>a\u0000b</r>'), /^Line 1: U\+0000 is a character XML does not allow$/, 'a literal NUL');
fails(() => E.xmlMinify('<r>\n&#0;</r>'), /^Line 2: &#0; is a character XML does not allow$/, 'a reference to NUL');
fails(() => E.xmlMinify('<r a="1" a="2"/>'), /the attribute a is given twice/, 'a duplicate attribute');
fails(() => E.xmlMinify('<r a=1/>'), /not well formed/, 'an unquoted attribute');
fails(() => E.xmlMinify('<r a="1"b="2"/>'), /not well formed/, 'attributes without a space');
fails(() => E.xmlMinify('<r a="<"/>'), /not well formed/, 'a < in an attribute value');
fails(() => E.xmlMinify('<r a="&x;"/>'), /&x; is not defined/, 'an undefined entity in an attribute');
fails(() => E.xmlMinify('<r>&nbsp;</r>'), /&nbsp; is not defined/, 'an undefined entity (HTML\'s are not XML\'s)');
fails(() => E.xmlMinify('<r>&amp</r>'), /a bare &/, 'a reference without ;');
fails(() => E.xmlMinify('<r/>\n<![CDATA[x]]>'), /^Line 2: CDATA outside the root element$/, 'CDATA after the root');
fails(() => E.xmlMinify('<r><!-- a -- b --></r>'), /comment may not hold --/, '-- in a comment');
fails(() => E.xmlMinify('<r>x]]>y</r>'), /\]\]> in text/, ']]> in text');
fails(() => E.xmlMinify('<r/><?xml version="1.0"?>'), /XML declaration/, 'an XML declaration that is not first');
fails(() => E.xmlMinify('<p:r/>'), /prefix p of the element p:r is not declared/, 'an unbound element prefix');
fails(() => E.xmlMinify('<r q:a="1"/>'), /prefix q of the attribute q:a is not declared/, 'an unbound attribute prefix');
fails(() => E.xmlMinify('<r/><!DOCTYPE r>'), /DOCTYPE comes once, before the root/, 'a DOCTYPE after the root');
fails(() => E.xmlMinify('<r>a < b</r>'), /a < that does not start a tag/, 'a bare <');
fails(() => E.xmlMinify('<a>\n<b></a>'), /^Line 2: <\/a> closes <b>$/, 'tags that do not nest (as before)');
fails(() => E.xmlMinify('<a/><b/>'), /a second root element <b>/, 'two roots (as before)');
fails(() => E.xmlMinify('<a>'), /^<a> is never closed$/, 'never closed (as before)');
fails(() => E.xmlMinify('  '), /^No XML element found$/, 'no element (as before)');
fails(() => ENGINES.xmlminify({ text: '<r>\u0000</r>' }), /U\+0000/, 'the API refuses NUL too');

// ── A DOCTYPE that never closes, with many comments, is refused at once (each comment doubled the time: 16 took 1.2 s) ──
for (const n of [16, 20000]) {
    const t0 = Date.now();
    fails(() => E.xmlMinify(`<!DOCTYPE r [${'<!-- c -->'.repeat(n)}<? p ?><r/>`), /a DOCTYPE that is not well formed or never closed/, `${n} comments, never closed`);
    assert.ok(Date.now() - t0 < 300, `${n} comments in a broken DOCTYPE: refused in ${Date.now() - t0} ms`);
}
assert.strictEqual(E.xmlMinify(`<!DOCTYPE r [${'<!-- a -- b --->'.repeat(3)}<!ENTITY e "x>]">]><r>&e;</r>`), '<!DOCTYPE r [<!-- a -- b ---><!-- a -- b ---><!-- a -- b ---><!ENTITY e "x>]">]><r>&e;</r>', 'a comment still ends at its first -->');

console.log('regex and XML engine: truncation is exact at the cap, u steps by code point, XML is judged as DOMParser judges it');
