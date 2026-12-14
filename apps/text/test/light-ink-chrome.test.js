'use strict';
// Coloured words and icons read on light themes (12-13, UI notes #954 #956 #957, Bright and Gruvbox Light: JSON's strings
// #86efac at 1.35:1, Slang's tags 1.0:1 to 1.6:1, Maps' "People have died in the outdoors" #ef4444 at 3.3:1; their colours
// were made for dark pages). In real Chrome with each page's own styles, for every built-in light theme of openvibe-shared:
// every coloured word at 4.5:1 or better and every coloured icon at 3:1 or better against its tint over the theme's page.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let h, themes;
try { h = require('openvibe-shared/browser-harness'); themes = require('openvibe-shared/builtin-themes').BUILTIN_THEMES; } catch { h = null; }
if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) { console.log('light-ink-chrome: skipped'); process.exit(0); }

const apps = path.join(__dirname, '..', '..');
const styles = (f) => [...fs.readFileSync(path.join(apps, f), 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const css = [styles('text/public/json.html'), styles('text/public/slang.html'), styles('text/public/ice.html'),
    fs.readFileSync(path.join(apps, 'maps/public/css/style.css'), 'utf8')].join('\n');
const maps = fs.readFileSync(path.join(apps, 'maps/public/css/style.css'), 'utf8');
const icons = [...maps.matchAll(/^\.result-type-icon\.([a-z]+) \{/gm)].map((m) => m[1]);
const words = [
    ...['key', 'str', 'num', 'bool', 'null'].map((k) => `<div class="json-output"><span class="json-${k} w">sample</span></div>`),
    ...['friendly', 'casual', 'vulgar', 'funny', 'affection', 'street'].map((k) => `<span class="slang-tag ${k} w">${k}</span>`),
    '<p class="disclaimer-final"><strong class="w">People have died in the outdoors.</strong></p>',
];
const marks = [...['blue', 'purple'].map((k) => `<div class="emergency-card"><span class="em-icon ${k} i">!</span></div>`),
    ...icons.map((k) => `<span class="result-type-icon ${k} i">!</span>`)];
// The theme goes on <html> inline, as openvibe-shared's theme loader applies it (the pages' own :root values are fallbacks).
const page = (vars) => `<!doctype html><html data-theme-mode="light" style="${vars}"><head><style>body{margin:0;background:var(--bg-primary)}${css}</style></head>
<body><main style="background:var(--bg-card)">${words.join('')}${marks.join('')}</main><canvas id="c" width="1" height="1"></canvas></body></html>`;
let current = '';
const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(current); });
const measure = `(() => {
  const g = document.getElementById('c').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3]));
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const Y = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  return [...document.querySelectorAll('.w, .i')].map((e) => {
    const layers = []; for (let n = e; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 0.999) break; } }
    let bg = [255, 255, 255]; for (const l of layers.reverse()) bg = over(l, bg);
    const fg = over(rgba(getComputedStyle(e).color), bg);
    const [a, b] = [Y(fg), Y(bg)].sort((x, y) => y - x);
    return [e.classList.contains('i') ? 'icon' : 'word', e.className, +((a + 0.05) / (b + 0.05)).toFixed(2)];
  });
})()`;

(async () => {
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-ink-'));
    const browser = await h.launch({ tmpDir: tmp });
    try {
        const p = await h.openPage(browser, await browser.newContext(), { width: 900, height: 900 });
        const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        const light = themes.filter((t) => { const v = (t.variables || {})['--bg-primary'] || ''; const m = /^#([0-9a-f]{6})$/i.exec(v); if (!m) return false; const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)); return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]) > 0.4; });
        assert.ok(light.length >= 5, `light themes to test: ${light.length}`);
        const low = []; let worstWord = 99, worstIcon = 99, n = 0;
        for (const t of light) {
            current = page(Object.entries(t.variables).map(([k, v]) => `${k}:${String(v).replace(/"/g, '&quot;')}`).join(';'));
            await p.goto(`http://127.0.0.1:${server.address().port}/${t.id}`, { maxMs: 6000 });
            for (const [kind, cls, r] of await p.evaluate(measure)) {
                n++;
                if (kind === 'word') worstWord = Math.min(worstWord, r); else worstIcon = Math.min(worstIcon, r);
                if (r < (kind === 'word' ? 4.5 : 3)) low.push(`${t.id} ${kind} ${cls} ${r}:1`);
            }
        }
        assert.deepStrictEqual(low, [], `under the line on a light theme:\n${low.slice(0, 30).join('\n')}`);
        console.log(`light-ink-chrome: ${n} words and icons on ${light.length} light themes; words ${worstWord}:1 or better, icons ${worstIcon}:1 or better`);
    } finally { await browser.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
