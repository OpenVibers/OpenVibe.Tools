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
const READ = `(() => { const s = getComputedStyle(document.documentElement);
  return { accent: s.getPropertyValue('--accent').trim(), bg: s.getPropertyValue('--bg-primary').trim(), paint: !!localStorage.getItem('ov_paint') }; })()`;
const PICKED = require('openvibe-shared/builtin-themes').BUILTIN_THEMES.find((t) => t.id === 'daylight');
const set = (key, value) => `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(value))})`;
const OTHER = require('openvibe-shared/builtin-themes').BUILTIN_THEMES.find((t) => t.id !== PICKED.id && t.variables['--accent'] && t.variables['--accent'] !== PICKED.variables['--accent']);
const KEYS = require('openvibe-shared/look-boot').KEYS;
// A link from a tab whose theme (OTHER) was picked long before this site's: theme-loader.js keeps this site's.
const OLDER_LINK = Buffer.from(JSON.stringify({ v: 1, d: {}, da: 1, t: OTHER.id, c: 0, ta: 1, p: { k: KEYS.map((k) => OTHER.variables[k] || ''), a: { 'data-theme': OTHER.id }, ts: '', u: 0, at: 1 } }))
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const FROM_OPENVIBE = `Object.defineProperty(Document.prototype, 'referrer', { configurable: true, get() { return 'https://openvibe.network/'; } });`;
const PICK = set('ov_theme', { id: PICKED.id, variables: PICKED.variables });
const LOOKS = {
    default: { scheme: 'dark', before: null },
    picked: { scheme: 'dark', before: PICK },
    device: { scheme: 'light', before: set('ov_display', { scheme: 'auto' }) },
    'picked, ov_paint gone': { scheme: 'dark', before: PICK, then: `localStorage.removeItem('ov_paint')` },
    'picked, ov_paint broken': { scheme: 'dark', before: PICK, then: `localStorage.setItem('ov_paint', '{"k":')` },
    'picked, a link from an older tab': { scheme: 'dark', before: set('ov_theme', { id: PICKED.id, variables: PICKED.variables, at: Date.parse('2026-12-15T12:00:00Z') }), query: `?ov_look=${OLDER_LINK}`, referrer: true },
};

async function visit(browser, context, url, { scheme, block, before, referrer = false }) {
    const p = await h.openPage(browser, context, { width: 1280, block });
    try {
        await p.send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
        if (referrer) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: FROM_OPENVIBE });
        await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        if (before) { await p.goto(url, { maxMs: 8000 }); await p.evaluate(before); }
        await p.goto(url, { maxMs: 8000 });
        return await p.evaluate(READ);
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
        const wrong = [], flat = [], finished = {};
        for (const [look, { scheme, before, then, query = '', referrer }] of Object.entries(LOOKS)) {
            for (const k of Object.keys(PAGES)) {
                const url = `http://127.0.0.1:${servers[k].address().port}/`;
                const context = await browser.newContext();   // a browser of its own: nothing kept from another page
                const first = await visit(browser, context, url, { scheme, before, block: OUTSIDE });
                const second = await visit(browser, context, url + query, { scheme, before: then, referrer, block: [...OUTSIDE, ...SCRIPTS] });
                const cold = await visit(browser, await browser.newContext(), url, { scheme, block: [...OUTSIDE, ...SCRIPTS] });
                const tag = `${k} ${look}`;
                assert.ok(first.accent && first.bg && first.paint, `${tag}: the first visit finished with a look and kept it (${JSON.stringify(first)})`);
                if (second.accent !== first.accent || second.bg !== first.bg) {
                    wrong.push(`${tag}: first visit ${first.accent} on ${first.bg}, second visit painted ${second.accent || '(none)'} on ${second.bg || '(none)'}`);
                }
                // The check means something only where the stylesheet alone (a first visit, scripts held back) paints another look.
                if (cold.accent === first.accent && cold.bg === first.bg) flat.push(tag);
                (finished[look] = finished[look] || new Set()).add(`${first.accent} on ${first.bg}`);
            }
        }
        assert.deepStrictEqual(wrong, [], `the second visit, scripts held back, paints another look:\n${wrong.join('\n')}`);
        assert.deepStrictEqual(flat, [], `the stylesheet alone already paints the finished look, so these prove nothing: ${flat.join(', ')}`);
        assert.strictEqual(new Set(Object.values(finished).map((s) => [...s].join())).size, 3, `three different looks were tried: ${JSON.stringify(Object.fromEntries(Object.entries(finished).map(([k, v]) => [k, [...v]])))}`);
        console.log(`look-first-paint: home, img and text on ${Object.keys(LOOKS).join('; ')}: the second visit, scripts held back, paints the finished --accent and --bg-primary`);
    } finally {
        await browser.close();
        for (const s of Object.values(servers)) s.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
})().catch((e) => { console.error(e); process.exit(1); });
