'use strict';
// The traceroute page shows one row a place (the server, then each OpenVibe node): how many hops and whether it
// reached the target, or why a place has no answer; then the server's route and each node's own route, named, with
// the line that a node's route starts at the first public router.
// In real Chrome at 390 (dark) and 1280 (light), against a stubbed run API: no sideways scroll.
// OV_SHOTS=<dir> keeps a picture of each.
//   node apps/gateway/test/trace-places-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const shared = require('openvibe-shared/serve');
const { renderTool } = require('../server/seo/render');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

const hop = (n, ip, ms, host = null) => ({ hop: n, ip, host, asn: ip ? 'AS1299' : null, loss: ip ? 0 : 100, sent: 3, last: ms, avg: ms, best: ms, worst: ms, stdev: ip ? 0.2 : null });
const server = [hop(1, '10.0.0.1', 0.4), hop(2, '62.115.1.1', 2.1, 'hls-b1-link.ip.twelve99.net'), hop(3, '93.184.216.34', 4.2, 'example.net')];
const places = [
    { place: 'Hillsboro, Oregon', on: 'server', ok: true, ip: '93.184.216.34', reached: true, probes: 3, hops: server },
    { place: 'Seattle area', on: 'node', ok: true, ip: '93.184.216.34', reached: true, probes: 3, hops: [hop(1, '62.115.9.9', 8.5), hop(2, null, null), hop(3, '93.184.216.34', 12.3)] },
    { place: 'Amsterdam', on: 'node', ok: false, error: 'This place could not run the check' },
];
const data = { target: 'example.com', ip: '93.184.216.34', family: 4, reached: true, probes: 3, hops: server, places };

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('trace-places-chrome requires Chrome');
        console.log('trace-places-chrome: skipped (no Chrome)');
        return;
    }
    const app = express();
    app.get('/', (_q, res) => res.type('html').send(renderTool(path.join(__dirname, '..', 'public', 'net.html'), 'traceroute', 'traceroute.openvibe.tools', { q: 'example.com' })));
    app.get('/api/v1/tools/traceroute/schema', (_q, res) => res.sendStatus(404));
    app.post('/api/v1/tools/traceroute/run', (_q, res) => res.json({ state: 'succeeded', result: { data } }));
    app.use('/shared', shared.handler());
    app.use(express.static(path.join(__dirname, '..', 'public')));
    const srv = await new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    const b = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tools-trace-places-')) });
    const shots = process.env.OV_SHOTS || '';
    try {
        for (const [width, theme] of [[390, 'dark'], [1280, 'light']]) {
            const where = `${width}px ${theme}`;
            const p = await h.openPage(b, await b.newContext(), { width, height: width < 700 ? 844 : 900, block: ['https://*'] });
            try {
                await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
                // The look follows the device (ov_display auto), so the light run is light.
                await p.goto(`http://127.0.0.1:${srv.address().port}/`, { maxMs: 8000 });
                await p.evaluate(`localStorage.setItem('ov_display', JSON.stringify({ scheme: 'auto' }))`);
                await p.goto(`http://127.0.0.1:${srv.address().port}/?q=example.com`, { quietMs: 400, maxMs: 20000 });
                const table = "document.querySelector('.ovk-tool-out [aria-label=\\'From each place\\'] table')";
                await h.eventually(async () => {
                    if (!await p.evaluate(`!!(${table})`)) await p.evaluate("document.getElementById('btn-go') && document.getElementById('btn-go').click()");
                    assert.ok(await p.evaluate(`!!(${table})`), `${where}: the places table shows`);
                }, { timeout: 15000, every: 500 });
                const s = await p.evaluate(`({ rows: [...(${table}).querySelectorAll('tbody tr')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim()),
                    captions: [...document.querySelectorAll('.ovk-tool-out caption')].map((c) => c.textContent.trim()),
                    node: [...document.querySelectorAll('.ovk-tool-out table')].find((t) => /Seattle/.test(t.caption ? t.caption.textContent : ''))?.innerText.replace(/\\s+/g, ' ') || '',
                    text: document.querySelector('.ovk-tool-out').innerText, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    light: getComputedStyle(document.body).backgroundColor })`);
                assert.strictEqual(s.rows.length, 3, `${where}: one row a place (${JSON.stringify(s.rows)})`);
                assert.match(s.rows[0], /Hillsboro, Oregon.*3.*yes/); assert.match(s.rows[1], /Seattle area · OpenVibe node.*3.*yes/, `${where}: hops and reached of each place`);
                assert.match(s.rows[2], /could not run the check/, `${where}: a place without an answer says why`);
                assert.deepEqual(s.captions, ['Route from Hillsboro, Oregon', 'Route from Seattle area · OpenVibe node'], `${where}: the server's route, then each node's (${JSON.stringify(s.captions)})`);
                assert.match(s.node, /62\.115\.9\.9.*no reply.*93\.184\.216\.34/, `${where}: the node's own hops`);
                assert.match(s.text, /starts at the first public router/, `${where}: says the home is left out`);
                assert.strictEqual(s.wide, false, `${where}: no sideways scroll`);
                const [r, g, bl] = (s.light.match(/\d+/g) || []).map(Number);
                assert.ok(theme === 'light' ? r + g + bl > 450 : r + g + bl < 300, `${where}: the page is ${theme} (${s.light})`);
                if (shots) {
                    fs.mkdirSync(shots, { recursive: true });
                    const box = await p.evaluate("(() => { const a = document.querySelector('.ovk-answer').getBoundingClientRect(); return { x: a.left, y: a.top + scrollY, width: a.width, height: Math.min(a.height, 2200) }; })()");
                    const shot = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: true, clip: { ...box, scale: 1 } });
                    fs.writeFileSync(path.join(shots, `trace-places-${width}.jpg`), Buffer.from(shot.data, 'base64'));
                }
                console.log(`trace-places-chrome ${where}: ok`);
            } finally { await p.close(); }
        }
    } finally {
        await b.close();
        srv.close();
    }
    console.log('trace-places-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
