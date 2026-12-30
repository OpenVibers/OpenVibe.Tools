'use strict';
// The home draws what is far below the first screen when the reader gets near it (server/pages/site.js FOLD_HEAD,
// openvibe-shared docs/fold.md). The served HTML is whole: <main> is the fold's root for / only, the usage lists, the good
// places to start, the most opened and the categories are its blocks, and nothing in the hero is one; no other page
// loads the fold. In real Chrome at 390 (touch), 768 and 1280: what is on the first screen is open and what is far below is
// folded; a hard swipe to the bottom never shows a folded block; the page shifts no more than the same page unfolded as it
// loads, never scrolls sideways, keeps the blocks' places for the next visit, and is not folded on a reload or on a visit
// to an #anchor; a jump to an #anchor inside a folded block opens it; a search still hides the blocks for its results.
//   node test/home-fold-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const shared = require('openvibe-shared/serve');
const site = require('../server/pages/site');
const registry = require('../server/registry');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

// What costs on a phone (measured 12-30 on openvibe.tools, the PR): the usage lists (one block since the PR after #698), the
// examples and the categories. The parts under the categories cost nothing measurable and are not blocks.
const BLOCKS = ['live', 'lists', 'start', 'jobs'];

// Usage shaped like openvibe.tools' (four ranked lists, the newest tools, six most opened), so every block is there.
const tools = registry.get().tools.filter((t) => t.status !== 'unavailable');
const ranked = (from) => tools.slice(from, from + 6).map((t, i) => ({ id: t.id, name: t.name, url: t.url, icon: t.icon, description: t.tagline, uses: 900 - 37 * i, increase: 40 - 3 * i }));
const activity = { available: true, uses_today: 1607, hour: ranked(3), popular: ranked(10), week: ranked(20), newest: ranked(40).map((t) => ({ ...t, added_at: '2026-12-29' })) };
const top = tools.slice(0, 6).map((t, i) => ({ tool: t.id, opens: 400 - 50 * i }));
// What shipped, with its rows printed, as on openvibe.tools once Network's changelog has answered (openvibe-shared
// shipped-ssr's snapshot; a test process never asks the network, so it is given here).
const ssr = require('openvibe-shared/shipped-ssr');
const SHIPPED = Array.from({ length: 5 }, (_, i) => ({ service: 'tools', subject: `A change people see, number ${i}`, kind: 'better', deployed_at: new Date(Date.UTC(2026, 11, 29, 12 - i)).toISOString(), sha: `5ca1ab1e${i}` }));

const STATE = `(() => {
    const blocks = [...document.querySelectorAll('[data-ov-fold-root] [data-ov-fold]')].map((b) => {
        const r = b.getBoundingClientRect();
        return { name: b.dataset.ovFold, open: !document.documentElement.hasAttribute('data-ov-folding') || b.hasAttribute('data-ov-open'),
            top: r.top, bottom: r.bottom, shown: [...b.children].some((c) => getComputedStyle(c).display !== 'none') };
    });
    return { folding: document.documentElement.hasAttribute('data-ov-folding'), blocks, vh: innerHeight, y: scrollY,
        cls: Math.round(window.__cls * 1000) / 1000, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        kept: (() => { try { return JSON.parse(localStorage.getItem('ov_fold') || '{}')['/'] || null; } catch { return null; } })() };
})()`;
const WATCH = `(() => { window.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); })()`;
// Every frame of a swipe: a folded block that is on the screen.
const SAMPLE = `(() => { window.__seen = []; window.__frames = 0; window.__sampling = true;
    const tick = () => { if (!window.__sampling) return; window.__frames++;
        for (const b of document.querySelectorAll('[data-ov-fold]:not([data-ov-open])')) { const r = b.getBoundingClientRect(); if (r.height && r.top < innerHeight && r.bottom > 0) window.__seen.push(b.dataset.ovFold + '@' + Math.round(scrollY)); }
        requestAnimationFrame(tick); };
    requestAnimationFrame(tick); })()`;
// In how many frames of a swipe a folded block was on the screen (several blocks in one frame are one).
const framesWith = (swipe) => new Set(swipe.seen.map((x) => x.split('@')[1])).size;

(async () => {
    await ssr.refresh('tools', { fetch: async () => ({ ok: true, json: async () => ({ entries: SHIPPED }) }) });
    const html = site.pageIndex(top, activity);
    const other = site.pageAll();

    // The served HTML: <main> is the root for / only, each block once, none in the hero, and all of it there.
    assert.strictEqual((html.match(/data-ov-fold-root="\/"/g) || []).length, 1, 'one fold root');
    assert.ok(html.includes('<main class="wrap" data-ov-fold-root="/">'), '<main> is the fold root, for / only');
    for (const name of BLOCKS) assert.strictEqual((html.match(new RegExp(`<[a-z]+ [^<>]*data-ov-fold="${name}"`, 'g')) || []).length, 1, `${name} is a block once`);
    const hero = html.slice(html.indexOf('<main'), html.indexOf('data-ov-fold="live"'));
    assert.ok(hero.includes('id="demo-text"') && hero.includes('action="/ask-tool"') && !/data-ov-fold=/.test(hero), 'nothing in the hero, the demo or the forms is folded');
    for (const text of ['Tools people use', 'This hour', 'This week', 'Good places to start', 'Tools by category', 'Merge PDF', 'Use any tool from code', 'Better with an account', 'Do I need an account?', 'The rest of OpenVibe']) {
        assert.ok(html.includes(text), `"${text}" is in the HTML`);
    }
    // The search hides the home's own sections for its results (public/js/site.js: main > section): the blocks stay those
    // sections, not a wrapper around them.
    for (const name of ['live', 'lists', 'start']) assert.ok(new RegExp(`<main [^>]*>[\\s\\S]*\\n<section [^<>]*data-ov-fold="${name}"`).test(html), `${name} is still one of <main>'s sections`);
    const line = /<script src="\/shared\/ov-fold-first\.js\?v=[0-9a-f]+"><\/script>/.exec(html);
    assert.ok(line, 'the home loads the shared fold');
    assert.strictEqual((html.match(/ov-fold-first\.js/g) || []).length, 1, 'the home loads the shared fold once');
    const headEnd = html.indexOf('</head>');
    const after = html.slice(html.indexOf(line[0]) + line[0].length, headEnd);
    assert.ok(html.indexOf(line[0]) > html.lastIndexOf('rel="stylesheet"', headEnd) && html.indexOf(line[0]) > html.lastIndexOf('<style>', headEnd) && html.indexOf(line[0]) < headEnd
        && !/rel="stylesheet"|<style>|<script [^>]*src="(?![^"]*"[^>]* defer)/.test(after), 'the head line comes after every stylesheet in <head>, not deferred, and nothing after it in <head> blocks');
    assert.ok(!/ov-fold-first\.js|data-ov-fold-root="\/"|data-ov-fold="(?!ov-)/.test(other), 'another page does not load the fold');
    for (const name of ['dev', 'shipped', 'acct', 'faq', 'net']) assert.ok(!html.includes(`data-ov-fold="${name}"`), `${name}, under the categories, is not a block`);
    // The shared strip marks itself a block when it has rows; in <main>, the home's root, it would be one.
    assert.ok(html.includes('A change people see, number 0'), 'what shipped is printed with its rows');
    assert.ok(!html.includes('data-ov-fold="ov-shipped"'), 'what shipped, under the categories, is not a block either');

    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('home-fold-chrome requires Chrome');
        console.log('home-fold-chrome: skipped (no Chrome)');
        return;
    }
    const serve = (page) => {
        const app = express();
        app.get('/', (_q, res) => res.type('html').send(page));
        app.use('/shared', shared.handler());
        app.use(express.static(path.join(__dirname, '..', 'public')));
        app.use(site.createSiteRouter());   // the catalog the search reads
        return new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    };
    const folded = await serve(html), unfolded = await serve(html.replace(line[0], ''));
    const url = (s, rest = '') => `http://127.0.0.1:${s.address().port}/${rest}`;
    const b = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tools-fold-')) });
    try {
        let farFolded = 0;
        for (const width of [390, 768, 1280]) {
            const where = `${width}px`, height = width < 700 ? 844 : 900;
            const tab = async () => {
                const t = await h.openPage(b, await b.newContext(), { width, height, block: ['https://*'] });
                await t.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
                return t;
            };
            // One visit: load, then a hard swipe to the bottom at 6000 px/s (headless Chrome scrolls no synthesized touch;
            // the part reads the scroll's speed whatever moves it).
            const visit = async (p, to, swipeToo = true) => {
                await p.goto(to, { quietMs: 300, maxMs: 20000 });
                const loaded = await p.evaluate(STATE);
                if (!swipeToo) return { loaded };
                await p.evaluate(SAMPLE);
                const total = await p.evaluate('document.documentElement.scrollHeight');
                await p.send('Input.synthesizeScrollGesture', { x: Math.round(width / 2), y: Math.round(height * 0.7), yDistance: -total, speed: 6000 }, 30000);
                await p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
                const swipe = await p.evaluate('(() => { window.__sampling = false; return { seen: window.__seen, frames: window.__frames, y: scrollY }; })()');
                return { loaded, swipe, after: await p.evaluate(STATE) };
            };
            const p = await tab();
            try {
                const { loaded: s, swipe, after: end } = await visit(p, url(folded));
                assert.strictEqual(s.folding, true, `${where}: a fresh visit folds`);
                for (const x of s.blocks) {
                    if (x.top < s.vh && x.bottom > 0) assert.ok(x.open && x.shown, `${where}: ${x.name} is on the first screen and open`);
                    if (x.top > s.vh * 2.2) { farFolded++; assert.ok(!x.open && !x.shown, `${where}: ${x.name}, far below the first screen, is folded (top ${Math.round(x.top)})`); }
                }
                assert.strictEqual(s.wide, false, `${where}: no sideways scroll`);
                assert.ok(swipe.frames >= 5 && swipe.y > 1000, `${where}: the swipe ran (${swipe.frames} frames, at ${swipe.y})`);
                // Two frames at most, as on OpenVibe.Network and OpenVibe.Wiki: a machine at twice its load may draw one.
                assert.ok(framesWith(swipe) <= 2, `${where}: a hard swipe never shows a folded block: ${swipe.seen}`);
                assert.ok(end.blocks.every((x) => x.open && x.shown), `${where}: every block passed is open`);
                assert.strictEqual(end.wide, false, `${where}: no sideways scroll once open`);

                // The same visit unfolded: the folded page shifts no more as it loads.
                const q = await tab();
                let plain;
                try { plain = await visit(q, url(unfolded), false); } finally { await q.close(); }
                assert.strictEqual(plain.loaded.folding, false);
                assert.ok(s.cls <= plain.loaded.cls + 0.005, `${where}: layout shift at the load ${s.cls} folded, ${plain.loaded.cls} unfolded`);

                // Leaving keeps each block's place at this width, and the next visit takes it.
                const { loaded: next, swipe: swipe2 } = await visit(p, url(folded));
                const kept = (next.kept || {})[`w${width}`] || {};
                assert.ok(next.folding && Object.keys(kept).length >= 3, `${where}: the blocks' places are kept for the next visit (${Object.keys(kept)})`);
                for (const x of next.blocks.filter((y) => !y.open && kept[y.name])) assert.ok(Math.abs(x.bottom - x.top - kept[x.name][0]) <= 1, `${where}: folded again, ${x.name} takes the place it took open (${Math.round(x.bottom - x.top)}, ${kept[x.name][0]})`);
                assert.ok(framesWith(swipe2) <= 2, `${where}: the next visit's hard swipe shows no folded block either: ${swipe2.seen}`);

                // The ways in that open everything are the head's and Shared's, the same at any width: checked on a phone.
                if (width !== 390) { console.log(`home-fold-chrome ${where}: ok (folded at load: ${s.blocks.filter((x) => !x.open).map((x) => x.name).join(', ') || 'none'}; swipe ${swipe.frames} frames, ${framesWith(swipe)} with a folded block in view; shift at load ${s.cls} vs ${plain.loaded.cls})`); continue; }
                // A jump to an #anchor inside a folded block opens it and goes there.
                await p.goto(url(folded), { quietMs: 300, maxMs: 20000 });
                assert.ok((await p.evaluate(STATE)).blocks.some((x) => x.name === 'jobs' && !x.open), `${where}: the categories start folded`);
                await p.evaluate("location.hash = '#job-img-h'");
                await h.eventually(async () => {
                    const st = await p.evaluate(STATE), jobs = st.blocks.find((x) => x.name === 'jobs');
                    const r = await p.evaluate("(() => { const r = document.getElementById('job-img-h').getBoundingClientRect(); return { top: r.top, height: r.height }; })()");
                    assert.ok(jobs.open && jobs.shown && r.height > 0 && r.top >= -1 && r.top < st.vh, `${where}: #job-img-h opens the categories and shows that one (${JSON.stringify(r)})`);
                }, { timeout: 4000 });
                // A search hides the blocks that are sections of <main> for its results, folded or open, and brings them back.
                await p.goto(url(folded), { quietMs: 300, maxMs: 20000 });
                const hidden = `[...document.querySelectorAll('main > section[data-ov-fold]')].filter((s) => s.hidden).length`;
                await p.evaluate(`(() => { const q = document.getElementById('q'); q.value = 'pdf'; q.dispatchEvent(new Event('input')); })()`);
                await h.eventually(async () => assert.ok(await p.evaluate(hidden) >= 3, `${where}: a search hides the home's sections`), { timeout: 4000 });
                await p.evaluate(`(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);
                await h.eventually(async () => assert.strictEqual(await p.evaluate(hidden), 0, `${where}: clearing it shows them again`), { timeout: 4000 });

                // What shipped sits in a fold of its own, closed on a phone: opened on a fresh visit, its rows are there in
                // the first frame it takes a place in (folded, it was an empty 590 px place for a frame, then 300 px).
                await p.goto(url(folded), { quietMs: 300, maxMs: 20000 });
                await p.evaluate("document.getElementById('fold-shipped').scrollIntoView({ block: 'start' })");
                await p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
                const label = await p.evaluate("(() => { const r = document.querySelector('label[for=fold-shipped-open]').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()");
                await p.evaluate(`(() => { window.__strip = []; const tick = () => { const s = document.querySelector('#fold-shipped .ov-shipped-home'), l = s.querySelector('[data-ov-shipped=list]');
                    window.__strip.push({ place: Math.round(s.getBoundingClientRect().height), rows: Math.round(l.getBoundingClientRect().height) }); if (window.__strip.length < 12) requestAnimationFrame(tick); }; requestAnimationFrame(tick); })()`);
                for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: label.x, y: label.y, button: 'left', clickCount: 1 });
                await h.eventually(async () => assert.strictEqual(await p.evaluate('window.__strip.length'), 12), { timeout: 4000 });
                const strip = (await p.evaluate('window.__strip')).filter((f) => f.place > 0);
                assert.ok(strip.length && strip.every((f) => f.rows > 0 && f.place === strip[strip.length - 1].place), `${where}: what shipped, opened, shows its rows at once and stays where it is: ${JSON.stringify(strip)}`);

                // A reload, and a visit to an #anchor, are not folded.
                await p.send('Page.reload');
                await h.eventually(async () => assert.strictEqual(await p.evaluate('document.readyState'), 'complete'), { timeout: 15000 });
                const again = await p.evaluate(STATE);
                assert.ok(!again.folding && again.blocks.every((x) => x.shown), `${where}: a reload is not folded`);
                const a = await tab();
                try {
                    await a.goto(url(folded, '#job-img'), { quietMs: 300, maxMs: 20000 });
                    assert.ok((await a.evaluate(STATE)).blocks.every((x) => x.shown), `${where}: a visit to /#job-img is not folded`);
                } finally { await a.close(); }
                console.log(`home-fold-chrome ${where}: ok (folded at load: ${s.blocks.filter((x) => !x.open).map((x) => x.name).join(', ') || 'none'}; swipe ${swipe.frames} frames, ${framesWith(swipe)} with a folded block in view; shift at load ${s.cls} vs ${plain.loaded.cls})`);
            } finally { await p.close(); }
        }
        // Four blocks since the usage lists are one (12-30): the examples and the categories at 390 and 768, the categories at 1280.
        assert.ok(farFolded >= 4, `blocks far below the first screen were checked folded (${farFolded})`);
    } finally {
        await b.close();
        folded.close(); unfolded.close();
    }
    console.log('home-fold-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
