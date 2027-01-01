'use strict';
// ICE Alerts & Know Your Rights, by API and on its page (12-31: the page was page-only, "no api"). Its words live in
// server/ice.js: the text server writes them into public/ice.html, and the gateway's engine pool answers them. This checks:
//   • the page the text server sends (on its host and as /ice.html) has every part as before, in the page's markup,
//     and no mark is left; the file itself keeps no cards or lists of its own;
//   • POST /api/v1/tools/ice/run answers one section or all, with the page's notice; the example succeeds as it stands;
//     every word it answers is a word of the page; a section that is not one is a 422.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { SPECS } = require('../server/descriptors');
const ICE = require('../server/ice');
const { startApp } = require('../../_shared/test/spawn');

const FILE = path.join(__dirname, '..', 'public', 'ice.html');
/** GET with a Host header (fetch will not send one of its own). */
const get = (base, p, host) => new Promise((ok, no) => {
    http.get(`${base}${p}`, { headers: { Host: host } }, (res) => { let b = ''; res.setEncoding('utf8'); res.on('data', (d) => { b += d; }); res.on('end', () => ok({ status: res.statusCode, text: b })); }).on('error', no);
});
const count = (html, re) => (html.match(re) || []).length;
/** The page's words as a reader sees them: no tags, entities read, spaces as one. */
const words = (html) => html.slice(html.indexOf('<body')).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<\/?(strong|em|a)\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

(async () => {
    const raw = fs.readFileSync(FILE, 'utf8');
    assert.ok(!raw.includes('Right to Remain Silent') && !raw.includes('tel:'), 'ice.html keeps no cards or numbers of its own');
    assert.strictEqual(count(raw, /<!--ice:[a-z-]+-->/g), 11, 'ice.html marks where each part goes');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-text-ice-'));
    const text = await startApp('text', { DATA_DIR: path.join(tmp, 'text') });
    const gw = await startApp('gateway', { DATA_DIR: path.join(tmp, 'gw'), OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry' });
    try {
        // ── The page, as the text server sends it ──
        for (const [p, host] of [['/', 'ice.openvibe.tools'], ['/ice.html', 'text.openvibe.tools']]) {
            const r = await get(text.base, p, host);
            assert.strictEqual(r.status, 200, `${host}${p}`);
            const html = r.text;
            const at = `${host}${p}`;
            assert.ok(!/<!--ice:/.test(html), `${at}: every mark is filled`);
            assert.ok(html.includes('<title>ICE Alerts & Know Your Rights | ice.openvibe.tools</title>'), `${at}: the ICE page`);
            // Every part, as many as before, in the page's own markup.
            assert.strictEqual(count(html, /class="rights-card"/g), 6 + 3 + 2, `${at}: six rights, three apps and the two phrase cards`);
            assert.strictEqual(count(html, /<li><i class="fas fa-xmark"/g), 5, `${at}: five things not to do`);
            assert.strictEqual(count(html, /<details class="scenario"/g), 5, `${at}: five scenarios`);
            assert.strictEqual(count(html, /<details class="scenario" open>/g), 1, `${at}: the first one open`);
            assert.strictEqual(count(html, /<li><i class="fas fa-check"><\/i>/g), 10, `${at}: ten steps to prepare`);
            assert.strictEqual(count(html, /class="emergency-card"/g), 8, `${at}: eight hotlines`);
            assert.strictEqual(count(html, /class="resource-link"/g), 7, `${at}: seven legal aid links`);
            assert.ok(html.includes('<strong>"I am exercising my right to remain silent."</strong>'), `${at}: the words in bold where they were`);
            assert.ok(html.includes('<a href="tel:1-888-351-4024">1-888-351-4024</a> — 24/7'), `${at}: a hotline to call`);
            assert.ok(html.includes('<a class="resource-link" href="https://cliniclegal.org/" target="_blank" rel="noopener">'), `${at}: links open apart`);
            assert.ok(html.includes('<p>"¿Soy libre de irme?"</p>'), `${at}: the Spanish phrases`);
            assert.ok(html.includes('Emergency Contact: ___________________________<br>Attorney:'), `${at}: the wallet card's blanks`);

            // ── Every word the API answers is a word of the page ──
            if (p !== '/') continue;
            const page = words(html);
            const all = ICE.ice().data;
            const said = [all.notice];
            for (const v of Object.values(all.sections)) {
                for (const item of [].concat(v)) {
                    for (const [k, w] of Object.entries(item)) {
                        if (k === 'phone') assert.ok(html.includes(`href="tel:${w}"`), `the page calls ${w}`);
                        else if (k === 'url') assert.ok(html.includes(`href="${w}"`), `the page links ${w}`);
                        else said.push(...[].concat(w));
                    }
                }
            }
            for (const w of said) assert.ok(page.includes(w.replace(/\s+/g, ' ')), `the page says: ${w.slice(0, 80)}`);
            assert.ok(said.length > 80, `the API answers the page's words (${said.length})`);
        }

        // ── The run API ──
        const run = async (input, ip) => {
            const r = await fetch(`${gw.base}/api/v1/tools/ice/run`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ input }) });
            return { status: r.status, body: await r.json() };
        };
        let r = await run(SPECS.find((s) => s.id === 'ice').example.input, '198.51.8.1');
        assert.deepStrictEqual([r.status, r.body.state], [200, 'succeeded'], JSON.stringify(r.body).slice(0, 300));
        assert.deepStrictEqual(Object.keys(r.body.result.data.sections), ['phrases']);
        assert.deepStrictEqual(r.body.result.data.sections.phrases[3], { en: 'Am I free to go?', es: '¿Soy libre de irme?' });
        assert.match(r.body.result.data.notice, /^This is not legal advice\./);
        r = await run({}, '198.51.8.2');
        const all = r.body.result.data.sections;
        assert.deepStrictEqual(Object.keys(all), ICE.SECTIONS, 'every section, in the page\'s order');
        assert.deepStrictEqual([all.rights.length, all.donts.length, all.scenarios.length, all.checklist.length, all.hotlines.length, all.legal.length, all.apps.length, all.phrases.length], [6, 5, 5, 10, 8, 7, 3, 4]);
        assert.deepStrictEqual(all.hotlines[0], { name: 'ICE Detainee Hotline', label: '1-888-351-4024', phone: '1-888-351-4024', note: '24/7' });
        assert.deepStrictEqual(all.hotlines[3].url, 'https://www.aclu.org/know-your-rights/immigrants-rights');
        assert.ok(!JSON.stringify(all).includes('**'), 'plain text: no marks');
        assert.strictEqual(all.scenarios[0].steps[0], 'Do NOT open the door. You have no obligation to open for ICE agents.');
        r = await run({ section: 'news' }, '198.51.8.3');
        assert.deepStrictEqual([r.status, r.body.code], [422, 'tools.input.invalid']);
    } finally {
        await gw.kill('SIGTERM');
        await text.kill('SIGTERM');
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log('ice: the page reads as before from server/ice.js, and the run API answers its words, one section or all');
})().catch((err) => { console.error(err); process.exit(1); });
