'use strict';
// The number under a barcode stands clear below the bars (public/js/codes/draw.js barText), for every 1D symbology:
//   • bwip-js draws each code through a recording drawing (the one drawing the page's canvas, the PNG and the SVG all
//     share): no box of text meets a bar's box, with a pixel of space at least, at 2, 3 and 5 px per module
//   • EAN/UPC keep their longer guard bars beside the digit groups, and the digits start below the other bars
//   • the PNG the page and the image API make still reads back with the ZXing reader the scanner uses
//   • the page, the image API and the run engine all take their text options from barText, not a copy of their own
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const bwipjs = require('bwip-js');
const D = require('../public/js/codes/draw.js');
const vendor = require('../server/codes/vendor').files();

const TWO_D = /qrcode|datamatrix|aztec|pdf417|maxicode|dotcode|hanxin|codeone|ultracode|codablockf|code16k|code49|mailmark|d3aqr|rune/;
// Marks & Spencer's code sets its M and S beside its own guard bars by design; bwip-js keeps that layout.
const SKIP = new Set(['mands']);
// ISBN/ISSN samples carry a 5-digit add-on; the page's example has none, so the test draws the main code.
const sampleOf = (s) => (/^(isbn|issn|ismn)$/.test(s.bcid) ? s.text.split(' ')[0] : s.text);

/** bwip-js's drawing of a code → the boxes of its bars and of its text, in pixels. */
function boxes(opts) {
    const inner = bwipjs.drawingSVG();
    const bars = [], texts = [];
    bwipjs.render(opts, Object.assign({}, inner, {
        line(x0, y0, x1, y1, lw, rgb) {
            const h = lw / 2;
            bars.push(x0 === x1 ? [x0 - h, Math.min(y0, y1), x0 + h, Math.max(y0, y1)] : [Math.min(x0, x1), y0 - h, Math.max(x0, x1), y0 + h]);
            return inner.line(x0, y0, x1, y1, lw, rgb);
        },
        polygon(pts) {
            const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
            bars.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
            return inner.polygon(pts);
        },
        text(x, y, str, rgb, font) {
            const m = inner.measure(str, font.name, font.width, font.height);
            texts.push({ str, box: [x, y - m.ascent, x + m.width + (font.dx | 0) * (str.length - 1), y + m.descent] });
            return inner.text(x, y, str, rgb, font);
        },
    }));
    return { bars, texts };
}
/** Two boxes meet when they overlap or come closer than `gap` pixels. */
const meet = (a, b, gap) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;

(async () => {
    // ── Every 1D symbology with a line of text ──
    let checked = 0;
    for (const s of bwipjs.symbolList) {
        if (TWO_D.test(s.bcid) || SKIP.has(s.bcid)) continue;
        const t = D.barText(s.bcid);
        if (!t.includetext) continue;
        let drawn = false;
        for (const scale of [2, 3, 5]) {
            const g = boxes({ bcid: s.bcid, text: sampleOf(s), scale, height: 12, paddingwidth: 10, paddingheight: 6, ...t });
            drawn = drawn || g.texts.length > 0;   // a few (stacked DataBar) draw no line at all
            for (const tx of g.texts) for (const bar of g.bars) {
                assert.ok(!meet(tx.box, bar, 1), `${s.bcid} at ${scale} px per module: "${tx.str}" [${tx.box.map(Math.round)}] meets a bar [${bar.map(Math.round)}]`);
            }
        }
        if (drawn) checked++;
    }
    assert.ok(checked > 50, `most 1D symbologies carry a line (${checked})`);

    // The old options put Code 128's line over the bars: the check above would have caught it.
    const old = boxes({ bcid: 'code128', text: 'OV-2026-0042', scale: 3, height: 12, includetext: true, textxalign: 'center', textyoffset: 3 });
    assert.ok(old.texts.some((tx) => old.bars.some((b) => meet(tx.box, b, 1))), 'the check sees text over bars');

    // ── EAN/UPC: longer guard bars beside the digits, digits below the other bars ──
    for (const [bcid, text] of [['ean13', '4006381333931'], ['upca', '036000291452'], ['ean8', '96385074']]) {
        const g = boxes({ bcid, text, scale: 3, height: 12, ...D.barText(bcid) });
        const bottoms = [...new Set(g.bars.map((b) => Math.round(b[3])))].sort((a, b) => a - b);
        assert.strictEqual(bottoms.length, 2, `${bcid}: two bar lengths (${bottoms})`);
        const [short, long] = bottoms;
        assert.ok(long - short >= 12, `${bcid}: guard bars run about five modules longer (${long - short} px)`);
        const digits = g.texts.filter((tx) => /^\d+$/.test(tx.str));
        assert.ok(digits.length && digits.every((tx) => tx.box[1] >= short + 3), `${bcid}: every digit starts a module or more below the short bars`);
        assert.ok(digits.some((tx) => tx.box[1] < long), `${bcid}: the digits sit between the guard bars, not under them`);
    }

    // ── No line: no lone guard mark either ──
    assert.deepStrictEqual(D.barText('ean13', false), {});
    assert.deepStrictEqual(D.barText('pharmacode'), {});

    // ── The PNG still reads back with the scanner's reader ──
    const Z = require('zxing-wasm/reader');
    Z.prepareZXingModule({ overrides: { wasmBinary: fs.readFileSync(vendor.map[vendor.urls.zxingWasm].file) } });
    const norm = (s) => String(s).replace(/^0+(?=\d{12})/, '');
    for (const [bcid, text] of [
        ['ean13', '4006381333931'], ['ean8', '96385074'], ['upca', '036000291452'], ['upce', '01234558'], ['code128', 'OV-2026-0042'],
        ['code39', 'ABC-123'], ['gs1-128', '(01)09521234543213'], ['interleaved2of5', '12345678'], ['itf14', '09506000134352'], ['isbn', '978-1-56581-231-4'],
    ]) {
        const png = await bwipjs.toBuffer({ bcid, text, scale: 3, height: 12, backgroundcolor: 'ffffff', paddingwidth: 10, paddingheight: 6, ...D.barText(bcid) });
        const found = await Z.readBarcodes(new Uint8Array(png), { tryHarder: true });
        // ZXing answers an ISBN as its EAN-13 digits and a UPC-E as the UPC-A it stands for.
        const want = { isbn: '9781565812314', upce: '012345000058', 'gs1-128': '(01)09521234543213' }[bcid] || text;
        assert.ok(found.some((f) => f.text === want || norm(f.text) === norm(want)), `${bcid}: the PNG reads back (${JSON.stringify(found.map((f) => f.text))})`);
    }

    // ── One rule: nobody keeps their own copy of the text options ──
    for (const f of ['public/js/codes/app.js', 'server/codes/engines.js', 'server/codes/image.js']) {
        const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
        assert.ok(!/textyoffset/.test(src), `${f}: no textyoffset of its own`);
        assert.ok(/barText\(/.test(src), `${f}: takes barText from draw.js`);
    }
    const { draw } = require('../server/codes/engines');
    assert.strictEqual(draw('code128', 'OV-1').svg, bwipjs.toSVG({ bcid: 'code128', text: 'OV-1', scale: 4, barcolor: '000000', backgroundcolor: 'ffffff', rotate: 'N', paddingwidth: 10, paddingheight: 4, ...D.barText('code128') }), 'the API draws what the page draws');

    console.log(`codes bar text: ${checked} symbologies clear at 3 scales, EAN/UPC guards, 10 PNG read-backs: all checks passed`);
})().catch((err) => { console.error(err); process.exit(1); });
