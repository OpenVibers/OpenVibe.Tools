'use strict';
// The XML minifier (public/js/dev-engine.js, shared by dev.html and the run API) against a real browser's DOMParser,
// which dev.html used before the engine was shared. test/fixtures/xml-samples.json holds 52 samples, good and broken,
// each with the verdict Chrome's DOMParser gave (ok: it parsed without a parsererror):
//   • the API's engine accepts exactly the samples the browser accepted, and refuses the others with a reason;
//   • in real Chrome: DOMParser still gives the recorded verdict, the engine run in the page agrees with it, and
//     what the engine makes of a good sample parses again with the same elements and the same text.
// dev-runtime.test.js runs the page's own P.xmlminify over the same samples.
//   node test/xml-domparser-chrome.test.js            (--record writes Chrome's verdicts into the samples)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ENGINES } = require('../server/dev/engines');
let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }

const FIXTURE = path.join(__dirname, 'fixtures', 'xml-samples.json');
const SAMPLES = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const RECORD = process.argv.includes('--record');
const show = (xml) => JSON.stringify(xml.length > 60 ? xml.slice(0, 60) + '…' : xml);

// In the page: each sample through DOMParser and through the engine; a good output parsed again.
const IN_PAGE = `((samples) => {
    const parse = (s) => { const d = new DOMParser().parseFromString(s, 'application/xml'); return d.getElementsByTagName('parsererror').length ? null : d; };
    const shape = (d) => ({ names: [...d.getElementsByTagName('*')].map((e) => e.nodeName).join(' '), text: d.documentElement.textContent.replace(/\\s+/g, '') });
    return samples.map(({ xml }) => {
        const d = parse(xml); let out = null, error = null;
        try { out = DevEngine.xmlMinify(xml); } catch (e) { error = e.message; }
        const again = out === null ? null : parse(out);
        return { ok: !!d, engine: out !== null, error, same: !!(d && again) && JSON.stringify(shape(d)) === JSON.stringify(shape(again)) };
    });
})`;

(async () => {
    if (!RECORD) {
        assert.strictEqual(SAMPLES.length, 52, '52 samples');
        const good = SAMPLES.filter((x) => x.ok === true).length, broken = SAMPLES.filter((x) => x.ok === false).length;
        assert.ok(good >= 15 && broken >= 15 && good + broken === 52, `good and broken samples, each with the browser's verdict (${good} good, ${broken} broken)`);
        for (const { xml, ok } of SAMPLES) {
            let error = null;
            try { ENGINES.xmlminify({ text: xml }); } catch (e) { error = e.message; }
            assert.strictEqual(error === null, ok, `the API ${error === null ? 'accepts' : `refuses (${error})`} ${show(xml)}, which the browser ${ok ? 'accepts' : 'refuses'}`);
            if (error) assert.match(error, /^Line \d+: .|is never closed$|^No XML element found$/, `a refusal says where and why: ${error}`);
        }
    }

    if (process.env.OV_SKIP_BROWSER === '1' || !h || !h.findChrome()) {
        if (process.env.OV_REQUIRE_BROWSER === '1' || RECORD) throw new Error('xml-domparser-chrome requires Chrome');
        console.log('xml-domparser-chrome: the API agrees with the recorded verdicts of 52 samples; the live browser check skipped (no Chrome)');
        return;
    }
    const b = await h.launch({ tmpDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tools-xml-')) });
    let seen;
    try {
        const p = await h.openPage(b, await b.newContext(), { width: 1280, height: 900, block: ['https://*', 'http://*'] });
        try {
            await p.evaluate(`${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'dev-engine.js'), 'utf8')};0`);
            seen = await p.evaluate(`${IN_PAGE}(${JSON.stringify(SAMPLES)})`, 30000);
        } finally { await p.close(); }
    } finally { await b.close(); }

    if (RECORD) {
        fs.writeFileSync(FIXTURE, JSON.stringify(SAMPLES.map((x, i) => ({ xml: x.xml, ok: seen[i].ok })), null, 1) + '\n');
        console.log(`xml-domparser-chrome: recorded ${seen.filter((x) => x.ok).length} good and ${seen.filter((x) => !x.ok).length} broken`);
        return;
    }
    SAMPLES.forEach(({ xml, ok }, i) => {
        const s = seen[i];
        assert.strictEqual(s.ok, ok, `Chrome's DOMParser still ${ok ? 'accepts' : 'refuses'} ${show(xml)} (re-record with --record)`);
        assert.strictEqual(s.engine, s.ok, `in Chrome the engine ${s.engine ? 'accepts' : `refuses (${s.error})`} ${show(xml)}, DOMParser ${s.ok ? 'accepts' : 'refuses'} it`);
        if (s.ok) assert.ok(s.same, `the minified ${show(xml)} parses again with the same elements and text`);
    });
    console.log('xml-domparser-chrome: on 52 samples the API and the engine in Chrome accept and refuse what DOMParser does, and keep the text');
})().catch((e) => { console.error(e); process.exit(1); });
