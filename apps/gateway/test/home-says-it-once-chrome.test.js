'use strict';
// The home says everything once (12-30). In real Chrome at 390 px (touch, dark) and 1280 px (light):
//   - one box: the hero's search is the "Ask Vibe which tool" box too. Words that match tools show them under it and Enter
//     goes to the first; a sentence no tool's words match goes to /ask-tool, which opens the one clear tool or the search;
//   - the categories sit side by side where there is room and hold their best few, so the home is about as long on a
//     computer as on a phone (it was 19 650 px at 1280 against 6 600 at 390);
//   - the demo's answers sit right under their names on a phone (each name's 44 px target took the room above its answer);
//   - no sideways scroll.
//   node apps/gateway/test/home-says-it-once-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const shared = require('openvibe-shared/serve');
// The home rendering can warm a remote terms dictionary; this search fixture needs no dictionary.
process.env.OV_NETWORK_URL = 'about:blank';
const site = require('../server/pages/site');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

const READ = `(() => {
    const rows = [...document.querySelectorAll('.promo-out > div')].map((d) => Math.round(d.getBoundingClientRect().height));
    // Each demo name is a 44 px target: the points 20 px above and below its middle still hit it (the demo in the middle of
    // the screen, clear of the phone's bottom bar).
    document.querySelector('.promo').scrollIntoView({ block: 'center' });
    const targets = [...document.querySelectorAll('.promo-out dt a')].map((a) => { const r = a.getBoundingClientRect(), x = r.left + Math.min(10, r.width / 2), y = r.top + r.height / 2;
        return [-20, 20].every((d) => { const e = document.elementFromPoint(x, y + d); return !!e && e.closest('a') === a; }); });
    const jobs = [...document.querySelectorAll('.jobs .job')].map((s) => Math.round(s.getBoundingClientRect().top));
    return { height: document.documentElement.scrollHeight, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        rows, targets, sideBySide: jobs.filter((t) => t === jobs[0]).length, forms: [...document.querySelectorAll('main form')].map((f) => f.getAttribute('action')),
        bg: getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim() };
})()`;
const type = (words) => `(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(words)}; q.dispatchEvent(new Event('input')); })()`;

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('home-says-it-once-chrome requires Chrome');
        console.log('home-says-it-once-chrome: skipped (no Chrome)');
        return;
    }
    const html = site.pageIndex();
    const app = express();
    app.get('/', (_q, res) => res.type('html').send(html));
    app.use('/shared', shared.handler());
    app.use(express.static(path.join(__dirname, '..', 'public')));
    app.use(site.createSiteRouter());   // the catalog the search reads, /ask-tool and /search
    const srv = await new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const b = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tools-once-')), args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    const seen = {};
    try {
        for (const [width, theme] of [[390, 'vibe'], [1280, 'cloud']]) {
            const where = `${width}px ${theme}`;
            const p = await h.openPage(b, await b.newContext(), { width, height: width < 700 ? 844 : 900, block: ['https://*'] });
            try {
                await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('ov_theme', ${JSON.stringify(JSON.stringify({ id: theme }))}); } catch (e) {}` });
                await p.goto(base + '/', { quietMs: 300, maxMs: 20000 });
                // A reload is not folded (the home's fold, #697): the whole page is measured as it is drawn.
                await p.send('Page.reload');
                await h.eventually(async () => assert.strictEqual(await p.evaluate('document.readyState'), 'complete'), { timeout: 15000 });
                await p.evaluate('new Promise((r) => setTimeout(r, 400))');
                const s = seen[width] = await p.evaluate(READ);
                assert.deepStrictEqual(s.forms, ['/ask-tool'], `${where}: one box in the page, and it asks which tool`);
                assert.strictEqual(s.wide, false, `${where}: no sideways scroll`);
                assert.strictEqual(s.rows.length, 3, `${where}: the demo answers three ways`);
                if (width < 700) assert.ok(s.targets.every(Boolean), `${where}: on touch each demo name is a 44 px target (${s.targets})`);
                if (width > 1000) assert.ok(s.sideBySide >= 3, `${where}: the categories sit side by side (${s.sideBySide} in the first row)`);

                // Words that match tools: they show under the box, and Enter goes to the first.
                await p.evaluate(type('pdf'));
                await h.eventually(async () => assert.ok(await p.evaluate("!document.getElementById('results').hidden && !!document.querySelector('#results-grid a')"), `${where}: tools show under the box`), { timeout: 5000 });
                await p.evaluate("document.getElementById('q').form.requestSubmit()");
                assert.ok(await p.evaluate("location.pathname === '/' && document.activeElement === document.querySelector('#results-grid a')"), `${where}: Enter goes to the first tool shown`);
                // Same trimmed words: the new input event and Enter share a task, inside the 90 ms debounce.
                // The pending redraw must not replace the settled link just focused by the submit handler.
                await p.evaluate(`(() => {
                    const q = document.getElementById('q');
                    window.pdfFirst = document.querySelector('#results-grid a');
                    q.focus();
                    q.value = 'pdf ';
                    q.dispatchEvent(new Event('input'));
                    q.form.requestSubmit();
                })()`);
                assert.ok(await p.evaluate('document.activeElement === window.pdfFirst'), `${where}: Enter with a pending same query focuses the existing card`);
                await p.evaluate('new Promise((r) => setTimeout(r, 180))');
                assert.ok(await p.evaluate('document.activeElement === window.pdfFirst && document.querySelector("#results-grid a") === window.pdfFirst'), `${where}: pending same query keeps the focused card after the debounce`);
                // A distinct query still runs its debounce. A subsequent Enter on the settled set focuses that set.
                await p.evaluate(type('image'));
                await h.eventually(async () => assert.ok(await p.evaluate('new URL(location.href).searchParams.get("q") === "image" && document.querySelector("#results-grid a") && document.querySelector("#results-grid a") !== window.pdfFirst'), `${where}: a distinct query redraws its results`), { timeout: 5000 });
                await p.evaluate("document.getElementById('q').focus()");
                await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
                await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
                await h.eventually(async () => assert.ok(await p.evaluate('document.activeElement === document.querySelector("#results-grid a")'), `${where}: actual Enter focuses the distinct settled result`), { timeout: 2000 });
                // A sentence no tool's words match: Enter asks /ask-tool, which answers with the search here.
                await p.evaluate(type('zzqx please'));
                await h.eventually(async () => assert.ok(await p.evaluate("!document.getElementById('results-empty').hidden"), `${where}: no tool has those words`), { timeout: 5000 });
                await p.evaluate("document.getElementById('q').form.requestSubmit()");
                await h.eventually(async () => assert.strictEqual(await p.evaluate('location.pathname + location.search'), '/search?q=zzqx', `${where}: the sentence went to /ask-tool`), { timeout: 8000 });
                console.log(`home-says-it-once-chrome ${where}: ok (height ${s.height}, demo rows ${s.rows}, ${s.sideBySide} categories in a row)`);
            } finally { await p.close(); }
        }
        assert.notStrictEqual(seen[390].bg, seen[1280].bg, 'the two visits were in two themes');
        // Three times as long before (19 650 px at 1280, 6 600 at 390); now about as long, at most a quarter longer.
        assert.ok(seen[1280].height <= seen[390].height * 1.25, `the home is about as long on a computer as on a phone (${seen[1280].height} at 1280, ${seen[390].height} at 390)`);
        seen[390].rows.forEach((r, i) => assert.ok(r <= seen[1280].rows[i] + 2, `on a phone the demo's answer ${i + 1} sits under its name (${r} px, ${seen[1280].rows[i]} px at 1280)`));
    } finally {
        await b.close();
        srv.close();
    }
    console.log('home-says-it-once-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
