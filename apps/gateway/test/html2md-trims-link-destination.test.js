'use strict';
const assert = require('node:assert/strict');
const E = require('../public/js/dev-engine');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// This is pure text conversion. All destinations are fictional strings; none is opened.
const cases = [
    ['<a href="  https://example.invalid/docs  ">Docs</a>', '[Docs](https://example.invalid/docs)'],
    ['<a href="   ">Label</a>', 'Label'],
    ['<a href="/docs">Docs</a>', '[Docs](/docs)'],
    ['<a>Label</a>', 'Label'],
    ['<a href="https://example.invalid/docs">Docs</a>', '[Docs](https://example.invalid/docs)'],
];
for (const [html, want] of cases) assert.equal(E.html2md(html), want);
// Run the exact page adapter with its two pure scripts, without any page boot, DOM or network.
const read = (file) => fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
const html = read('dev.html');
const adapter = html.match(/^P\.html2md=.*;$/m);
assert.ok(adapter);
const ctx = { P: {} };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(read('js/html-tree.js'), ctx);
vm.runInContext(read('js/dev-engine.js'), ctx);
vm.runInContext(adapter[0], ctx);
for (const [input, want] of cases) assert.equal(ctx.P.html2md(input), want);
console.log('html2md link destination: 5 Node and 5 page-adapter pure text controls');
