'use strict';
// The browser redraw of the shared footer (openvibe-shared footer.js render(), which replaces the mount's
// innerHTML with the live Frame's links) must not undo what the server printed: a site the registry calls
// placeholder or retired stays unlinked, and every site link left is named in plain words (a dot inside a
// word is a pause to a screen reader). But only those sites go: the live Frame knows sites the printed
// snapshot does not (a new alpha site such as Compare or Directory), and they stay linked (new-open-sites).
//
// First the real home page is rendered against a stand-in registry, to read the down sites the server names
// on the footer element. Then site.js runs against a stand-in page carrying that footer element, and a
// stand-in OpenVibeFooter.init that redraws it the way the shared script does: every site the Frame knows,
// the down ones too, with no labels. A second redraw, as when the live Frame answers, is held too.
//   node apps/gateway/test/footer-redraw-holds-site-links.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');

const manifest = (id, status, origin) => ({ id, name: `OpenVibe.${id[0].toUpperCase()}${id.slice(1)}`, status, publicOrigin: origin, domains: [], runtime: { status: 'up', checked_at: '2026-09-22T00:00:00Z' } });
const REGISTRY = [
    manifest('network', 'stable', 'https://openvibe.network'),
    manifest('tools', 'stable', 'https://openvibe.tools'),
    manifest('games', 'stable', 'https://openvibe.games'),
    manifest('community', 'alpha', 'https://openvibe.community'),
    // Open sites the footer's printed snapshot does not list: the live Frame links them.
    manifest('compare', 'alpha', 'https://openvibe.compare'),
    manifest('directory', 'alpha', 'https://openvibe.directory'),
    // Down sites: never linked, printed or redrawn.
    manifest('live', 'placeholder', 'https://openvibe.live'),
    manifest('wiki', 'retired', 'https://openvibe.wiki'),
    manifest('coupons', 'placeholder', 'https://openvibe.coupons'),
];

// ── A small element, enough for what site.js does to the footer ──
const matches = (el, sel) => {
    const m = sel.match(/^([a-z]*)(?:\.([\w-]+))?(?:\[([\w-]+)\])?$/);
    assert.ok(m, `selector the stand-in knows: ${sel}`);
    const [, tag, cls, attr] = m;
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    if (cls && !String(el.getAttribute('class') || '').split(/\s+/).includes(cls)) return false;
    if (attr && !el.hasAttribute(attr)) return false;
    return true;
};
class El {
    constructor(tag, attrs = {}, text = '') {
        this.tagName = tag.toUpperCase();
        this.attrs = new Map(Object.entries(attrs));
        this.children = [];
        this.parentNode = null;
        this.text = text;
    }
    get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { for (const c of this.children) c.parentNode = null; this.children = []; this.text = String(v); }
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
    setAttribute(name, value) { this.attrs.set(name, String(value)); }
    hasAttribute(name) { return this.attrs.has(name); }
    append(...kids) { for (const k of kids) { k.parentNode = this; this.children.push(k); } return this; }
    appendChild(k) { this.append(k); return k; }
    cloneNode() {
        const c = new El(this.tagName, Object.fromEntries(this.attrs), this.text);
        c.append(...this.children.map((k) => k.cloneNode(true)));
        return c;
    }
    remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        this.parentNode = null;
    }
    closest(sel) { for (let e = this; e; e = e.parentNode) if (matches(e, sel)) return e; return null; }
    descendants(out = []) {
        for (const c of this.children) { out.push(c); c.descendants(out); }
        return out;
    }
    querySelectorAll(sel) { return this.descendants().filter((e) => matches(e, sel)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

const glyph = (id) => new El('i', { class: 'ovf-glyph', 'data-icon': id, 'aria-hidden': 'true' }, id[0].toUpperCase());
const siteLink = (id, href, name, label) => new El('a', { href, 'data-ovf-site': id, ...(label ? { 'aria-label': label } : {}) }).append(glyph(id), new El('span', {}, name));
const column = (group, head, ...links) => new El('nav', { class: 'ovf-col ovf-site-group', 'data-ovf-fold': `site:${group}` })
    .append(new El('details', { class: 'ovf-fold' }).append(new El('summary').append(new El('h2', {}, group), head), new El('div').append(...links)));
const marksHead = (...ids) => new El('span', { class: 'ovf-fold-n' }).append(...ids.map(glyph));
const countHead = (n) => new El('span', { class: 'ovf-fold-n' }, `${n} link${n === 1 ? '' : 's'}`);

// The redrawn footer, as the shared script renders it from the live Frame: every site it knows, no labels.
const redrawn = () => [
    column('play', marksHead('games', 'live'),
        siteLink('games', 'https://openvibe.games/', 'OpenVibe.Games'),
        siteLink('live', 'https://openvibe.live/', 'OpenVibe.Live')),
    column('talk', marksHead('community', 'compare', 'directory'),
        siteLink('community', 'https://openvibe.community/', 'OpenVibe.Community'),
        siteLink('compare', 'https://openvibe.compare/', 'Compare'),
        siteLink('directory', 'https://openvibe.directory/', 'Directory')),
    // Markets is in neither the registry nor the snapshot: not known down, so it stays.
    column('read', countHead(3),
        siteLink('markets', 'https://openvibe.markets/', 'Markets'),
        // Retired, under an id the Frame spells differently: its origin names it.
        siteLink('wiki-old', 'https://openvibe.wiki/', 'OpenVibe.Wiki'),
        siteLink('finance', 'https://openvibe.finance/', 'Finance')),
    column('shop', marksHead('coupons'),
        siteLink('coupons', 'https://openvibe.coupons/', 'Coupons')),
];

function runClient(footerAttrs) {
    const footer = new El('footer', { id: 'ov-footer', class: 'ovf', ...footerAttrs });
    // What the server printed (siteFooter): the down sites gone, the rest labelled; no Compare, Directory,
    // Markets or Finance, which the printed snapshot does not know.
    footer.append(column('play', marksHead('games'), siteLink('games', 'https://openvibe.games/', 'OpenVibe.Games', 'OpenVibe Games')),
        column('talk', marksHead('community'), siteLink('community', 'https://openvibe.community/', 'OpenVibe.Community', 'OpenVibe Community')));

    let redraw = null;
    const OpenVibeFooter = {
        init() {
            // footer.js render() rewrites what is inside the mount, never the mount's own attributes.
            redraw = () => { footer.textContent = ''; footer.append(...redrawn()); };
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
    const window = { OpenVibeFooter, MutationObserver, addEventListener() {}, innerWidth: 1280, document };
    vm.runInNewContext(js, {
        window, document, OpenVibeFooter, MutationObserver, URL, console,
        location: { pathname: '/', href: 'https://openvibe.tools/' },
        localStorage: { getItem: () => null },
    });
    return { footer, redraw: () => redraw(), observer: () => observer };
}

function held(footer, what) {
    const links = footer.querySelectorAll('a[data-ovf-site]');
    const ids = links.map((a) => a.getAttribute('data-ovf-site')).sort();
    for (const down of ['live', 'wiki-old', 'coupons']) assert.ok(!ids.includes(down), `${what}: the down site ${down} is not linked again`);
    // new-open-sites: the sites the live Frame adds, missing from the printed snapshot, are not down.
    assert.deepStrictEqual(ids, ['community', 'compare', 'directory', 'finance', 'games', 'markets'], `${what}: new-open-sites: every open site the Frame lists stays linked`);
    for (const a of links) {
        const shown = a.querySelector('span').textContent;
        assert.strictEqual(a.getAttribute('aria-label'), shown.replace(/\.(?=[A-Za-z])/g, ' '), `${what}: ${shown} is named in plain words`);
        assert.strictEqual(a.querySelector('span').textContent, shown, `${what}: ${shown} still shows its name as printed`);
    }
    const cols = Object.fromEntries(footer.querySelectorAll('nav.ovf-site-group').map((c) => [c.getAttribute('data-ovf-fold'), c]));
    assert.deepStrictEqual(Object.keys(cols).sort(), ['site:play', 'site:read', 'site:talk'], `${what}: a column left with no site does not stand`);
    const marks = (c) => c.querySelector('.ovf-fold-n').querySelectorAll('i').map((i) => i.getAttribute('data-icon'));
    assert.deepStrictEqual(marks(cols['site:play']), ['games'], `${what}: the folded header shows only the sites still listed`);
    assert.deepStrictEqual(marks(cols['site:talk']), ['community', 'compare', 'directory'], `${what}: an untouched header stays as drawn`);
    assert.strictEqual(cols['site:read'].querySelector('.ovf-fold-n').textContent, '2 links', `${what}: the folded count is the links still listed`);
}

const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ services: REGISTRY, contracts_version: '0.7.0' }) });

(async () => {
    let footerAttrs;
    try {
        const registry = require('../server/registry');
        const site = require('../server/pages/site');
        assert.ok(await registry.services.refresh(), 'the stand-in registry answered');
        const html = site.pageIndex();
        const tag = (html.match(/<footer id="ov-footer"[^>]*>/) || [])[0];
        assert.ok(tag, 'the home prints the shared footer');
        const attr = (name) => ((tag.match(new RegExp(` ${name}="([^"]*)"`)) || [])[1]);
        footerAttrs = { 'data-ovt-unlinked': attr('data-ovt-unlinked'), 'data-ovt-unlinked-origins': attr('data-ovt-unlinked-origins') };
        assert.ok(footerAttrs['data-ovt-unlinked'] !== undefined, 'the footer element names the sites not to link');
        assert.deepStrictEqual(footerAttrs['data-ovt-unlinked'].split(' ').sort(), ['coupons', 'live', 'wiki'], 'the server names exactly the down sites');
        assert.deepStrictEqual(footerAttrs['data-ovt-unlinked-origins'].split(' ').sort(), ['https://openvibe.coupons', 'https://openvibe.live', 'https://openvibe.wiki'], 'and their origins');
        assert.ok(!html.includes('data-ovf-site="live"'), 'the server itself does not link the placeholder Live');
    } finally {
        globalThis.fetch = realFetch;
    }

    const page = runClient(footerAttrs);
    held(page.footer, 'after the first redraw');
    const observer = page.observer();
    assert.ok(observer, 'a later redraw (the live Frame answering) is watched for');
    page.redraw();
    observer();
    held(page.footer, 'after the live Frame redraw');
    const before = page.footer.querySelectorAll('a[data-ovf-site]').length;
    observer();
    assert.strictEqual(page.footer.querySelectorAll('a[data-ovf-site]').length, before, 'a hold with nothing new changes nothing (it settles)');
    held(page.footer, 'after our own changes re-fire the observer');

    // A page printed without the list (an older cached page): nothing is taken away, the labels still come.
    const bare = runClient({});
    const ids = bare.footer.querySelectorAll('a[data-ovf-site]').map((a) => a.getAttribute('data-ovf-site'));
    assert.ok(ids.includes('compare') && ids.includes('markets'), 'no list: no open site is dropped');
    for (const a of bare.footer.querySelectorAll('a[data-ovf-site]')) assert.ok(a.hasAttribute('aria-label'), 'no list: labels still come');

    console.log('footer-redraw-holds-site-links: ok (down sites stay unlinked, new open sites stay, labels in plain words)');
})().catch((err) => { console.error(err); process.exit(1); });
