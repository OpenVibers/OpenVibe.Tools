'use strict';
// The Spanish phrasebook and the Mexican slang dictionary, by API and on their pages. Their words live
// in public/js/phrase-engine.js: the pages load it, and the gateway's engine pool runs it
// (server/engines.js). This checks:
//   • the pages hold no list of their own, load the engine first, and still show and search it
//     (each page's own script, run with a small stand-in for the DOM);
//   • POST /api/v1/tools/spanish|slang/run answers the page's search: the descriptors' examples
//     succeed as they stand, the filters are the page's, and bad input is a 422;
//   • the page's "Use it from code" shows the tool's own fields and its working example.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const P = require('../public/js/phrase-engine');
const { SPECS } = require('../server/descriptors');
const { frameAround } = require('../server/frame');
const { HOSTNAME_MAP } = require('../server/hosts');
const { startApp } = require('../../_shared/test/spawn');

const PUBLIC = path.join(__dirname, '..', 'public');
const spec = (id) => SPECS.find((s) => s.id === id);

/** A page's last inline script, run with a stand-in for the few DOM calls it makes. */
function runPage(file) {
    const html = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
    const engineTag = html.indexOf('<script src="/js/phrase-engine.js"></script>');
    const own = html.lastIndexOf('<script>');
    assert.ok(engineTag > 0 && engineTag < own, `${file}: loads the engine before its own script`);
    assert.ok(!/const (PHRASES|SLANG) = \[/.test(html), `${file}: keeps no list of its own`);
    const els = new Map();
    const el = (id) => {
        if (!els.has(id)) els.set(id, { id, value: '', innerHTML: '', addEventListener() {} });
        return els.get(id);
    };
    const ctx = vm.createContext({
        PhraseOpenVibeEngine: P, OpenVibeUI: { initPage() {}, showToast() {} },
        document: { getElementById: el }, navigator: {}, setTimeout,
    });
    vm.runInContext(html.slice(own + '<script>'.length, html.indexOf('</script>', own)), ctx);
    return { ctx, el };
}

(async () => {
    // ── The pages show and search the engine's lists, as before ──
    {
        const { ctx, el } = runPage('spanish.html');
        assert.strictEqual(el('count-bar').innerHTML, `Showing <strong>${P.PHRASES.length}</strong> of ${P.PHRASES.length} phrases`);
        assert.ok(P.PHRASES.length >= 90, `the phrasebook has ${P.PHRASES.length} phrases`);
        assert.strictEqual((el('cat-pills').innerHTML.match(/class="cat-pill/g) || []).length, P.PHRASE_CATEGORIES.length + 1, 'All and every category');
        el('search').value = 'Bathroom ';
        vm.runInContext('render()', ctx);
        assert.strictEqual(el('count-bar').innerHTML, `Showing <strong>1</strong> of ${P.PHRASES.length} phrases`);
        assert.ok(el('phrase-list').innerHTML.includes('¿Dónde está el baño?'));
        el('search').value = '';
        vm.runInContext("filterCat('Numbers')", ctx);
        assert.strictEqual((el('phrase-list').innerHTML.match(/class="phrase-item"/g) || []).length, P.PHRASES.filter((p) => p.cat === 'Numbers').length);
    }
    {
        const { ctx, el } = runPage('slang.html');
        assert.strictEqual(el('count-bar').innerHTML, `Showing <strong>${P.SLANG.length}</strong> of ${P.SLANG.length} entries`);
        vm.runInContext("filterLetter('C'); filterVibe('funny')", ctx);
        const want = P.SLANG.filter((s) => s.word[0] === 'C' && s.vibes.includes('funny')).length;
        assert.ok(want > 0);
        assert.strictEqual((el('slang-list').innerHTML.match(/class="slang-card"/g) || []).length, want);
        assert.ok(el('alpha-bar').innerHTML.includes('disabled'), 'letters with no word are greyed out');
    }

    // ── The page's API fold: the tool's own fields and its example ──
    {
        const html = frameAround(fs.readFileSync(path.join(PUBLIC, 'spanish.html'), 'utf8'), 'spanish.openvibe.tools', { file: 'spanish.html', hostnameMap: HOSTNAME_MAP });
        const fold = html.slice(html.indexOf('Use it from code'));
        assert.match(fold, /Input: <code>q, category<\/code>/);
        assert.match(fold, /bathroom/, 'the curl line sends the descriptor\'s example');
        assert.doesNotMatch(fold.slice(0, 2000), /Hello, World!/);
    }

    // ── The run API, through the gateway's engine pool ──
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-text-phrases-'));
    const gw = await startApp('gateway', { DATA_DIR: path.join(tmp, 'gw'), OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry' });
    let ip = 1;
    const run = async (id, input) => {
        const r = await fetch(`${gw.base}/api/v1/tools/${id}/run`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.7.${ip++}` }, body: JSON.stringify({ input }),
        });
        return { status: r.status, body: await r.json() };
    };
    try {
        for (const id of ['spanish', 'slang']) {
            const r = await run(id, spec(id).example.input);
            assert.strictEqual(r.status, 200, `${id}: the example runs as it stands: ${JSON.stringify(r.body).slice(0, 300)}`);
            assert.strictEqual(r.body.state, 'succeeded');
            assert.ok(r.body.result.data.matched >= 1, `${id}: the example finds something`);
        }
        let r = await run('spanish', { q: 'bathroom' });
        assert.deepStrictEqual(r.body.result.data, {
            total: P.PHRASES.length, matched: 1,
            phrases: [{ category: 'Survival', en: 'Where is the bathroom?', es: '¿Dónde está el baño?', pronunciation: 'DOHN-deh es-TAH el BAHN-yoh' }],
        });
        r = await run('spanish', { category: 'Numbers' });
        assert.strictEqual(r.body.result.data.matched, P.findPhrases({ category: 'Numbers' }).length);
        assert.ok(r.body.result.data.phrases.every((p) => p.category === 'Numbers'));
        r = await run('slang', { letter: 'c', vibe: 'funny' });
        assert.deepStrictEqual(r.body.result.data.entries.map((e) => e.word), P.findSlang({ letter: 'C', vibe: 'funny' }).map((s) => s.word));
        assert.ok(r.body.result.data.entries.every((e) => e.example.es && e.example.en && e.vibes.includes('funny')));
        r = await run('slang', {});
        assert.strictEqual(r.body.result.data.entries.length, P.SLANG.length, 'no input: the whole dictionary');

        // ── Refused: a category or vibe that does not exist, a long search, two letters ──
        for (const [id, input] of [['spanish', { category: 'Sports' }], ['slang', { vibe: 'rude' }], ['spanish', { q: 'x'.repeat(101) }], ['slang', { letter: 'ch' }]]) {
            r = await run(id, input);
            assert.strictEqual(r.status, 422, `${id} ${JSON.stringify(input).slice(0, 40)}: ${r.status}`);
            assert.strictEqual(r.body.code, 'tools.input.invalid');
        }
    } finally {
        await gw.kill();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log(`phrasebooks: ${P.PHRASES.length} phrases and ${P.SLANG.length} slang entries, one list for the pages and the API`);
})().catch((err) => { console.error(err); process.exit(1); });
