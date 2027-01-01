'use strict';
// Every page of the text and graphics tools fits a phone (12-29: Badge was 498 px wide on a 390 px screen, Thumbnail 493,
// the text hub 722 and the logo hub 553: a grid column of 1fr takes its widest control's width, and a banner set to one
// column still had wrap on). In real Chrome with each page's own markup and styles, scripts off, at 360 and 390 px.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) { console.log('phone-width-chrome: skipped'); process.exit(0); }

const pub = path.join(__dirname, '..', 'public');
const pages = fs.readdirSync(pub).filter((f) => f.endsWith('.html')).sort();
const server = http.createServer((req, res) => {
    const f = path.join(pub, path.normalize(req.url.split('?')[0]));
    if (!f.startsWith(pub) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f.endsWith('.css') ? 'text/css' : f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
    // The ICE page's words are written in by the text server (server/ice.js): measure the page it sends.
    res.end(f.endsWith('ice.html') ? require('../server/ice').fill(fs.readFileSync(f, 'utf8')) : fs.readFileSync(f));
});
const WIDE = `(() => { const de = document.documentElement; if (de.scrollWidth <= de.clientWidth + 1) return null;
  const e = [...document.body.querySelectorAll('*')].find((x) => x.getBoundingClientRect().right > de.clientWidth + 2 && x.parentElement.getBoundingClientRect().right <= de.clientWidth + 2);
  return de.scrollWidth + ' px, ' + (e ? e.tagName + '.' + e.className : '?'); })()`;

(async () => {
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-tools-phone-'));
    const browser = await h.launch({ tmpDir });
    const wide = [];
    try {
        assert.ok(pages.length > 20, 'the pages are here');
        for (const width of [360, 390]) {
            const page = await h.openPage(browser, await browser.newContext(), { width, height: 800, js: false, block: ['https://*'] });
            for (const f of pages) {
                await page.goto(`http://127.0.0.1:${server.address().port}/${f}`, { maxMs: 8000, quietMs: 50 });
                // The page's script fills the character table and tool-frame.js takes it out of its scrolling box into the answer's
                // place (436 px wide on 12-29): the same here.
                if (f === 'unicode.html') await page.evaluate(`(() => { const t = document.querySelector('.char-table'), out = document.createElement('div'); out.className = 'ovk-tool-out ovk-tool-out--live';
                    t.closest('.tool-section').replaceWith(out); out.append(t); t.tBodies[0].innerHTML = '<tr><td>12</td><td class="char-display">é</td><td class="char-mono">U+1F9D1</td><td class="char-mono">0x1F9D1</td><td>F0 9F A7 91</td><td>Latin Extended Additional</td></tr>'; })()`);
                const v = await page.evaluate(WIDE);
                if (v) wide.push(`${f} at ${width}: ${v}`);
            }
            await page.close();
        }
    } finally { await browser.close(); server.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); }
    assert.deepStrictEqual(wide, [], 'no page is wider than the phone');
    console.log(`phone-width-chrome: ${pages.length} pages fit 360 and 390 px`);
})().catch((e) => { console.error(e); process.exit(1); });
