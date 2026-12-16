'use strict';
// The network tools' Popular tiles show each tool's whole name (12-16, Codex's UI note #1371: SSL Certificate Checker,
// Reverse DNS Lookup and HTTP Headers were cut at 390 and 1280 px). A label wraps, up to three lines; never one line
// with an ellipsis. Checked in Chrome on production with this CSS: all three whole at 390 and 1280 px.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'net.html'), 'utf8');
const rule = /\.showcase-tool-label \{([^}]*)\}/.exec(html);
assert.ok(rule, 'the label has a rule');
assert.match(rule[1], /white-space: normal;/, 'it wraps');
assert.match(rule[1], /-webkit-line-clamp: 3;/, 'up to three lines');
assert.ok(!/text-overflow: ellipsis/.test(rule[1]) && !/white-space: nowrap/.test(rule[1]), 'never one line with an ellipsis');
console.log('showcase-labels-whole: a Popular tile shows its tool\'s whole name');
