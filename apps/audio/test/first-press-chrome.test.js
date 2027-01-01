'use strict';
// The audio pages at the first press, in real Chrome against the real app (12-31 audit: the button did nothing
// without a file, and Merge's sample sent one file and failed "Merge takes 2 to 5 files").
//   • every audio page at 390 px (touch, dark): the button pressed with no file says "Choose a file first." and opens
//     the picker; the button is a 44 px target and nothing scrolls sideways;
//   • Merge with one file says it waits for one more and opens the picker; its sample brings two recordings and
//     the button joins them (1280 px, light);
//   • metadata points at the title before sending anything; distortion's sample comes back as a recording.
//   node apps/audio/test/first-press-chrome.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SPECS } = require('../server/descriptors');
const { startApp } = require('../../_shared/test/spawn');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

(async () => {
    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1') throw new Error('audio first-press-chrome requires Chrome');
        console.log('audio first-press-chrome: skipped (no Chrome)');
        return;
    }
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-audio-press-'));
    // The jobs are sent without a Network session here; enforce would refuse them 401.
    const app = await startApp('audio', { DATA_DIR: data, UPLOADS_DIR: path.join(data, 'uploads'), OUTPUT_DIR: path.join(data, 'output'), TOOLS_GUARD: 'report' });
    const b = await h.launch({ tmpDir: data, args: ['--host-resolver-rules=MAP *.openvibe.tools 127.0.0.1'] });
    /** Until the expression is true in the page (the harness's eventually retries only on a throw). */
    const until = (p, expr, timeout = 8000, every = 100) => h.eventually(async () => { if (!(await p.evaluate(expr))) throw new Error(`timed out waiting for ${expr}`); return true; }, { timeout, every });
    const open = async (id, width, theme) => {
        const p = await h.openPage(b, await b.newContext(), { width, height: width < 700 ? 844 : 900, block: ['https://*'] });
        // Plain http on a test host: the CSP's upgrade-insecure-requests would send every asset to https.
        await p.send('Page.setBypassCSP', { enabled: true });
        await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
        if (width < 700) await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        await p.goto(`http://${id}.openvibe.tools:${app.port}/`, { quietMs: 300, maxMs: 20000 });
        await until(p, "!!document.querySelector('.ov-upload__input')", 10000);
        // The picker's own file field: a press that opens it is counted, and no dialog is drawn.
        await p.evaluate("window.__opened = 0; document.querySelector('.ov-upload__input').addEventListener('click', (e) => { window.__opened++; e.preventDefault(); })");
        return p;
    };
    const said = (p) => p.evaluate("(document.querySelector('.ovk-tool-out') || {}).innerText || ''");
    const press = (p) => p.evaluate("document.getElementById('process-btn').click()");
    const waitFor = async (p, re, timeout = 30000) => {
        await h.eventually(async () => { if (!re.test(await said(p))) throw new Error('not yet'); }, { timeout, every: 200 }).catch(() => {});
        return said(p);
    };
    try {
        // ── Every page: the button with no file ──
        for (const s of SPECS) {
            const p = await open(s.id, 390, 'dark');
            try {
                const btn = await p.evaluate("(() => { const b = document.getElementById('process-btn'); const r = b.getBoundingClientRect(); return { disabled: b.disabled, h: Math.round(r.height) }; })()");
                assert.strictEqual(btn.disabled, false, `${s.id}: the button can be pressed before a file is chosen`);
                assert.ok(btn.h >= 44, `${s.id}: the button is a 44 px target on touch (${btn.h})`);
                await press(p);
                assert.strictEqual((await said(p)).trim(), 'Choose a file first.', `${s.id}: an empty press says what to do`);
                assert.strictEqual(await p.evaluate('window.__opened'), 1, `${s.id}: and opens the picker`);
                assert.strictEqual(await p.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), false, `${s.id}: no sideways scroll at 390`);
            } finally { await p.close(); }
        }
        console.log(`audio first-press-chrome: ${SPECS.length} pages say "Choose a file first." and open the picker`);

        // ── Merge with one file, then with its two samples ──
        let p = await open('merge', 390, 'dark');
        try {
            await p.evaluate(`(async () => { const blob = await (await fetch('/sample.mp3')).blob(); const dt = new DataTransfer(); dt.items.add(new File([blob], 'one.mp3', { type: 'audio/mpeg' }));
                document.querySelector('[data-ov-tool-upload]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
            await until(p, "document.querySelectorAll('.ov-upload__row').length === 1");
            await press(p);
            assert.strictEqual((await said(p)).trim(), 'Choose 1 more recording to join.', 'merge with one file: it waits for the second');
            assert.strictEqual(await p.evaluate('window.__opened'), 1, 'merge with one file: the picker opens');
            assert.strictEqual(await p.evaluate("document.querySelector('.ov-upload__progress, [data-ov-tool-upload-progress]').innerText.includes('failed')"), false, 'merge with one file: nothing was sent');
        } finally { await p.close(); }
        p = await open('merge', 1280, 'light');
        try {
            await p.evaluate("document.querySelector('[data-ovk-sample]').click()");
            await until(p, "document.querySelectorAll('.ov-upload__row').length === 2");
            await press(p);
            const text = await waitFor(p, /Your recording is ready|did not work/);
            assert.match(text, /Your recording is ready/, `merge: the two samples are joined (${text})`);
            assert.match(text, /Files joined\s*2/, 'merge: two files joined');
        } finally { await p.close(); }

        // ── Metadata points at the title; distortion's sample comes back ──
        p = await open('metadata', 390, 'dark');
        try {
            await p.evaluate("document.querySelector('[data-ovk-sample]').click()");
            await until(p, "!document.getElementById('options-panel').hidden");
            await press(p);
            assert.strictEqual((await said(p)).trim(), 'Type a title, an artist or another tag first.', 'metadata: it asks for a tag');
            assert.strictEqual(await p.evaluate('document.activeElement && document.activeElement.name'), 'title', 'metadata: and points at the title');
        } finally { await p.close(); }
        p = await open('distortion', 1280, 'light');
        try {
            await p.evaluate("document.querySelector('[data-ovk-sample]').click()");
            await until(p, "!document.getElementById('options-panel').hidden");
            await press(p);
            const text = await waitFor(p, /Your recording is ready|did not work/);
            assert.match(text, /Your recording is ready/, `distortion: the sample comes back distorted (${text})`);
        } finally { await p.close(); }
    } finally {
        await b.close();
        app.kill('SIGTERM');
        await app.exited;
        fs.rmSync(data, { recursive: true, force: true });
    }
    console.log('audio first-press-chrome: ok');
})().catch((e) => { console.error(e); process.exit(1); });
