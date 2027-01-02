'use strict';
// The browser redraw of the shared footer (openvibe-shared footer.js render(), which replaces the mount's
// innerHTML with the live Frame's links) must not undo what the server printed: a site the registry calls
// placeholder or retired stays unlinked, and every site link left is named in plain words (a dot inside a
// word is a pause to a screen reader). site.js runs here against a stand-in page whose server footer links
// games and community, and a stand-in OpenVibeFooter.init that redraws it the way the shared script does:
// live is back and no link carries a label. A second redraw, as when the live Frame answers, is held too.
//   node apps/gateway/test/footer-redraw-holds-site-links.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');

class El {
    constructor(tag, attrs = {}, text = '') {
        this.tagName = tag.toUpperCase();
        this.attrs = new Map(Object.entries(attrs));
        this.children = [];
        this.parentNode = null;
        this.textContent = text;
    }
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
    setAttribute(name, value) { this.attrs.set(name, String(value)); }
    hasAttribute(name) { return this.attrs.has(name); }
    append(...kids) { for (const k of kids) { k.parentNode = this; this.children.push(k); } }
    remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
    }
    descendants(out = []) {
        for (const c of this.children) { out.push(c); c.descendants(out); }
        return out;
    }
    querySelectorAll(sel) {
        assert.strictEqual(sel, 'a[data-ovf-site]');
        return this.descendants().filter((e) => e.tagName === 'A' && e.hasAttribute('data-ovf-site'));
    }
    querySelector(sel) {
        assert.strictEqual(sel, 'span');
        return this.children.find((c) => c.tagName === 'SPAN') || null;
    }
}

const siteLink = (id, href, name, label) => {
    const a = new El('a', { href, 'data-ovf-site': id, ...(label ? { 'aria-label': label } : {}) });
    a.append(new El('span', {}, name));
    return a;
};
// The redrawn footer, as the shared script renders it from the live Frame: every site, no labels.
const redrawn = () => [
    siteLink('games', 'https://openvibe.games/', 'OpenVibe.Games'),
    siteLink('live', 'https://openvibe.live/', 'OpenVibe.Live'),
    siteLink('community', 'https://openvibe.community/', 'OpenVibe.Community'),
];

const footer = new El('footer', { id: 'ov-footer' });
// What the server printed (siteFooter): live is gone (the registry calls it a placeholder), the rest are labelled.
footer.append(
    siteLink('games', 'https://openvibe.games/', 'OpenVibe.Games', 'OpenVibe Games'),
    siteLink('community', 'https://openvibe.community/', 'OpenVibe.Community', 'OpenVibe Community'),
);

let redraw = null;
const OpenVibeFooter = {
    init() {
        redraw = () => { footer.children = []; footer.append(...redrawn()); };
        redraw();
    },
};
let observer = null;
class MutationObserver {
    constructor(cb) { observer = cb; }
    observe() {}
}

const document = {
    cookie: '',
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: (id) => (id === 'ov-footer' ? footer : null),
    addEventListener() {},
    createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, appendChild() {} }),
};
const window = { OpenVibeFooter, MutationObserver, addEventListener() {}, innerWidth: 1280 };
const sandbox = {
    window, document, OpenVibeFooter, MutationObserver, URL, console,
    location: { pathname: '/', href: 'https://openvibe.tools/' },
    localStorage: { getItem: () => null },
};
sandbox.window.document = document;
vm.runInNewContext(js, sandbox);

function held(what) {
    const links = footer.querySelectorAll('a[data-ovf-site]');
    const byId = Object.fromEntries(links.map((a) => [a.getAttribute('data-ovf-site'), a]));
    assert.ok(!byId.live, `${what}: the down site is not linked again`);
    assert.deepStrictEqual(Object.keys(byId).sort(), ['community', 'games'], `${what}: the sites the server kept are the ones left`);
    for (const a of links) {
        const shown = a.querySelector('span').textContent;
        assert.strictEqual(a.getAttribute('aria-label'), shown.replace(/\.(?=[A-Za-z])/g, ' '), `${what}: ${shown} is named in plain words`);
        assert.strictEqual(a.querySelector('span').textContent, shown, `${what}: ${shown} still shows its name as printed`);
    }
}

held('after the first redraw');
assert.ok(observer, 'a later redraw (the live Frame answering) is watched for');
redraw();
observer();
held('after the live Frame redraw');

console.log('footer-redraw-holds-site-links: ok (down site stays unlinked, labels stay in plain words)');
