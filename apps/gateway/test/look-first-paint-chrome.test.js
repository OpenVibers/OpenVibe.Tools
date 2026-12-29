'use strict';
// The colours are right at the first paint (the owner, 12-25: "the page flashes"). theme-loader.js is deferred; the
// inline script in front of it knew only a theme the visitor picked (ov_theme), so a visitor on the default look saw
// the stylesheet's blue turn into the season's teal. Each page an app sends now starts its <head> with
// openvibe-shared/look-boot (apps/_shared/look.js). In real Chrome, for the home page and two apps (Img, Text), each in
// its own browser: the first visit runs everything; the second, with every script file held back, must paint the same
// --accent and --bg-primary on <html> as the finished first visit: on the default look, on a picked light theme, and on
// "follow the device" with the device on light. The clock is mid-December in both visits, so the default look is the
// winter season's (not the stylesheets' own colours) on any day the test runs.
// Two more, from the review of 0175c02c: a picked theme whose ov_paint is gone or broken still paints the picked theme
// (the old script did); and a link from a tab with an older theme (?ov_look=, from an OpenVibe page) does not paint its
// look over this site's newer pick, which theme-loader.js keeps.
// Two more, from the review of cd28d113: a part of a record (ov_paint {"k":["#ffffff"]}) still paints the picked theme;
// and with the same theme on both sites, a link whose display changed later (this site follows a dark device, the other
// tab is on manual Light) paints what theme-loader.js shows once it has adopted that display, though its theme pick is
// older. A visit with a link is compared with the same link opened with every script running. These two run on Img (the
// page of the review, whose stylesheet's accent is brown), to keep the file inside the runner's three minutes.
// One more, from the review of 2a21554e: on the home shell, app-icon's own ov_theme script ran after the boot and painted
// the picked theme's variables over its choice. Daylight following a dark device paints its dark half, not white. On the
// home only (the one page with that script).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');

const APPS = path.join(__dirname, '..', '..');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) { console.log('look-first-paint: skipped (no Chrome)'); process.exit(0); }
const missing = ['img', 'text'].filter((a) => !fs.existsSync(path.join(APPS, a, 'node_modules', 'openvibe-shared')));
if (missing.length) { console.log(`look-first-paint: skipped (${missing.join(', ')} not installed)`); process.exit(0); }

/** One app: its own /shared (its pin), its public files, and its page at / from its real renderer. */
function appFor(name, page) {
    const app = express();
    const own = (m) => require(require.resolve(m, { paths: [path.join(APPS, name)] }));
    app.use('/shared', own('openvibe-shared/serve').handler());
    if (typeof page === 'function') app.get('/', page); else app.use(page);
    app.use(express.static(path.join(APPS, name, 'public'), { index: false }));
    return app;
}
const site = require('../server/pages/site');
const PAGES = {
    home: appFor('gateway', site.createSiteRouter()),
    img: appFor('img', require('../../img/server/seo').sendIndex),
    text: appFor('text', require('../../text/server/seo').pageSender(require('../../text/server/hosts').HOSTNAME_MAP)),
};

const CLOCK = `(() => { const R = Date, off = Date.parse('2026-12-15T12:00:00Z') - R.now();
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
  window.Date = D; })();`;
const OUTSIDE = ['*://openvibe.network/*', '*://*.openvibe.network/*', '*://openvibe.design/*', '*://static.cloudflareinsights.com/*', '*://cdn.jsdelivr.net/*', '*://unpkg.com/*'];
const SCRIPTS = ['*.js', '*.js?*', '*.mjs', '*.mjs?*'];
const FIRST_PAINT_CSS = ['*/theme-season.css', '*/theme-season.css?*'];
const READ = `(() => { const s = getComputedStyle(document.documentElement);
  return { accent: s.getPropertyValue('--accent').trim(), bg: s.getPropertyValue('--bg-primary').trim(), paint: !!localStorage.getItem('ov_paint') }; })()`;
const PAINTED = `JSON.parse(localStorage.getItem('ov_paint') || 'null')`;
const PICKED = require('openvibe-shared/builtin-themes').BUILTIN_THEMES.find((t) => t.id === 'daylight');
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(value))})`;
const OTHER = require('openvibe-shared/builtin-themes').BUILTIN_THEMES.find((t) => t.id !== PICKED.id && t.variables['--accent'] && t.variables['--accent'] !== PICKED.variables['--accent']);
const KEYS = require('openvibe-shared/look-boot').KEYS;
// A link from a tab whose theme (OTHER) was picked long before this site's: theme-loader.js keeps this site's.
const token = (L) => Buffer.from(JSON.stringify(L)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const OLDER_LINK = token({ v: 1, d: {}, da: 1, t: OTHER.id, c: 0, ta: 1, p: { k: KEYS.map((k) => OTHER.variables[k] || ''), a: { 'data-theme': OTHER.id }, ts: '', u: 0, at: 1 } });
const NOW = Date.parse('2026-12-15T12:00:00Z');
const FROM_OPENVIBE = `Object.defineProperty(Document.prototype, 'referrer', { configurable: true, get() { return 'https://openvibe.network/'; } });`;
const PICK = set('ov_theme', { id: PICKED.id, variables: PICKED.variables });
const LOOKS = {
    default: { scheme: 'dark', before: null },
    picked: { scheme: 'dark', before: PICK },
    device: { scheme: 'light', before: set('ov_display', { scheme: 'auto' }) },
    'picked, ov_paint gone': { scheme: 'dark', before: PICK, then: `localStorage.removeItem('ov_paint')` },
    'picked, ov_paint broken': { scheme: 'dark', before: PICK, then: `localStorage.setItem('ov_paint', '{"k":')` },
    'picked, a link from an older tab': { scheme: 'dark', before: set('ov_theme', { id: PICKED.id, variables: PICKED.variables, at: NOW }), query: `?ov_look=${OLDER_LINK}`, referrer: true },
    'picked, ov_paint a part': { pages: ['img'], scheme: 'dark', before: PICK, then: `localStorage.setItem('ov_paint', '{"k":["#ffffff"]}')` },
    // Here: the theme picked last, the display following the (dark) device. There: the same theme picked earlier, its
    // display on manual since; the link carries what that tab painted (its real ov_paint).
    'picked, a link with a newer display': {
        pages: ['img'], scheme: 'dark', referrer: true,
        before: `${set('ov_theme', { id: PICKED.id, variables: PICKED.variables, at: NOW })};${set('ov_display', { scheme: 'auto', at: NOW - 86400000 })}`,
        link: { there: `${PICK};${set('ov_display', { scheme: 'manual' })}`, token: (p) => token({ v: 1, d: { scheme: 'manual' }, da: NOW - 3600000, t: PICKED.id, c: 0, ta: 1, p }) },
    },
    'picked, following a dark device': { pages: ['home'], scheme: 'dark', before: `${PICK};${set('ov_display', { scheme: 'auto' })}` },
};

async function visit(browser, context, url, { scheme, block, before, referrer = false, read = READ }) {
    const p = await h.openPage(browser, context, { width: 1280, block });
    try {
        await p.send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
        if (referrer) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: FROM_OPENVIBE });
        await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        if (before) { await p.goto(url, { maxMs: 8000 }); await p.evaluate(before); }
        await p.goto(url, { maxMs: 8000 });
        return await p.evaluate(read);
    } finally { await p.close(); }
}

(async () => {
    const servers = {};
    for (const [k, app] of Object.entries(PAGES)) {
        servers[k] = http.createServer(app);
        await new Promise((ok) => servers[k].listen(0, '127.0.0.1', ok));
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-look-'));
    const browser = await h.launch({ tmpDir: tmp });
    try {
        const wrong = [], flat = [], finished = {}, colds = {};
        for (const [look, { scheme, before, then, query: fixed = '', referrer, link, pages = Object.keys(PAGES) }] of Object.entries(LOOKS)) {
            for (const k of pages) {
                const url = `http://127.0.0.1:${servers[k].address().port}/`;
                // The other tab's paint, from a finished visit in a browser of its own.
                const query = link ? `?ov_look=${link.token(await visit(browser, await browser.newContext(), url, { scheme, before: link.there, block: OUTSIDE, read: PAINTED }))}` : fixed;
                const context = await browser.newContext();   // a browser of its own: nothing kept from another page
                const first = await visit(browser, context, url, { scheme, before, block: OUTSIDE });
                const second = await visit(browser, context, url + query, { scheme, before: then, referrer, block: [...OUTSIDE, ...SCRIPTS] });
                // The stylesheet alone (nothing kept, scripts held back) depends only on the page and the device's scheme. The
                // page's own stylesheet: theme-season.css, which apps/_shared/look.js puts in front of it with an openvibe-shared
                // 4.575.0 pin or newer, is held back too, as it is part of the first paint this test checks.
                const cold = colds[`${k} ${scheme}`] = colds[`${k} ${scheme}`] || await visit(browser, await browser.newContext(), url, { scheme, block: [...OUTSIDE, ...SCRIPTS, ...FIRST_PAINT_CSS] });
                // With a link, what theme-loader.js shows once it has read it: the same visits with every script running.
                let done = first;
                if (query) {
                    const ref = await browser.newContext();
                    await visit(browser, ref, url, { scheme, before, block: OUTSIDE });
                    done = await visit(browser, ref, url + query, { scheme, before: then, referrer, block: OUTSIDE });
                }
                const tag = `${k} ${look}`;
                assert.ok(first.accent && first.bg && first.paint, `${tag}: the first visit finished with a look and kept it (${JSON.stringify(first)})`);
                if (second.accent !== done.accent || second.bg !== done.bg) {
                    wrong.push(`${tag}: finished ${done.accent} on ${done.bg}, second visit painted ${second.accent || '(none)'} on ${second.bg || '(none)'}`);
                }
                // The check means something only where the stylesheet alone (a first visit, scripts held back) paints another look,
                // and, for a link that should change the look, where it does.
                if (cold.accent === done.accent && cold.bg === done.bg) flat.push(tag);
                if (link && first.accent === done.accent && first.bg === done.bg) flat.push(`${tag} (the link changes nothing)`);
                (finished[look] = finished[look] || new Set()).add(`${done.accent} on ${done.bg}`);
            }
        }
        assert.deepStrictEqual(wrong, [], `the second visit, scripts held back, paints another look:\n${wrong.join('\n')}`);
        assert.deepStrictEqual(flat, [], `the stylesheet alone already paints the finished look, so these prove nothing: ${flat.join(', ')}`);
        assert.strictEqual(new Set(Object.values(finished).map((s) => [...s].join())).size, 4, `four different looks were tried: ${JSON.stringify(Object.fromEntries(Object.entries(finished).map(([k, v]) => [k, [...v]])))}`);
        console.log(`look-first-paint: ${Object.entries(LOOKS).map(([n, l]) => (l.pages ? `${n} (${l.pages.join(', ')})` : n)).join('; ')}, on home, img and text unless named: the second visit, scripts held back, paints the finished --accent and --bg-primary`);
    } finally {
        await browser.close();
        for (const s of Object.values(servers)) s.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
