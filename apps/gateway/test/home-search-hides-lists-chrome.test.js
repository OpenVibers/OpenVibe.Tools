'use strict';
// Instant search hides the home's old lists, including the category grid and checkbox folds.
// Mount the home markup's actual direct-child shapes, actual public CSS and script; all responses are local fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { dir: shared } = require('openvibe-shared/files');
const { BUILTIN_THEMES } = require('openvibe-shared/builtin-themes');
const h = require('openvibe-shared/browser-harness');
const { foldBlock } = require('../server/short');

const blocks = ['.make-own', '[data-ov-fold="live"]', '.lists', '[data-ov-fold="start"]',
    '.jobs', '[aria-labelledby="dev-h"]', '#fold-shipped', '[aria-labelledby="acct-h"]', '#fold-faq', '#fold-net'];
const snapshot = `(() => {
    const visible = s => {
        const e = document.querySelector(s);
        return !!e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0;
    };
    return { blocks: Object.fromEntries(${JSON.stringify(blocks)}.map(s => {
        const e = document.querySelector(s);
        return [s, { exists: !!e && e.parentElement.matches('main'), hidden: e?.hidden,
            display: e && getComputedStyle(e).display, height: e?.getBoundingClientRect().height }];
    })), results: visible('#results'), empty: visible('#results-empty'), recent: visible('#recent'),
        hero: visible('.hero'), stats: visible('.stats'), wide: document.documentElement.scrollWidth > innerWidth,
        theme: getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim() };
})()`;
const type = words => `(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(words)};
    q.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const checkHidden = (s, where) => {
    const wrong = Object.entries(s.blocks).filter(([, b]) => !b.exists || !b.hidden || b.display !== 'none' || b.height !== 0);
    assert.deepStrictEqual(wrong, [], `${where}: only results, not the old lists, take space`);
    assert.ok(s.results && s.hero && s.stats && !s.recent && !s.wide, `${where}: search, results and hero remain; recent is hidden; no overflow`);
};

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw Error('home-search-hides-lists requires Chrome');
        return console.log('home-search-hides-lists: skipped (no Chrome)');
    }
    // A neutral, static copy of the direct main-child shapes in pageIndex/shell. Read the
    // actual inline stylesheet as text, rather than importing or starting the gateway.
    // Use the real pure checkbox fold renderer for the three div-shaped folds.
    const main = `<main class="wrap">
        <div class="hero hero-split"><div class="hero-copy"><h1>Tools</h1><form class="search" action="/ask-tool" method="get">
            <input type="search" id="q" name="q" aria-label="Search tools"><button type="submit" class="ovk-btn">Search</button></form></div></div>
        <section class="make-own"><h2>Make your own tool</h2></section>
        <section data-ov-fold="live"><h2>Live usage</h2></section>
        <section class="lists" data-ov-fold="lists"><h2>Tools people use</h2></section>
        <ul class="stats"><li>Sample counts</li></ul>
        <section id="results" hidden><h2>Results</h2><div class="grid" id="results-grid"></div><p id="results-empty" hidden>No match</p></section>
        <section id="recent" hidden><h2>Your tools</h2><span id="recent-note"></span><div class="grid" id="recent-grid"></div></section>
        <section data-ov-fold="start"><h2>Good places to start</h2></section>
        <div class="jobs" data-ov-fold="jobs"><div class="sec-h jobs-h"><h2>Tools by category</h2></div>
            <section class="job"><h2>Text</h2><a href="#text">Text tools</a></section><section class="job"><h2>Images</h2></section></div>
        <section class="fold" aria-labelledby="dev-h"><h2 id="dev-h">Use a tool from code</h2></section>
        ${foldBlock({ id: 'shipped', head: '<h2>Recently shipped</h2>', html: '<p>Sample update</p>' })}
        <section class="fold" aria-labelledby="acct-h"><h2 id="acct-h">About Tools</h2></section>
        ${foldBlock({ id: 'faq', head: '<h2>Questions</h2>', html: '<p>Sample answer</p>' })}
        ${foldBlock({ id: 'net', head: '<h2>The rest of OpenVibe</h2>', html: '<p>Sample link</p>' })}
        </main>`;
    assert.ok(!/<script\b|\b(?:src|srcset|poster)\s*=/i.test(main), 'no resource loaders in the fixture');
    const pageSource = fs.readFileSync(path.join(__dirname, '../server/pages/site.js'), 'utf8');
    const styles = pageSource.match(/const CSS = `([\s\S]*?)\n`;/)[1].replace('$' + '{icons.CSS}', '');
    assert.ok(!styles.includes('$' + '{'), 'the site stylesheet is a literal; do not evaluate server code');
    const kit = fs.readFileSync(path.join(shared, 'kit.css'), 'utf8');
    const source = fs.readFileSync(path.join(__dirname, '../public/js/site.js'), 'utf8');
    const app = express();
    app.get('/', (q, res) => {
        const theme = BUILTIN_THEMES.find(t => t.id === q.query.theme);
        const vars = Object.entries(theme.variables).map(([k, v]) => k + ':' + v).join(';');
        res.set('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'self'; base-uri 'none'");
        res.type('html').send(`<!doctype html><html data-theme-mode="${theme.id === 'cloud' ? 'light' : 'dark'}" data-ov-motion="off" style="${vars}"><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <style>${kit}\n${styles}</style></head><body>${main}<script>window.OpenVibeIcons = { mount() {} };</script><script src="/js/site.js"></script></body></html>`);
    });
    app.get('/js/site.js', (_q, res) => res.type('application/javascript').send(source));
    app.get('/api/catalog.json', (_q, res) => res.json({ tools: [
        { id: 'fixture-pdf', name: 'Fixture PDF', tagline: 'Sample document', icon: 'file', hosts: { canonical: 'fixture.invalid' }, url: '#fixture' }
    ] }));
    app.get('/api/v1/me/recent-tools', (_q, res) => res.json({ mode: 'browser', recent: [{ tool: 'fixture-pdf' }], favorites: [] }));
    const srv = await new Promise((resolve, reject) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject);
    });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-search-lists-'));
    let b;
    const failures = [], themes = {};
    try {
        b = await h.launch({ tmpDir, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
        for (const width of [390, 1280]) for (const theme of ['vibe', 'cloud']) {
            const where = `${width}px ${theme}`;
            const p = await h.openPage(b, await b.newContext(), { width, height: width < 700 ? 844 : 900, block: ['https://*'] });
            try {
                await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
                await p.goto(`http://127.0.0.1:${srv.address().port}/?theme=${theme}`, { quietMs: 300, maxMs: 20000 });
                await h.eventually(async () => assert.equal(await p.evaluate('document.getElementById("recent").hidden'), false));
                const before = await p.evaluate(snapshot);
                assert.ok(Object.values(before.blocks).every(b => b.exists && !b.hidden && b.display !== 'none' && b.height > 0),
                    `${where}: the home's lists are visible before search`);
                assert.ok(!before.results && before.recent && before.hero && before.stats && !before.wide, `${where}: home starts normally`);
                themes[theme] = before.theme;
                // Tap the actual search box on the small screen; keyboard focus on the wide one.
                if (width < 700) {
                    await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
                    const pos = await p.evaluate(`(() => { const q = document.getElementById('q'); q.scrollIntoView({ block: 'center' });
                        const r = q.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
                    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pos] });
                    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                } else await p.evaluate("document.getElementById('q').focus()");
                assert.equal(await p.evaluate('document.activeElement.id'), 'q', `${where}: search can be focused`);
                await p.send('Input.insertText', { text: 'pdf' });
                await h.eventually(async () => assert.ok(await p.evaluate("!document.getElementById('results').hidden && !!document.querySelector('#results-grid a')")), { timeout: 5000 });
                const found = await p.evaluate(snapshot);
                console.log(where, 'matching:', JSON.stringify(found.blocks));
                // Collect the old failure in every cell, including the desktop grid's computed display.
                try { checkHidden(found, where + ' matches'); } catch (e) { failures.push(e); }
                assert.equal(found.empty, false, `${where}: matching words show cards`);
                // The form's default submission (also reached by Enter) takes the actual site handler.
                await p.evaluate("document.getElementById('q').form.requestSubmit()");
                assert.ok(await p.evaluate("location.pathname === '/' && document.activeElement === document.querySelector('#results-grid a')"), `${where}: submitting matching words focuses the first real result`);
                await p.evaluate(type('zzqxnomatch'));
                await h.eventually(async () => assert.ok(await p.evaluate("!document.getElementById('results-empty').hidden")));
                const none = await p.evaluate(snapshot);
                try { checkHidden(none, where + ' no matches'); } catch (e) { failures.push(e); }
                assert.equal(none.empty, true, `${where}: no matches is not the home's old lists`);
                // Clear restores each wrapper and the original recent list; the hero and stats never disappeared.
                await p.evaluate(type(''));
                await h.eventually(async () => assert.equal(await p.evaluate('document.getElementById("results").hidden'), true));
                const clear = await p.evaluate(snapshot);
                assert.ok(Object.values(clear.blocks).every(b => b.exists && !b.hidden && b.display !== 'none' && b.height > 0),
                    `${where}: clearing restores every list and fold`);
                assert.ok(!clear.results && clear.recent && clear.hero && clear.stats && !clear.wide, `${where}: home is back`);
                console.log(where, 'cleared: all lists restored');
            } finally { await p.close(); }
        }
        assert.notEqual(themes.vibe, themes.cloud, 'both themes really painted');
        if (failures.length) throw new AggregateError(failures, `${failures.length} matching/empty cases left old home lists visible`);
        console.log('home-search-hides-lists: 4 cells, matching/empty/clear ok');
    } finally {
        if (b) await b.close();
        srv.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
