'use strict';
// Each result's Copy on a phone (12-09, UI note #371: it measured 51 x 24 px and showed only on hover): on a touch
// screen it is always shown, a 44 px target, and the card keeps room for it.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'shared.css'), 'utf8');
const block = (css.match(/@media \(pointer: coarse\) \{[\s\S]*?\n\}/g) || []).find((b) => b.includes('.output-card .copy-btn'));
assert.ok(block, 'a touch-screen rule for the Copy buttons');
assert.match(block, /\.output-card \.copy-btn \{[^}]*opacity: 1/, 'always shown');
assert.match(block, /\.output-card \.copy-btn \{[^}]*min-height: 44px/, 'a 44 px target');
assert.match(block, /\.output-card:has\(\.copy-btn\) \{[^}]*padding-right/, 'the result never runs under it');
console.log('copy-targets: each result\'s Copy is a shown 44 px target on a touch screen: passed');
