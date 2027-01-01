'use strict';
// The last code tools by API, and the JavaScript minifier's lane (12-31: "no api" for scan and bulkbarcodes):
//   • scan: the descriptor's example reads back https://openvibe.tools, in the page's shape (read.js fromZxing over
//     the page's options); EAN-13 and Code 128 drawn by bwip-js read back; a picture's size is checked from its header
//     before anything decodes it, and text that is not a picture is refused, both in words;
//   • bulkbarcodes: the example gives a ZIP of the page's files (its names, 300 dpi PNGs that scan back to their
//     values); a numbered sequence with GS1 check digits; a value the symbology cannot take is listed in failed; at
//     most 200 codes;
//   • the JavaScript minifier and beautifier have a lane of their own: a full patterns lane does not refuse them, and
//     a full code lane says so in words about code, not patterns (fake lanes: nothing is made to hang here);
//   • the five tools with no run API say in one sentence what to use instead.
// The run API runs in this process (guard, registry, the gateway's real engine pool for the code tools).

const assert = require('assert');
const express = require('express');
const bwipjs = require('bwip-js');
const contracts = require('openvibe-contracts');
const { createGuard } = require('../../_shared/guard');
const { ajvFrom } = require('../../_shared/tools/run');
const { createGatewayRun } = require('../server/run');
const toolRegistry = require('../server/registry/descriptors');
const D = require('../public/js/codes/draw.js');
const S = require('../public/js/codes/smart.js');
const R = require('../public/js/codes/read.js');

/** A lane stand-in: answers at once, or refuses as a full pool does. */
function fakeLane(name, state) {
    return {
        calls: [],
        async run(op, payload) {
            this.calls.push(payload.name);
            if (state.full) throw Object.assign(new Error('The server is busy with other files right now; try again in a moment.'), { status: 503, code: 'tools.busy', guardReason: 'busy.workers', retryAfter: 10 });
            return { text: `${name}:${payload.name}` };
        },
        stats: () => ({}), close: async () => {},
    };
}

/** The entries of a stored (uncompressed) ZIP → [{ name, data }]. */
function unzip(buf) {
    const out = [];
    for (let o = 0; buf.readUInt32LE(o) === 0x04034b50;) {
        const size = buf.readUInt32LE(o + 18), nameLen = buf.readUInt16LE(o + 26), extra = buf.readUInt16LE(o + 28);
        const name = buf.toString('utf8', o + 30, o + 30 + nameLen);
        const at = o + 30 + nameLen + extra;
        out.push({ name, data: buf.subarray(at, at + size) });
        o = at + size;
    }
    return out;
}

/** A PNG's pHYs resolution in dots per inch, or null. */
function dpiOf(png) {
    const at = png.indexOf('pHYs', 0, 'latin1');
    return at < 0 ? null : Math.round(png.readUInt32BE(at + 4) * 0.0254);
}

(async () => {
    const specs = toolRegistry.snapshot().tools;
    const guard = createGuard({ app: 'gateway', contracts, issuer: 'https://openvibe.network', keys: { get: () => null }, specs, env: { TOOLS_GUARD: 'report' }, log: { log() {}, warn() {}, error() {} }, pruneIntervalMs: 0 });
    const patternsFull = { full: true }, codeState = { full: false };
    const lane = fakeLane('patterns', patternsFull), codeLane = fakeLane('code', codeState);
    const run = createGatewayRun({
        guard, contracts, toolRegistry, routers: {}, ports: () => ({}), lane, codeLane,
        parseJson: express.json({ limit: '1mb' }), jobIndex: new Map(), ...ajvFrom(require),
    });
    const app = express();
    app.use(guard.identify);
    app.use(run.handle);
    const srv = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const post = async (id, input) => {
        const r = await fetch(`${base}/api/v1/tools/${id}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input }) });
        return { status: r.status, body: await r.json() };
    };
    const example = (id) => specs.find((d) => d.id === id).examples[0].input;
    const ok = (r, what) => { assert.strictEqual(r.status, 200, `${what}: ${JSON.stringify(r.body)}`); assert.strictEqual(r.body.state, 'succeeded', `${what}: ${JSON.stringify(r.body.error)}`); return r.body.result.data; };
    const failed = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.strictEqual(r.body.state, 'failed', JSON.stringify(r.body)); return r.body.error.detail; };

    try {
        // ── scan ──
        let data = ok(await post('scan', example('scan')), 'scan: the example');
        assert.deepStrictEqual(data.codes.map((c) => [c.text, c.format, c.label]), [['https://openvibe.tools', 'QRCode', 'QR Code']], JSON.stringify(data));
        assert.deepStrictEqual([data.width, data.height], [174, 174]);
        assert.strictEqual(data.codes[0].box.length, 4, 'the code\'s corners');
        // The page's reader (read.js) over the same bytes and options gives the same answer.
        const Z = require('zxing-wasm/reader');
        const wasm = require('fs').readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
        await Z.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) }, fireImmediately: true });
        const bytes = Buffer.from(example('scan').image, 'base64');
        assert.deepStrictEqual(data.codes, R.fromZxing(await Z.readBarcodes(new Uint8Array(bytes), R.zxingOptions({ tryHarder: true, max: 24 }))), 'the page reads the same');

        for (const [bcid, text, format] of [['ean13', '4006381333931', 'EAN13'], ['code128', 'OV-2026-0042', 'Code128']]) {
            const png = await bwipjs.toBuffer({ bcid, text, scale: 3, paddingwidth: 10, paddingheight: 6, backgroundcolor: 'ffffff', includetext: true });
            data = ok(await post('scan', { image: `data:image/png;base64,${png.toString('base64')}` }), `scan: ${bcid}`);
            assert.deepStrictEqual(data.codes.map((c) => [c.text, c.format]), [[text, format]], `${bcid} reads back`);
        }
        // A blank picture: no code, not a failure.
        const blank = await bwipjs.toBuffer({ bcid: 'qrcode', text: 'x', scale: 1, backgroundcolor: 'ffffff', barcolor: 'ffffff', paddingwidth: 10, paddingheight: 10 });
        assert.deepStrictEqual(ok(await post('scan', { image: blank.toString('base64') }), 'scan: blank').codes, []);
        // A PNG whose header says 5000 × 5000 is refused from the header (the rest is not there to decode).
        const head = Buffer.alloc(64);
        Buffer.from('\x89PNG\r\n\x1a\n', 'latin1').copy(head, 0);
        head.writeUInt32BE(13, 8); head.write('IHDR', 12, 'latin1'); head.writeUInt32BE(5000, 16); head.writeUInt32BE(5000, 20);
        assert.match(failed(await post('scan', { image: head.toString('base64') })), /5000 × 5000; the scanner takes up to 12 million pixels/);
        assert.match(failed(await post('scan', { image: Buffer.from('this is plain text, not a picture at all').toString('base64') })), /image is a PNG, JPEG, GIF or BMP picture/);
        assert.strictEqual((await post('scan', { image: 'not base64 at all!' })).status, 422, 'the schema refuses what is not base64');
        console.log('scan: the example, EAN-13 and Code 128 read back as the page reads them; size and kind checked first');

        // ── bulkbarcodes ──
        data = ok(await post('bulkbarcodes', example('bulkbarcodes')), 'bulk: the example');
        const files = unzip(Buffer.from(data.zip, 'base64'));
        assert.deepStrictEqual([data.name, data.count, data.format, data.symbology, data.failed], ['barcodes-3.zip', 3, 'png', 'code128', []]);
        assert.deepStrictEqual(files.map((f) => f.name), D.bulkValues({ text: example('bulkbarcodes').text }, 200, S.gs1CheckDigit).map((v) => `${D.slug(v.value)}.png`), 'the page\'s file names');
        assert.deepStrictEqual(files.map((f) => f.name), ['sku-0001.png', 'sku-0002.png', 'sku-0003.png']);
        assert.strictEqual(Buffer.from(data.zip, 'base64').length, data.bytes);
        for (const [i, f] of files.entries()) {
            assert.strictEqual(dpiOf(f.data), 300, `${f.name} prints at 300 dpi`);
            const back = ok(await post('scan', { image: f.data.toString('base64') }), `scan ${f.name}`);
            assert.deepStrictEqual(back.codes.map((c) => c.text), [`SKU-000${i + 1}`], `${f.name} scans back`);
        }
        // SVG, a numbered sequence with check digits, and what cannot be drawn.
        data = ok(await post('bulkbarcodes', { sequence: { count: 3, start: 400638133393, gtin: true }, symbology: 'ean13', format: 'svg' }), 'bulk: a sequence');
        assert.deepStrictEqual(unzip(Buffer.from(data.zip, 'base64')).map((f) => [f.name, f.data.toString('utf8', 0, 4)]), [['4006381333931.svg', '<svg'], ['4006381333948.svg', '<svg'], ['4006381333955.svg', '<svg']]);
        data = ok(await post('bulkbarcodes', { text: '4006381333931\nabc', symbology: 'ean13' }), 'bulk: one bad value');
        assert.deepStrictEqual([data.count, data.failed], [1, [{ value: 'abc', error: 'EAN-13 must be 12 or 13 digits' }]]);
        assert.match(failed(await post('bulkbarcodes', { text: 'abc', symbology: 'ean13' })), /None of the 1 values can be drawn as ean13: EAN-13 must be 12 or 13 digits/);
        assert.match(failed(await post('bulkbarcodes', { symbology: 'code128' })), /Give text \(one value a line\) or a sequence/);
        data = ok(await post('bulkbarcodes', { text: Array.from({ length: 230 }, (_, i) => `A${i}`).join('\n'), format: 'svg' }), 'bulk: over the cap');
        assert.strictEqual(data.count, 200, 'the first 200 are made');
        console.log('bulkbarcodes: the page\'s ZIP, names and 300 dpi PNGs that scan back; sequences, failures and the cap');

        // ── The JavaScript minifier and beautifier in a lane of their own ──
        let r = await post('jsminify', { text: 'const a = 1;' });
        assert.deepStrictEqual([r.status, r.body.state, r.body.result && r.body.result.text], [200, 'succeeded', 'code:jsminify'], `a full patterns lane does not hold the minifier: ${JSON.stringify(r.body)}`);
        ok(await post('jsformat', { text: 'const a=1' }), 'jsformat');
        assert.deepStrictEqual(codeLane.calls, ['jsminify', 'jsformat'], 'both run in the code lane');
        assert.deepStrictEqual(lane.calls, [], 'the patterns lane saw no code');
        r = await post('regex', { pattern: 'a', text: 'banana' });
        assert.strictEqual(r.status, 503);
        assert.match(r.body.detail, /^Other patterns are running in the regex tester right now/);
        codeState.full = true;
        r = await post('jsminify', { text: 'const b = 2;' });
        assert.strictEqual(r.status, 503, JSON.stringify(r.body));
        assert.strictEqual(r.body.detail, 'Other code is being minified or formatted right now; try again in a few seconds.');
        assert.ok(!/pattern/i.test(r.body.detail), 'no word about patterns');
        console.log('code lane: the minifier and beautifier run beside a full patterns lane, and a full code lane names code');

        // ── No run API: what to use instead, in one sentence ──
        for (const id of ['webhook', 'yt', 'maps', 'food', 'pastes']) {
            const d = specs.find((t) => t.id === id);
            const says = d.output.schema && d.output.schema.description;
            assert.strictEqual(d.api, false, id);
            assert.match(String(says), /^No run API: [^]*\.$/, `${id} says what to use instead: ${says}`);
            assert.ok(!/\.\s/.test(says), `${id}: one sentence (${says})`);
        }
        assert.match(specs.find((t) => t.id === 'webhook').output.schema.description, /POST https:\/\/dev\.openvibe\.tools\/api\/dev\/webhook\/bins/);
        assert.match(specs.find((t) => t.id === 'food').output.schema.description, /OpenVibe\.Food/);
        assert.match(specs.find((t) => t.id === 'pastes').output.schema.description, /OpenVibe\.Community/);
        assert.match(specs.find((t) => t.id === 'yt').output.schema.description, /page only/);
    } finally {
        srv.closeAllConnections(); srv.close();
        await run.close();
    }
    console.log('codes scan and bulk by API: all checks passed');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
