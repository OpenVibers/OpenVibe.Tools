'use strict';
// The phone's bottom bar (12-09, UI note #382: Tools was one of four sites without it). site.js hands the navbar Home,
// All tools, Make and Developers, each with a glyph, and lights the open page's place (a category page lights All tools).
// site.js runs here against a stand-in page that has none of the home's widgets.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');

function barOn(pathname) {
    let config = null;
    const document = {
        cookie: '',
        querySelectorAll: () => [],
        querySelector: () => null,
        getElementById: () => null,
        addEventListener() {},
        createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, appendChild() {} }),
    };
    const window = { OpenVibeNavbar: { init(c) { config = c; } }, addEventListener() {}, innerWidth: 360 };
    const sandbox = { window, document, location: { pathname, href: '' }, localStorage: { getItem: () => null }, OpenVibeNavbar: window.OpenVibeNavbar, console };
    sandbox.window.document = document;
    vm.runInNewContext(js, sandbox);
    assert.ok(config, 'the navbar was set up');
    return JSON.parse(JSON.stringify(config.appBar)); // out of the sandbox's realm
}

const bar = barOn('/');
assert.ok(Array.isArray(bar), 'the navbar is given an app bar');
assert.deepStrictEqual(bar.map((t) => t.href), ['/', '/all-tools', '/make', '/developers']);
assert.ok(bar.every((t) => /^[a-z][a-z0-9-]*$/.test(t.icon)), 'each place has a glyph');
const lit = (p) => barOn(p).filter((t) => t.active).map((t) => t.label);
assert.deepStrictEqual(lit('/'), ['Home']);
assert.deepStrictEqual(lit('/all-tools'), ['All tools']);
assert.deepStrictEqual(lit('/text-tools'), ['All tools'], 'a category page lights All tools');
assert.deepStrictEqual(lit('/make'), ['Make']);
assert.deepStrictEqual(lit('/developers'), ['Developers']);
console.log('app-bar: Home, All tools, Make and Developers, the open page lit: passed');
