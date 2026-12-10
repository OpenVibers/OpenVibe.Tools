'use strict';
// A tool's one line in lists (12-09, UI note #383: "Run dig from your browser to query any DNS record type and" was cut
// mid-sentence with no mark, on the home page and in its structured data). Every tagline that is cut ends on a whole
// word, never a dangling "and", "to" or "the", and ends with an ellipsis; one that fits is left whole.
const assert = require('assert');
const registry = require('../server/registry');

const tools = registry.catalog().tools;
const all = Array.isArray(tools) ? tools : [];
assert.ok(all.length > 100, `the registry lists the tools (${all.length})`);
const dig = all.find((t) => t.id === 'dig');
assert.ok(dig, 'Online dig is listed');
assert.strictEqual(dig.tagline, 'Run dig from your browser to query any DNS record type…');
const dangling = all.filter((t) => /\s(?:and|or|but|to|the|a|an|of|with|for|in|on|from|by|any|your|its|into|as|at)…?$/i.test(t.tagline || ''));
assert.deepStrictEqual(dangling.map((t) => `${t.id}: ${t.tagline}`), [], 'no tagline ends on a connecting word');
assert.ok(all.filter((t) => (t.tagline || '').endsWith('\u2026')).every((t) => !/\s\u2026$/.test(t.tagline)), 'the ellipsis follows a word');
console.log(`tagline-cut: ${all.length} taglines, cut ones end on a whole word with an ellipsis: passed`);
