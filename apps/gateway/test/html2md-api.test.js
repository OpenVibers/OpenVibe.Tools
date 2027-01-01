'use strict';
// HTML to Markdown by API (POST /api/v1/tools/html2md/run) on a real gateway process:
//   • it runs with no account, with a schema, an example and limits, and answers tools.run@1
//   • the page's own P.html2md, run in a context with no DOM (the scripts dev.html loads: html-tree.js
//     and dev-engine.js), gives exactly the API's answer
//   • the walk keeps what the page kept: headings, emphasis, links, images, nested lists, code with its
//     language, quotes, tables; scripts, styles, the <head> and javascript: links give nothing
//   • named references are case-sensitive: &Eacute; is É, not é (main's page used DOMParser)
//   • named-fractions: the whole table of the HTML standard, long names and legacy names with no ;
//   • padded-numeric: a numeric reference takes every digit, &#00008531; is ⅓; the value is bounded
//   • cells, rows and row groups left open end as a browser ends them (<td>a<td>b is two cells)
//   • an unquoted value keeps its slash and the tag stays open: <a href=/docs/>Help</a> is the link Help
//   • implied-body: </head> and <body> may both be left out, as HTML permits; body content ends the head
//   • pre-text-fidelity: code keeps U+00A0 however it is written; one LF right after <pre> is dropped
//   • encoded-leading-lf: that LF may be written &#10;, &#xA; or &NewLine;, as a browser decodes it first
//   • unended-numeric: a numeric reference needs no ; : &#65x is Ax, and &#10x after <pre> is the dropped LF
//   • numeric-replacement: a zero, surrogate or out-of-range numeric reference is U+FFFD, and &#128; to
//     &#159; are the windows-1252 characters (&#128x is €x), as HTML §13.2.5.80 reads them
//   • inert-template-row: what a <template> holds is not the document: a row in one is no table row, an end
//     tag in one closes nothing outside it, and the reader reads no title or meta from one
//   • crlf-code: CR LF and a lone CR in the source are LF, as a browser reads its input (&#13; stays CR)
//   • the reader (server/dev/reader.js) walks the same tree
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const contracts = require('openvibe-contracts');
const { startApp } = require('../../_shared/test/spawn');
const { SPECS } = require('../server/dev/descriptors');

const PUB = path.join(__dirname, '..', 'public');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-html2md-api-'));
const html = fs.readFileSync(path.join(PUB, 'dev.html'), 'utf8');
const example = SPECS.find(s => s.id === 'html2md').example.input;

// The page's scripts, as a browser with no DOMParser would run them.
const at = (tag) => html.indexOf(tag);
assert.ok(at('<script src="/js/html-tree.js"></script>') > 0 && at('<script src="/js/html-tree.js"></script>') < at('<script src="/js/dev-engine.js"></script>'), 'dev.html loads the tree before the engine');
const page = vm.createContext({ P: {} });
page.window = page;
for (const f of ['html-tree.js', 'dev-engine.js']) vm.runInContext(fs.readFileSync(path.join(PUB, 'js', f), 'utf8'), page, { filename: f });
vm.runInContext(html.split('\n').find(l => l.startsWith('P.html2md=')), page);
assert.ok(!/DOMParser/.test(html.split('\n').find(l => l.startsWith('P.html2md='))), 'the page needs no DOMParser');

const rich = [
    '<!doctype html><html><head><title>Not this</title><style>p{color:red}</style><script>alert(1)</script></head><body>',
    '<h2>A &amp; B</h2><p>one<br>two</p>',
    '<pre><code class="language-js">if (a < b) go();\n</code></pre>',
    '<table><tr><th>Name</th><th>Size</th></tr><tr><td>a.txt</td><td>2 KB</td></tr></table>',
    '<ol><li>First<ul><li>inside</li></ul></li><li>Second</li></ol>',
    '<blockquote><p>Quoted</p></blockquote>',
    '<p><a href="javascript:alert(1)">no link</a> <img src="/i.png" alt="a*b"> <code>x_y</code> <del>old</del></p>',
    '<form><input value="secret"><button>Send</button></form>',
    '</body></html>',
].join('');
const RICH = [
    '## A & B', '', 'one  ', 'two', '',
    '```js', 'if (a < b) go();', '```', '',
    '| Name | Size |', '| --- | --- |', '| a.txt | 2 KB |', '',
    '1. First', '  - inside', '2. Second', '',
    '> Quoted', '',
    'no link ![a\\*b](/i.png) `x_y` ~~old~~',
].join('\n');

(async () => {
    const gw = await startApp('gateway', {
        DATA_DIR: tmp, TOOLS_GUARD: 'enforce',
        OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry',
    });
    try {
        let ipN = 1;
        const run = async (input) => {
            const r = await fetch(`${gw.base}/api/v1/tools/html2md/run`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${ipN++}` },
                body: JSON.stringify({ input }),
            });
            const body = await r.json();
            assert.strictEqual(r.status, 200, JSON.stringify(body));
            const v = contracts.validate('tools.run@1', body);
            assert.ok(v.valid, `tools.run@1 ${JSON.stringify(v.errors && v.errors.slice(0, 3))}`);
            assert.strictEqual(body.state, 'succeeded', JSON.stringify(body));
            return body.result.text;
        };
        const tree = await fetch(`${gw.base}/js/html-tree.js`, { headers: { Host: 'html-to-markdown.openvibe.tools' } });
        assert.strictEqual(tree.status, 200, 'the tool host serves the tree the page loads');
        assert.strictEqual(await tree.text(), fs.readFileSync(path.join(PUB, 'js', 'html-tree.js'), 'utf8'));
        const d = await (await fetch(`${gw.base}/api/v1/tools/html2md`)).json();
        assert.deepStrictEqual([d.api, d.execution, d.output.kind, d.input.required], [true, 'client', 'text', ['text']]);
        assert.ok(d.limits.timeoutMs > 0 && d.limits.maxInputBytes > 0, 'limits');

        // The example, as the 12-31 audit saw the page answer it.
        const got = await run(example);
        assert.strictEqual(got, '# Hello World\n\nThis is **bold** and [a link](https://openvibe.network).\n\n- One\n- Two');
        assert.strictEqual(page.P.html2md(example.text), got, 'the page gives the same');

        const full = await run({ text: rich });
        assert.strictEqual(full, RICH);
        assert.strictEqual(page.P.html2md(rich), full, 'the page gives the same');
        assert.ok(!/Not this|alert|secret|color/.test(full), 'nothing from the head, scripts, styles or forms');

        // Named references are case-sensitive, as DOMParser read them on main's page: capitals stay capitals.
        const accents = '<p>&Eacute;cole &eacute;t&eacute; &Ccedil;a &ccedil;a &AElig;on &Ntilde; &Ouml;l &Omega;&omega; &AMP; &Foo; &NBSP;</p>';
        const ACCENTS = '\u00c9cole \u00e9t\u00e9 \u00c7a \u00e7a \u00c6on \u00d1 \u00d6l \u03a9\u03c9 & &Foo; &NBSP;';
        assert.strictEqual(await run({ text: accents }), ACCENTS, 'the API keeps accented capitals');
        assert.strictEqual(page.P.html2md(accents), ACCENTS, 'the page gives the same');

        // named-fractions: the whole named table of the HTML standard, as DOMParser read it on main's page:
        // &frac13; is ⅓ like &#8531;, the long names are read, a legacy name needs no semicolon (but not
        // before a letter, a digit or = in an attribute), and a name not in the table stays as written.
        const fractions = '<p>&frac13; cup, &#8531; cup, &frac12; cup, &frac58; &CounterClockwiseContourIntegral; &NotSquareSupersetEqual; ' +
            '&copy 2026 &notit; &Foo; &frac13 <a href="/q?a=1&copy=2&lang=en&frac12x=3">q</a> <img src="/i.png" alt="&frac13;&eacute"></p>';
        const FRACTIONS = '\u2153 cup, \u2153 cup, \u00bd cup, \u215d \u2233 \u22e3 \u00a9 2026 \u00acit; &Foo; &frac13 ' +
            '[q](/q?a=1&copy=2&lang=en&frac12x=3) ![\u2153\u00e9](/i.png)';
        assert.strictEqual(await run({ text: fractions }), FRACTIONS, 'the API reads the whole table');
        assert.strictEqual(page.P.html2md(fractions), FRACTIONS, 'the page gives the same');
        assert.strictEqual(await run({ text: '<p>&frac13; cup</p>' }), '\u2153 cup', 'the review\'s input');

        // padded-numeric: a numeric reference takes every digit, as the HTML standard reads it, so leading
        // zeros count for nothing: &#00008531; is ⅓ in 6, 7, 8 or more digits, decimal or hex. The value is
        // bounded, not the digit count: past U+10FFFF it is U+FFFD however it is written.
        const padded = '<p>&#008531; &#0008531; &#00008531; &#0000000000008531; &#x02153; &#x002153; &#x0002153; &#X00000000002153; &Foo; ' +
            '&#1114112;x &#x110000;y &#99999999999999999999;z &#x0000000000000000000041;</p>';
        const PADDED = '\u2153 \u2153 \u2153 \u2153 \u2153 \u2153 \u2153 \u2153 &Foo; \ufffdx \ufffdy \ufffdz A';
        assert.strictEqual(await run({ text: padded }), PADDED, 'the API reads padded numeric references');
        assert.strictEqual(page.P.html2md(padded), PADDED, 'the page gives the same');
        assert.strictEqual(await run({ text: '<p>&#00008531; cup</p>' }), '\u2153 cup', 'the review\'s padded input');
        assert.strictEqual(require('../server/dev/reader').decodeEntities('&#00008531;&#x0002153;'), '\u2153\u2153', 'the reader decodes the same');

        // Cells, rows and row groups left open end as a browser ends them: <td>a.txt<td>2 KB is two cells, a
        // new <tr> ends the open row, <tbody> ends <thead>; a table nested in a cell keeps its own cells.
        const loose = '<table><thead><tr><th>Name<th>Size<tbody><tr><td>a.txt<td>2 KB<tr><td>b.txt<td><p>3 KB</table>';
        const LOOSE = '| Name | Size |\n| --- | --- |\n| a.txt | 2 KB |\n| b.txt | 3 KB |';
        assert.strictEqual(await run({ text: loose }), LOOSE, 'the API reads unclosed cells as cells');
        assert.strictEqual(page.P.html2md(loose), LOOSE, 'the page gives the same');
        assert.strictEqual(await run({ text: '<table><tr><td>a.txt<td>2 KB</td></tr></table>' }), '| a.txt | 2 KB |\n| --- | --- |', 'the review\'s row: two cells');
        const T = require('../public/js/html-tree');
        const cells = (h) => { const out = []; (function walk(n) { for (const c of n.children) if (c.tag) { if (c.tag === 'td') out.push(T.rawText(c)); walk(c); } })(T.parse(h)); return out; };
        assert.deepStrictEqual(cells('<table><tr><td>x<table><tr><td>i<td>j</table><td>y</table>'), ['xij', 'i', 'j', 'y'], 'an inner table is its own scope');
        assert.deepStrictEqual(cells('<ul><li>a<table><tr><td>c<li>d<td>e</table></ul>'), ['cd', 'e'], 'a <li> in a cell does not close the outer item');

        // unquoted-directory: an unquoted value keeps its trailing slash and the tag stays open, as in a
        // browser, so <a href=/docs/>Help</a> is the same link as the quoted href="/docs/".
        const DIR = 'See [Help](/docs/) now.';
        for (const h of ['<p>See <a href=/docs/>Help</a> now.</p>', '<p>See <a href="/docs/">Help</a> now.</p>']) {
            assert.strictEqual(await run({ text: h }), DIR, `the API keeps the link text: ${h}`);
            assert.strictEqual(page.P.html2md(h), DIR, `the page gives the same: ${h}`);
        }
        const kids = (h) => T.parse(h).children[0].children.length;
        assert.deepStrictEqual([kids('<a href=/docs/>x</a>'), kids('<a href=/docs/ />x'), kids('<a href="/docs/"/>x'), kids('<x y/>z')], [1, 0, 0, 0], 'only a / after the last attribute self-closes');
        assert.strictEqual(T.parse('<a href=/docs/>x</a>').children[0].attrs.href, '/docs/');

        // implied-body: HTML lets a page leave out </head> and <body>; the first body content ends the head and
        // begins the body, as a browser reads it, so the paragraph is not dropped with the head. A <body> tag
        // that comes later only adds attributes, and a <head> after body content is ignored.
        const IMPLIED_BODY = '<!doctype html><html><head><title>T</title><p>Hi</p></html>';
        for (const h of [IMPLIED_BODY, IMPLIED_BODY.replace('<p>', '</head><p>'), IMPLIED_BODY.replace('<p>', '<body><p>')]) {
            assert.strictEqual(await run({ text: h }), 'Hi', `the API keeps the body: ${h}`);
            assert.strictEqual(page.P.html2md(h), 'Hi', `the page gives the same: ${h}`);
        }
        const loose2 = '<html><head><meta charset=utf-8>\n<title>T</title>Hi <b>there</b><body class=x><p>More</p>';
        assert.strictEqual(await run({ text: loose2 }), 'Hi **there**\n\nMore', 'text ends the head too');
        assert.strictEqual(page.P.html2md(loose2), 'Hi **there**\n\nMore', 'the page gives the same');
        const bodyOf = (h) => T.find(T.parse(h), n => n.tag === 'body');
        assert.strictEqual(bodyOf(loose2).attrs.class, 'x', 'a later <body> adds its attributes');
        assert.strictEqual(T.find(T.parse(IMPLIED_BODY), n => n.tag === 'head').children.map(c => c.tag).join(), 'title', 'the head holds only the title');
        assert.strictEqual(page.P.html2md('<p>x</p><head><title>t</title></head><p>y</p>'), 'x\n\ny', 'a <head> after body content is ignored');

        // pre-text-fidelity: the tree keeps the characters a reference stands for, as DOMParser did on main's
        // page, so code is not changed: &nbsp;, &#160;, &#xA0; and a literal U+00A0 are the same U+00A0 in the
        // code (a JS string keeps its value), and a plain space stays U+0020. Only prose folds them to a space.
        const NBSP_CODE = '```js\nconst s = "a\u00a0b";\n```';
        for (const sp of ['&nbsp;', '&#160;', '&#xA0;', '\u00a0']) {
            const h = `<pre><code class="language-js">const s = "a${sp}b";</code></pre>`;
            assert.strictEqual(await run({ text: h }), NBSP_CODE, `the API keeps U+00A0 in code: ${h}`);
            assert.strictEqual(page.P.html2md(h), NBSP_CODE, `the page gives the same: ${h}`);
        }
        const plain = '<pre><code class="language-js">const s = "a b";</code></pre>';
        assert.strictEqual(await run({ text: plain }), '```js\nconst s = "a b";\n```', 'a plain space stays U+0020');
        const other = '<pre>a&ensp;b&shy;c&thinsp;d</pre><p>x&nbsp;y&#160;z <code>p&nbsp;q</code> <img src="/i.png" alt="m&nbsp;n"></p>';
        const OTHER = '```\na\u2002b\u00adc\u2009d\n```\n\nx y z `p\u00a0q` ![m\u00a0n](/i.png)';
        assert.strictEqual(await run({ text: other }), OTHER, 'code and attributes keep the characters, prose folds the spaces');
        assert.strictEqual(page.P.html2md(other), OTHER, 'the page gives the same');
        // One LF right after <pre> is not content, as a browser reads it; an LF inside <code> or a second one is.
        const LF = [
            ['<pre>\n<code class="language-js">x();</code></pre>', '```js\nx();\n```'],
            ['<pre>\r\nx();</pre>', '```\nx();\n```'],
            ['<pre>\n\nx();</pre>', '```\n\nx();\n```'],
            ['<pre><code>\nx();</code></pre>', '```\n\nx();\n```'],
        ];
        for (const [h, want] of LF) {
            assert.strictEqual(await run({ text: h }), want, `the API drops only the LF after <pre>: ${JSON.stringify(h)}`);
            assert.strictEqual(page.P.html2md(h), want, `the page gives the same: ${JSON.stringify(h)}`);
        }
        // encoded-leading-lf: a browser drops that LF after decoding the text, so &#10;, &#xA; and &NewLine;
        // right after <pre> are the same as a literal LF; 0/1/2 of them give 0/0/1 blank lines. Inside <code>,
        // after a literal LF, or as U+000D (&#13;), the character is content.
        const SH = '```\n#!/bin/sh\necho hi\n```';
        const ENC = [
            ['<pre>#!/bin/sh\necho hi</pre>', SH],
            ['<pre>\n#!/bin/sh\necho hi</pre>', SH],
            ['<pre>&#10;#!/bin/sh\necho hi</pre>', SH],
            ['<pre>&#xA;#!/bin/sh\necho hi</pre>', SH],
            ['<pre>&#x0a;#!/bin/sh\necho hi</pre>', SH],
            ['<pre>&#00010;#!/bin/sh\necho hi</pre>', SH],
            ['<pre>&NewLine;#!/bin/sh\necho hi</pre>', SH],
            ['<pre>&#10;&#10;#!/bin/sh\necho hi</pre>', '```\n\n#!/bin/sh\necho hi\n```'],
            ['<pre>&#10;\n#!/bin/sh</pre>', '```\n\n#!/bin/sh\n```'],
            ['<pre>\n&#10;#!/bin/sh</pre>', '```\n\n#!/bin/sh\n```'],
            ['<pre><code>&#10;x();</code></pre>', '```\n\nx();\n```'],
            ['<pre>&#13;x();</pre>', '```\n\rx();\n```'],
            ['<pre>&NewLinex;</pre>', '```\n&NewLinex;\n```'],
        ];
        for (const [h, want] of ENC) {
            assert.strictEqual(await run({ text: h }), want, `the API drops an encoded LF after <pre> once: ${JSON.stringify(h)}`);
            assert.strictEqual(page.P.html2md(h), want, `the page gives the same: ${JSON.stringify(h)}`);
        }
        // unended-numeric: a numeric reference takes its digits with no ';', as a browser reads it (a parse
        // error, but the character stands): &#65x is Ax, &#x41x is Ax, and after <pre> &#10x is the LF that
        // is dropped, leaving x. The references with the ';' give the same answers.
        const UNENDED = [
            ['<pre>&#10x</pre>', '```\nx\n```'],
            ['<pre>&#xAx</pre>', '```\nx\n```'],
            ['<pre>&#00010x</pre>', '```\nx\n```'],
            ['<pre>&#10;x</pre>', '```\nx\n```'],
            ['<p>&#65x &#x41x</p>', 'Ax Ax'],
            ['<p>&#65;x</p>', 'Ax'],
        ];
        for (const [h, want] of UNENDED) {
            assert.strictEqual(await run({ text: h }), want, `the API reads a numeric reference with no ';': ${JSON.stringify(h)}`);
            assert.strictEqual(page.P.html2md(h), want, `the page gives the same: ${JSON.stringify(h)}`);
        }
        assert.strictEqual(require('../server/dev/reader').decodeEntities('&#10x&#65x&#x41x'), '\nxAxAx', 'the reader decodes a numeric reference with no \';\' the same');

        // numeric-replacement: a numeric reference to zero, a surrogate or past U+10FFFF is U+FFFD (a parse error,
        // but a character stands, so code does not lose it), with or without the ';'; it is no LF, so after <pre>
        // it stays. &#128; to &#159; are the windows-1252 characters a browser maps them to (&#129; has none).
        const REPLACED = [
            ['<pre>&#0x</pre>', '```\n\ufffdx\n```'],
            ['<pre>&#0;x</pre>', '```\n\ufffdx\n```'],
            ['<pre>&#x0x</pre>', '```\n\ufffdx\n```'],
            ['<pre>&#00000x</pre>', '```\n\ufffdx\n```'],
            ['<pre>&#10x</pre>', '```\nx\n```'],
            ['<p>&#65x</p>', 'Ax'],
            ['<p>&#xD800;x &#55296x &#xDFFFx</p>', '\ufffdx \ufffdx \ufffdx'],
            ['<p>&#x110000x &#1114112;x</p>', '\ufffdx \ufffdx'],
            ['<p>&#128x &#x80;x &#150;x &#x9F;x</p>', '\u20acx \u20acx \u2013x \u0178x'],
            ['<pre>&#128x</pre>', '```\n\u20acx\n```'],
            ['<p><img src="/i.png" alt="&#0a&#128;b"></p>', '![\ufffda\u20acb](/i.png)'],
        ];
        for (const [h, want] of REPLACED) {
            assert.strictEqual(await run({ text: h }), want, `the API gives U+FFFD or the mapped character: ${JSON.stringify(h)}`);
            assert.strictEqual(page.P.html2md(h), want, `the page gives the same: ${JSON.stringify(h)}`);
        }
        assert.strictEqual(require('../server/dev/reader').decodeEntities('&#0x&#0;x&#xD800x&#x110000;x&#128x&#129x'), '\ufffdx\ufffdx\ufffdx\ufffdx\u20acx\u0081x', 'the reader decodes zero, surrogate, out-of-range and C1 references the same');

        // inert-template-row: a browser keeps what a <template> holds out of the document (template.content), so
        // 0, 1 or 2 template rows before </table> add no row: only a.txt, as on main's page. The same rows with
        // no template around them are real rows, on the API and on the page alike.
        const SAMPLE = '<tr><td>sample</td><td>0</td></tr>';
        for (const k of [0, 1, 2]) {
            const inert = rich.replace('</table>', `<template>${SAMPLE.repeat(k)}</template></table>`);
            assert.strictEqual(await run({ text: inert }), RICH, `the API adds no row from a template (${k} rows)`);
            assert.strictEqual(page.P.html2md(inert), RICH, `the page gives the same (${k} rows)`);
            const live = rich.replace('</table>', `${SAMPLE.repeat(k)}</table>`);
            const LIVE = RICH.replace('| a.txt | 2 KB |', '| a.txt | 2 KB |' + '\n| sample | 0 |'.repeat(k));
            assert.strictEqual(await run({ text: live }), LIVE, `with no template the rows are rows (${k})`);
            assert.strictEqual(page.P.html2md(live), LIVE, `the page gives the same with no template (${k})`);
        }
        // An end tag or an implied one inside a template closes nothing outside it, and nesting past the bound
        // does not let a template's content out.
        const TEMPLATE_SCOPE = [
            ['<div><template></div><p>hidden</p></template><p>shown</p></div>', 'shown'],
            ['<ul><li>a<template><li>hidden</template></li><li>b</li></ul>', '- a\n- b'],
            ['<table><tr><td>a<template><td>hidden</template><td>b</table>', '| a | b |\n| --- | --- |'],
            ['<div>'.repeat(300) + '<template><p>hidden</p></template>shown' + '</div>'.repeat(300), 'shown'],
        ];
        for (const [h, want] of TEMPLATE_SCOPE) {
            assert.strictEqual(await run({ text: h }), want, `the API keeps the template inert: ${h.slice(0, 80)}`);
            assert.strictEqual(page.P.html2md(h), want, `the page gives the same: ${h.slice(0, 80)}`);
        }
        const tpl = T.find(T.parse('<template><p>x</p></template>'), n => n.tag === 'template');
        assert.deepStrictEqual([tpl.children.length, tpl.content.children.map(c => c.tag).join()], [0, 'p'], 'the content is kept apart from the children');

        // crlf-code: a browser reads CR LF and a lone CR in its input as LF, so code written with Windows line
        // ends is the same code; a CR written as &#13; is a character and stays.
        for (const [h, want] of [
            ['<pre><code class="language-js">a();\r\nb();\rc();</code></pre>', '```js\na();\nb();\nc();\n```'],
            ['<pre>\r\n\r\nx();</pre>', '```\n\nx();\n```'],
            ['<pre>a&#13;\r\nb</pre>', '```\na\r\nb\n```'],
        ]) {
            assert.strictEqual(await run({ text: h }), want, `the API reads CR LF as LF: ${JSON.stringify(h)}`);
            assert.strictEqual(page.P.html2md(h), want, `the page gives the same: ${JSON.stringify(h)}`);
        }

        // Deep nesting is flattened, not a stack overflow.
        const deep = '<div>'.repeat(5000) + 'deep' + '</div>'.repeat(5000);
        assert.strictEqual(await run({ text: deep }), 'deep');
    } finally {
        await gw.kill('SIGTERM');
        fs.rmSync(tmp, { recursive: true, force: true });
    }

    // The reader walks the same tree.
    const { readHtml } = require('../server/dev/reader');
    assert.strictEqual(readHtml('<main><h1>T</h1><p>x &amp; y</p></main>').text, '# T\n\nx & y');
    assert.strictEqual(readHtml('<main><h1>&Eacute;cole</h1><p>&Ccedil;a</p></main>').text, '# \u00c9cole\n\n\u00c7a', 'the reader keeps accented capitals');
    const q = readHtml('<main><h1>&frac13; cup</h1><p><a href="/q?a=1&amp;copy=2&amp;amp;x">q</a></p></main>', { baseUrl: 'https://x.example/' });
    assert.deepStrictEqual([q.title, q.text], ['\u2153 cup', '# \u2153 cup\n\n[q](https://x.example/q?a=1&copy=2&amp;x)'], 'the reader reads the table and decodes a value once');
    const r = readHtml('<!doctype html><html><head><title>T</title><p>Hi</p></html>');
    assert.deepStrictEqual([r.title, r.text], ['T', 'Hi'], 'the reader keeps a body whose <body> and </head> are left out');
    assert.strictEqual(readHtml('<main><table><tr><th>Name<th>Size<tr><td>a.txt<td>2 KB</table></main>').text, 'Name | Size\n\na.txt | 2 KB', 'the reader ends unclosed rows');
    assert.strictEqual(readHtml('<main><pre>const s = "a&nbsp;b";</pre><p>c&nbsp;d&#160;e co&shy;op</p></main>').text, '```\nconst s = "a\u00a0b";\n```\n\nc d e coop',
        'the reader keeps code as written and folds prose spacing');
    const inertHead = readHtml('<html><head><template><title>Nope</title><meta name="description" content="nope"></template>' +
        '<meta name="description" content="yes"></head><body><main><h1>Real</h1><table><tr><td>a</td></tr><template><tr><td>nope</td></tr></template></table></main></body></html>');
    assert.deepStrictEqual([inertHead.title, inertHead.description, inertHead.text], ['Real', 'yes', '# Real\n\na'], 'the reader reads nothing from a template');
    console.log('HTML to Markdown by API: the example and a rich page run, the page gives the same answer with no DOM, deep nesting is flattened');
})().catch((err) => { console.error(err); process.exit(1); });
