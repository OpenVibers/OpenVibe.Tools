'use strict';
// The ping page shows one row a place (the server, then each OpenVibe node): average, loss and the address it
// reached, or why a place has no answer, and a line when the places reached different addresses.
// In real Chrome at 390 (dark) and 1280 (light), against a stubbed run API: no sideways scroll.
// OV_SHOTS=<dir> keeps a picture of each.
//   node apps/gateway/test/ping-places-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const shared = require('openvibe-shared/serve');
const { renderTool } = require('../server/seo/render');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

const attempts = (ms) => [{ seq: 1, ms, status: 'ok' }, { seq: 2, ms: ms + 3, status: 'ok' }, { seq: 3, ms: ms + 1, status: 'ok' }, { seq: 4, ms: ms + 2, status: 'ok' }];
const stats = (ms) => ({ min: ms, max: ms + 3, avg: ms + 2, loss: 0 });
const places = [
    { place: 'Hillsboro, Oregon', on: 'server', ok: true, ip: '93.184.216.34', results: attempts(4), stats: stats(4) },
    { place: 'Seattle area', on: 'node', ok: true, ip: '93.184.216.34', results: attempts(9), stats: stats(9) },
    { place: 'Amsterdam', on: 'node', ok: true, ip: '2606:2800:220:1:248:1893:25c8:1946', results: attempts(141), stats: { ...stats(141), loss: 25 } },
    { place: 'Denver', on: 'node', ok: false, error: 'This place went away before it answered' },
];
const data = { target: 'example.com', ip: '93.184.216.34', count: 4, results: places[0].results, stats: places[0].stats, places };

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('ping-places-chrome requires Chrome');
        console.log('ping-places-chrome: skipped (no Chrome)');
        return;
    }
    const app = express();
    app.get('/', (_q, res) => res.type('html').send(renderTool(path.join(__dirname, '..', 'public', 'net.html'), 'ping', 'ping.openvibe.tools', { q: 'example.com' })));
    app.get('/api/v1/tools/ping/schema', (_q, res) => res.sendStatus(404));
    app.post('/api/v1/tools/ping/run', (_q, res) => res.json({ state: 'succeeded', result: { data } }));
    app.use('/shared', shared.handler());
    app.use(express.static(path.join(__dirname, '..', 'public')));
    const srv = await new Promise((resolve, reject) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); s.once('error', reject); });
    const b = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tools-ping-places-')) });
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
                    text: document.querySelector('.ovk-tool-out').innerText, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth })`);
                assert.strictEqual(s.rows.length, 4, `${where}: one row a place (${JSON.stringify(s.rows)})`);
                assert.match(s.rows[0], /Hillsboro, Oregon.*6 ms.*0%/); assert.match(s.rows[2], /143 ms.*25%/, `${where}: time and loss of each place`); assert.match(s.rows[1], /Seattle area · OpenVibe node/);
                assert.match(s.rows[3], /went away before it answered/, `${where}: a place without an answer says why`);
                assert.match(s.text, /reached different addresses: 93\.184\.216\.34, 2606:2800/, `${where}: where they differ`);
                assert.strictEqual(s.wide, false, `${where}: no sideways scroll`);
                if (shots) {
                    fs.mkdirSync(shots, { recursive: true });
                    // The answer card, from its head to the line under the places.
                    const r = await p.evaluate("(() => { const a = document.querySelector('.ovk-answer').getBoundingClientRect(); return { x: a.left, y: a.top + scrollY, width: a.width, height: Math.min(a.height, 1400) }; })()");
                    const shot = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: true, clip: { ...r, scale: 1 } });
                    fs.writeFileSync(path.join(shots, `ping-places-${width}.jpg`), Buffer.from(shot.data, 'base64'));
                }
                console.log(`ping-places-chrome ${where}: ok`);
            } finally { await p.close(); }
        }
    } finally {
        await b.close();
        srv.close();
    }
    console.log('ping-places-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
