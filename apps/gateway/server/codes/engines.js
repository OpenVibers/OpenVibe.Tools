'use strict';
// ═══════════════════════════════════════════════════════════════
// Barcode & QR tools — server engines for the tools API (ADR-027).
//
// The pages (public/codes.html) draw and read codes in the browser. These are the same drawings, from the
// same bwip-js and the same public/js/codes/smart.js, so a code tool whose descriptor says api: true can be
// run by POST /api/v1/tools/:id/run and answers an SVG. Engines run in the gateway's worker pool
// (server/run/engine-worker.js). Input is already checked against the tool's schema; text bwip-js cannot
// encode (a letter in an EAN-13, an ISBN with the wrong number of digits) throws, and the run fails with
// bwip-js's reason.
//
// The scanner reads one picture (base64 in the input) with the page's zxing-wasm reader and options
// (public/js/codes/read.js), its WebAssembly read from this app's node_modules, never a CDN. The bulk generator
// makes the page's list, codes and ZIP (public/js/codes/draw.js) and answers the ZIP as base64.
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const bwipjs = require('bwip-js');
const S = require('../../public/js/codes/smart.js');
const D = require('../../public/js/codes/draw.js');
const R = require('../../public/js/codes/read.js');
const { detect } = require('../../../_shared/guard/sniff');

const { barText } = D;

// Every symbology bwip-js draws, by its id: { bcid, desc, text (a sample), opts }.
const SYMBOLS = new Map(bwipjs.symbolList.map((s) => [s.bcid, s]));
const TWO_D = /qrcode|datamatrix|aztec|pdf417|maxicode|dotcode|hanxin|codeone|ultracode|codablockf|code16k|code49|mailmark|d3aqr|rune/;
const hex = (c, dflt) => String(c || dflt).replace(/^#/, '').toLowerCase();

/** bwip-js's errors read "bwipp.ean13badLength#2394: EAN-13 must be 12 or 13 digits": keep the sentence. */
function failure(err) {
    const msg = String((err && err.message) || err).replace(/^bwip(?:p|-js)\.[\w-]+#?\d*:\s*/, '');
    return Object.assign(new Error(msg), { status: 422 });
}

/**
 * One code as SVG → { svg, symbology, text, width, height }. `o`: height_mm (1D bar height), include_text,
 * rotate (N R I L), color and background (#rrggbb), quiet (quiet zone in modules), plus the few symbology
 * options the API passes through (eclevel, columns, rows, version, format, addon).
 */
function draw(bcid, text, o = {}) {
    if (!SYMBOLS.has(bcid)) throw Object.assign(new Error(`Unknown symbology "${bcid}"`), { status: 422 });
    const twoD = TWO_D.test(bcid);
    const opts = {
        bcid, text, scale: 4,
        barcolor: hex(o.color, '000000'), backgroundcolor: hex(o.background, 'ffffff'),
        rotate: o.rotate || 'N',
        paddingwidth: o.quiet ?? (twoD ? 4 : 10), paddingheight: o.quiet ?? 4,
    };
    if (!twoD) {
        if (o.height_mm) opts.height = o.height_mm;
        // The number under the bars, clear of them: the same rule as the page (public/js/codes/draw.js).
        Object.assign(opts, barText(bcid, o.include_text !== false));
    }
    for (const k of ['eclevel', 'columns', 'rows', 'version', 'format', 'addon', 'extratext']) if (o[k] !== undefined && o[k] !== '') opts[k] = o[k];
    let svg;
    try { svg = bwipjs.toSVG(opts); } catch (err) { throw failure(err); }
    const vb = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(svg);
    return { svg, symbology: bcid, text, width: vb ? Number(vb[1]) : null, height: vb ? Number(vb[2]) : null };
}

/** The general barcode tool: a chosen symbology, or the one recommend() picks for the text. */
function barcode(input) {
    const rec = S.recommend(input.text);
    const bcid = input.symbology || rec.symbology;
    const text = input.symbology ? input.text : (rec.encode || input.text);
    const out = draw(bcid, text, input);
    return { data: { ...out, ...(input.symbology ? {} : { recommended: { why: rec.why, warnings: rec.warnings, ...(rec.fixed ? { fixed: rec.fixed } : {}) } }) } };
}

/** A fixed symbology for the single-purpose pages (code128, ean13, upc, pdf417, aztec, isbn). */
const fixed = (bcid, prep = (t) => t) => (input) => ({ data: draw(bcid, prep(input.text, input), input) });

/** GTIN-style input: the check digit added when one digit short (12 digits → EAN-13), verified otherwise. */
const gtin = (len) => (t) => {
    const d = String(t).replace(/[\s-]/g, '');
    if (/^\d+$/.test(d) && d.length === len - 1) return d + S.gs1CheckDigit(d);
    return d;
};

const qrDraw = (payload, input) => draw(input.gs1 ? 'gs1qrcode' : 'qrcode', payload, { ...input, eclevel: input.ecc || 'M', rotate: 'N' });

// ── Scan: the codes in one picture ───────────────────────────
const SCAN = { maxBytes: 700 * 1024, maxPixels: 12e6, reads: ['image/png', 'image/jpeg', 'image/gif', 'image/bmp'] };
const bad = (msg) => Object.assign(new Error(msg), { status: 422 });
let zxingReady = null;

/** zxing-wasm's reader, prepared once per worker from the wasm file in node_modules. */
function zxing() {
    if (!zxingReady) {
        zxingReady = (async () => {
            const Z = require('zxing-wasm/reader');
            const wasm = fs.readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
            await Z.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) }, fireImmediately: true });
            return Z;
        })();
        zxingReady.catch(() => { zxingReady = null; });
    }
    return zxingReady;
}

/** A PNG, JPEG, GIF or BMP's width and height from its header, or null: checked before anything decodes it. */
function pictureSize(b, mime) {
    if (mime === 'image/png') return b.length >= 24 ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null;
    if (mime === 'image/gif') return b.length >= 10 ? { width: b.readUInt16LE(6), height: b.readUInt16LE(8) } : null;
    if (mime === 'image/bmp') {
        if (b.length < 26) return null;
        return b.readUInt32LE(14) === 12 ? { width: b.readUInt16LE(18), height: b.readUInt16LE(20) } : { width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)) };
    }
    for (let i = 2; i + 9 < b.length;) {   // JPEG: the first start-of-frame segment
        if (b[i] !== 0xff) return null;
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        i += m === 0x01 || (m >= 0xd0 && m <= 0xd8) ? 2 : 2 + b.readUInt16BE(i + 2);
    }
    return null;
}

async function scan({ image, max = 24 }) {
    const buf = Buffer.from(String(image).replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, ''), 'base64');
    if (buf.length > SCAN.maxBytes) throw bad(`The picture is ${Math.round(buf.length / 1024)} KB; the scanner takes up to 700 KB. Make it smaller or crop it to the code.`);
    const kind = detect(buf);
    if (!kind || !SCAN.reads.includes(kind.mime)) throw bad('image is a PNG, JPEG, GIF or BMP picture as base64 (a data: URL is fine).');
    const size = pictureSize(buf, kind.mime);
    if (!size || !size.width || !size.height) throw bad('The picture\'s size cannot be read: the file is cut short or damaged.');
    if (size.width * size.height > SCAN.maxPixels) throw bad(`The picture is ${size.width} × ${size.height}; the scanner takes up to 12 million pixels. Make it smaller.`);
    const Z = await zxing();
    const codes = R.fromZxing(await Z.readBarcodes(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), R.zxingOptions({ tryHarder: true, max })));
    return { data: { codes, ...size } };
}

// ── Bulk: a list in, a ZIP out ───────────────────────────────
const BULK_MAX = 200;

async function bulkbarcodes(input) {
    const bcid = input.symbology || 'code128';
    if (!SYMBOLS.has(bcid)) throw bad(`Unknown symbology "${bcid}"`);
    const list = D.bulkValues({ sequence: input.sequence || null, text: input.text, csv: input.csv }, BULK_MAX, S.gs1CheckDigit);
    if (!list.length) throw bad('Give text (one value a line) or a sequence.');
    const twoD = TWO_D.test(bcid), format = input.format || 'png';
    const files = [], failed = [];
    for (const v of list) {
        const o = D.bulkOptions(bcid, v.value, input.include_text !== false, twoD);
        try {
            if (format === 'svg') files.push({ name: `${D.slug(v.value)}.svg`, data: bwipjs.toSVG(o) });
            else files.push({ name: `${D.slug(v.value)}.png`, data: D.pngWithDpi(await bwipjs.toBuffer({ ...o, scale: 4 }), 300) });
        } catch (err) { failed.push({ value: v.value, error: failure(err).message }); }
    }
    if (!files.length) throw bad(`None of the ${list.length} values can be drawn as ${bcid}: ${failed[0].error}`);
    const zip = Buffer.from(D.zip(files));
    return { data: { zip: zip.toString('base64'), name: `barcodes-${files.length}.zip`, bytes: zip.length, count: files.length, format, symbology: bcid, failed } };
}

const ENGINES = {
    scan,
    bulkbarcodes,
    barcode,
    qr: (input) => ({ data: { ...qrDraw(input.text, input), payload: input.text } }),
    wifiqr: (input) => { const payload = S.qrPayload('wifi', input); return { data: { ...qrDraw(payload, input), payload } }; },
    vcardqr: (input) => { const payload = S.qrPayload('contact', input); return { data: { ...qrDraw(payload, input), payload } }; },
    datamatrix: (input) => ({ data: draw(input.gs1 ? (input.shape === 'rectangle' ? 'gs1datamatrixrectangular' : 'gs1datamatrix') : 'datamatrix', input.text, { ...input, format: input.gs1 ? undefined : (input.shape === 'rectangle' ? 'rectangle' : 'square') }) }),
    code128: fixed('code128'),
    ean13: fixed('ean13', (t, i) => gtin(13)(t) + (i.addon ? ` ${i.addon}` : '')),
    upc: fixed('upca', (t, i) => { const d = String(t).replace(/[\s-]/g, ''); return (d.length === 8 ? d : gtin(12)(d)) + (i.addon ? ` ${i.addon}` : ''); }),
    pdf417: fixed('pdf417'),
    aztec: fixed('azteccode'),
    isbn: (input) => {
        const id = S.identifyNumber(input.text);
        if (!id || !['isbn10', 'isbn13'].includes(id.kind)) throw Object.assign(new Error('Not an ISBN: give 10 or 13 digits (an ISBN-13 starts with 978 or 979).'), { status: 422 });
        if (!id.valid) throw Object.assign(new Error(`The check digit should be ${id.expected}.`), { status: 422 });
        const thirteen = id.kind === 'isbn10' ? id.isbn13 : id.digits;
        const addon = input.addon ? ` ${input.addon}` : '';
        // Hyphens as printed on the copyright page go in the ISBN line above the bars (bwip-js's isbn symbol);
        // without them the line reads the bare number: hyphen positions depend on ISBN range tables.
        const typed = String(input.text).trim().replace(/^ISBN(?:-1[03])?:?\s*/i, '');
        const hyphenated = /^97[89]-\d+-\d+-\d+-\d$/.test(typed) && typed.length === 17 ? typed : null;
        const out = hyphenated ? draw('isbn', hyphenated + addon, input) : draw('ean13', thirteen + addon, { ...input, extratext: `ISBN ${thirteen}` });
        return { data: { ...out, isbn13: thirteen, isbn10: id.kind === 'isbn10' ? id.fixed : S.isbn13To10(thirteen) } };
    },
    // A number or a GS1 element string, explained.
    gs1: ({ text }) => {
        const number = S.identifyNumber(text, { complete: true });
        const element = /^\(\d{2,4}\)|^\]C1|^\]d2|^\]Q3|^0\d{15}/.test(String(text).trim()) ? S.parseGs1(text) : null;
        return { data: { number, gs1: element } };
    },
};

module.exports = { ENGINES, SYMBOLS, draw, pictureSize, SCAN, BULK_MAX };
