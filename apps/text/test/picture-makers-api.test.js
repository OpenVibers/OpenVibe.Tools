'use strict';
// The logo, wordmark, title, badge, transparent, thumbnail and watermark makers by API (12-31: every graphics
// maker was page-only, "no api"). The run API draws with the pages' own engine (public/js/logo-engine.js) on a Node canvas, with
// our own font files (apps/text/fonts), in the gateway's pictures lane. This checks:
//   • each page's picture, drawn in real Chrome by the page's own script (its fields, its Download button,
//     the fonts served from the same files), is the API's picture for the same input: the same size and
//     nearly the same pixels (both draw with Skia; on 12-31 the means differed by 0.07–0.76 of 255);
//   • every example runs as it stands; WebP; the page's transparency; the lane counts the runs;
//   • what cannot be drawn is a 422 that says why: a letter our fonts lack, too many lines, too big a picture;
//   • the thumbnail and watermark take the caller's picture as base64, measured before it is decoded: too many
//     bytes, not a picture, or a header that claims too many pixels is refused in words.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { loadImage, createCanvas } = require('@napi-rs/canvas');
const { SPECS } = require('../server/descriptors');
const { FONTS_DIR, MAX_SIDE, MAX_IMAGE_BYTES } = require('../server/pictures');
const { startApp } = require('../../_shared/test/spawn');

const PUBLIC = path.join(__dirname, '..', 'public');
let SHARED = PUBLIC;   // openvibe-shared's files (where the browser harness is)
try { SHARED = path.dirname(require.resolve('openvibe-shared/browser-harness')); } catch { /* no Chrome comparison then either */ }
const MAKERS = ['logo', 'wordmark', 'title', 'badge', 'transparent', 'thumbnail', 'watermark'];
const PHOTO = fs.readFileSync(path.join(__dirname, '..', 'server', 'picture-example.jpg')).toString('base64');
// The thumbnail's and the watermark's pages take the picture as their file picker leaves it: an Image in the page.
const photo = (name) => `const img = new Image(); img.src = 'data:image/jpeg;base64,${PHOTO}'; await img.decode(); ${name} = img;`;
const spec = (id) => SPECS.find((s) => s.id === id);

let h;
try { h = require('openvibe-shared/browser-harness'); } catch { h = null; }
const chrome = process.env.OV_SKIP_BROWSER !== '1' && h && h.findChrome();

// Each case: the page, what its visitor does (fields set, a preset pressed) and presses Download with, and the
// same thing as a run's input. The capture replaces the engine's download() so the page's own dl() hands over its canvas.
const CAPTURE = "let got; LogoOpenVibeEngine.download = (c) => { got = c.toDataURL('image/png'); };";
const set = (o) => Object.entries(o).map(([k, v]) => `document.getElementById(${JSON.stringify(k)}).value = ${JSON.stringify(v)};`).join(' ');
const CASES = [
    { id: 'logo', page: 'logo-hub.html', input: { text: 'Fire Logo', preset: 'fire' },
        js: `${set({ quickInput: 'Fire Logo' })} currentPreset = 'fire'; await renderPreview(); ${CAPTURE} downloadPreview();` },
    { id: 'logo', page: 'logo-hub.html', input: { preset: 'gold' }, js: `await renderPreview(); ${CAPTURE} downloadPreview();` },
    { id: 'wordmark', page: 'wordmark.html', input: { text: 'Vibe Co', font: 'Montserrat', fontWeight: 900, color: '#c0965c' },
        js: `${set({ text: 'Vibe Co', fontWeight: '900', color: '#c0965c' })} ${CAPTURE} await dlFont('Montserrat');` },
    { id: 'title', page: 'title.html', input: { text: 'GAME\nNIGHT', preset: 'streamer', fontSize: 90, padding: 50 },
        js: `applyPreset('streamer'); clearTimeout(renderTimeout); ${set({ text: 'GAME\nNIGHT', fontSize: '90', padding: '50' })}
             await LogoOpenVibeEngine.render(canvas, document.getElementById('text').value, getOpts()); ${CAPTURE} dl('png');` },
    { id: 'title', page: 'title.html', input: { preset: 'neon' },
        js: `await LogoOpenVibeEngine.render(canvas, document.getElementById('text').value, getOpts()); ${CAPTURE} dl('png');` },
    { id: 'badge', page: 'badge.html', input: { text: 'LIVE', shape: 'pill', background: '#e74c3c', color: '#ffffff', fontSize: 60 },
        js: `document.querySelector('[data-shape="pill"]').onclick(); clearTimeout(timeout); ${set({ text: 'LIVE', bgColor: '#e74c3c', textColor: '#ffffff', fontSize: '60' })}
             await LogoOpenVibeEngine.render(canvas, document.getElementById('text').value, getOpts()); ${CAPTURE} dl('png');` },
    { id: 'transparent', page: 'transparent.html', input: { text: 'Overlay', font: 'Bebas Neue', fontSize: 128, fontWeight: 400, color: '#3498db' },
        js: `${set({ text: 'Overlay', font: 'Bebas Neue', fontSize: '128', fontWeight: '400', color: '#3498db' })}
             await LogoOpenVibeEngine.render(canvas, document.getElementById('text').value, getOpts()); ${CAPTURE} dl('png');` },
    { id: 'thumbnail', page: 'thumbnail.html', input: { image: PHOTO, text: 'BOSS FIGHT', font: 'Anton', fontSize: 120, y: 40, subtitle: 'Part 2', subtitleSize: 40, darken: 60, size: '1280x1280' },
        js: `${photo('bgImg')} document.querySelector('[data-w="1280"][data-h="1280"]').onclick();
             ${set({ titleText: 'BOSS FIGHT', titleFont: 'Anton', titleSize: '120', titleY: '40', subText: 'Part 2', subSize: '40', darken: '60' })}
             await renderThumb(); ${CAPTURE} dl('png');` },
    { id: 'thumbnail', page: 'thumbnail.html', input: {}, js: `await renderThumb(); ${CAPTURE} dl('png');` },
    { id: 'watermark', page: 'watermark.html', input: { image: PHOTO, text: 'Sample', font: 'Lobster', fontSize: 40, position: 'top-center', color: '#ffcc00', opacity: 80, padding: 30 },
        js: `${photo('loadedImg')} document.querySelector('[data-pos="top-center"]').onclick();
             ${set({ wmText: 'Sample', wmFont: 'Lobster', wmSize: '40', wmColor: '#ffcc00', wmOpacity: '80', wmPadding: '30' })}
             await renderPreview(); ${CAPTURE} dl();` },
    { id: 'watermark', page: 'watermark.html', input: { image: PHOTO, position: 'tile' },
        js: `${photo('loadedImg')} document.querySelector('[data-pos="tile"]').onclick(); await renderPreview(); ${CAPTURE} dl();` },
];

/** The example picture with its header saying it is `width` × `height` (the pixels are not there to decode). */
function claiming(width, height) {
    const c = createCanvas(4, 4), png = c.toBuffer('image/png');
    png.writeUInt32BE(width, 16); png.writeUInt32BE(height, 20);
    return png.toString('base64');
}

/** The pages as the text server has them (with /shared/ from the pinned openvibe-shared), openvibe.design's font service answered from apps/text/fonts. */
function pageServer() {
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (u.pathname === '/fonts/css2') {
            const family = /^([^:]+)/.exec(u.searchParams.get('family'))[1];
            const slug = family.toLowerCase().replace(/\s+/g, '-');
            const faces = fs.readdirSync(path.join(FONTS_DIR, slug)).filter((f) => f.endsWith('.woff2')).map((f) =>
                `@font-face { font-family: '${family}'; font-weight: ${/-(\d00)-/.exec(f)[1]}; src: url(/font-files/${slug}/${f}) format('woff2'); }`);
            res.writeHead(200, { 'Content-Type': 'text/css' });
            return res.end(faces.join('\n'));
        }
        const from = ['/font-files/', '/shared/'].find((p) => u.pathname.startsWith(p));
        const root = { '/font-files/': FONTS_DIR, '/shared/': SHARED }[from] || PUBLIC;
        const f = path.join(root, path.normalize(from ? u.pathname.slice(from.length - 1) : u.pathname));
        if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
        const type = f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'font/woff2';
        res.writeHead(200, { 'Content-Type': type });
        const body = fs.readFileSync(f);
        res.end(/javascript|html/.test(type) ? body.toString('utf8').split('https://openvibe.design').join(origin) : body);
    });
    return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

async function pixels(buf) {
    const img = await loadImage(buf);
    const c = createCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    return { width: img.width, height: img.height, data: c.getContext('2d').getImageData(0, 0, img.width, img.height).data };
}

/** How far apart two pictures are: the mean difference a channel (0–255) and the share of pixels that differ by more than 64. */
function difference(a, b) {
    const w = Math.min(a.width, b.width), hh = Math.min(a.height, b.height);
    let sum = 0, far = 0;
    for (let y = 0; y < hh; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * a.width + x) * 4, j = (y * b.width + x) * 4;
            let most = 0;
            for (let k = 0; k < 4; k++) { const d = Math.abs(a.data[i + k] - b.data[j + k]); sum += d; most = Math.max(most, d); }
            if (most > 64) far++;
        }
    }
    return { mean: sum / (w * hh * 4), far: far / (w * hh) };
}

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-text-pictures-'));
    const gw = await startApp('gateway', { DATA_DIR: path.join(tmp, 'gw'), OV_DOMAINS_URL: 'http://127.0.0.1:9/api/domains', OV_REGISTRY_URL: 'http://127.0.0.1:9/registry' });
    let ip = 1;
    const run = async (id, input) => {
        const r = await fetch(`${gw.base}/api/v1/tools/${id}/run`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.9.${ip++}` }, body: JSON.stringify({ input }),
        });
        return { status: r.status, body: await r.json() };
    };
    const picture = async (id, input) => {
        const r = await run(id, input);
        assert.strictEqual(r.status, 200, `${id} ${JSON.stringify(input)}: ${JSON.stringify(r.body).slice(0, 300)}`);
        assert.strictEqual(r.body.state, 'succeeded');
        return r.body.result.data;
    };
    let compared = 0;
    try {
        // ── Every example runs as it stands, and answers the PNG it says ──
        for (const id of MAKERS) {
            const d = await picture(id, spec(id).example.input);
            const png = Buffer.from(d.image, 'base64');
            assert.strictEqual(png.subarray(1, 4).toString(), 'PNG', `${id}: a PNG`);
            assert.deepStrictEqual([d.mime, png.readUInt32BE(16), png.readUInt32BE(20)], ['image/png', d.width, d.height], `${id}: its size is the picture's`);
            assert.match(d.name, /\.png$/);
        }
        // The thumbnail without a picture is the page's colour; JPEG where the page has it.
        const plain = await pixels(Buffer.from((await picture('thumbnail', { text: '', background: '#123456' })).image, 'base64'));
        assert.deepStrictEqual([plain.width, plain.height, ...plain.data.subarray(0, 4)], [1280, 720, 0x12, 0x34, 0x56, 255], 'thumbnail: the colour, at the page\'s size');
        const jpeg = await picture('watermark', { image: `data:image/jpeg;base64,${PHOTO}`, format: 'jpeg' });
        assert.deepStrictEqual([jpeg.mime, jpeg.width, jpeg.height, jpeg.name], ['image/jpeg', 480, 270, 'watermarked.jpeg'], 'watermark: a data: URL in, a JPEG the picture\'s size out');
        // The transparent maker's corners are see-through; the badge's are not where its shape is square.
        assert.strictEqual((await pixels(Buffer.from((await picture('transparent', {})).image, 'base64'))).data[3], 0, 'transparent: a see-through corner');
        const square = await pixels(Buffer.from((await picture('badge', { shape: 'rect' })).image, 'base64'));
        assert.deepStrictEqual([...square.data.subarray(0, 4)], [0xc0, 0x96, 0x5c, 255], 'badge: the page\'s gold to the corner');
        // WebP where the page has it
        const webp = await picture('title', { text: 'Hi', format: 'webp' });
        const wb = Buffer.from(webp.image, 'base64');
        assert.deepStrictEqual([webp.mime, wb.subarray(0, 4).toString(), wb.subarray(8, 12).toString(), webp.name], ['image/webp', 'RIFF', 'WEBP', 'hi.webp']);

        // ── Refused, in words ──
        for (const [id, input, says] of [
            ['title', { text: 'Tick ✓' }, /“✓” cannot be drawn: the fonts have Latin letters/],
            ['logo', { text: 'a\nb\nc\nd\ne\nf\ng' }, /At most 6 lines/],
            ['title', { text: 'W'.repeat(200), fontSize: 200 }, new RegExp(`the most is ${MAX_SIDE} a side`)],
        ]) {
            const r = await run(id, input);
            const e = r.body.error || {};
            assert.deepStrictEqual([r.body.state, e.status, e.code], ['failed', 422, 'tools.input.invalid'], `${id} ${JSON.stringify(input).slice(0, 40)}: ${JSON.stringify(r.body).slice(0, 200)}`);
            assert.match(e.detail, says);
        }
        for (const [id, input, says] of [
            ['watermark', { image: Buffer.alloc(MAX_IMAGE_BYTES + 1024, 7).toString('base64') }, /the most is 700 KB/],
            ['watermark', { image: Buffer.from('GIF89a, or any other file at all').toString('base64') }, /a PNG, JPEG or WebP picture/],
            ['thumbnail', { image: claiming(20000, 20000) }, new RegExp(`20000 × 20000 pixels; the most is ${MAX_SIDE} a side`)],
            ['thumbnail', { image: claiming(4000, 4000) }, /4000 × 4000 pixels; the most is 4096 a side and 8 million pixels/],
        ]) {
            const r = await run(id, input);
            const e = r.body.error || {};
            assert.deepStrictEqual([e.status, e.code], [422, 'tools.input.invalid'], `${id}: ${JSON.stringify(r.body).slice(0, 200)}`);
            assert.match(e.detail, says);
        }
        for (const [id, input] of [['wordmark', { font: 'Comic Sans MS' }], ['badge', { fontSize: 121 }], ['title', { background: 'red' }], ['logo', { preset: 'nope' }],
            ['watermark', { text: 'x' }], ['watermark', { image: PHOTO, position: 'middle' }], ['thumbnail', { text: 'two\nlines' }], ['thumbnail', { font: 'Impact' }], ['thumbnail', { size: '4096x4096' }]]) {
            const r = await run(id, input);
            assert.deepStrictEqual([r.status, r.body.code], [422, 'tools.input.invalid'], `${id} ${JSON.stringify(input)}`);
        }

        // ── The page's picture in Chrome is the API's for the same input ──
        if (!chrome) console.log('picture makers: Chrome not found, the page comparison is skipped');
        else {
            const server = await pageServer();
            const browser = await h.launch({ tmpDir: fs.mkdtempSync(path.join(tmp, 'chrome-')) });
            try {
                for (const c of CASES) {
                    const page = await h.openPage(browser, await browser.newContext(), { width: 1280, height: 900, block: ['https://*'] });
                    await page.goto(`http://127.0.0.1:${server.address().port}/${c.page}`, { maxMs: 10000, quietMs: 300 });
                    const url = await page.evaluate(`(async () => { await document.fonts.ready; ${c.js} return got; })()`, 15000);
                    await page.close();
                    assert.ok(/^data:image\/png;base64,/.test(url || ''), `${c.page}: the page's Download gave a PNG`);
                    const inPage = await pixels(Buffer.from(url.split(',')[1], 'base64'));
                    const d = await picture(c.id, c.input);
                    const byApi = await pixels(Buffer.from(d.image, 'base64'));
                    const label = `${c.id} ${JSON.stringify({ ...c.input, image: c.input.image && '…' })}: page ${inPage.width}×${inPage.height}, API ${byApi.width}×${byApi.height}`;
                    assert.ok(Math.abs(inPage.width - byApi.width) <= 1 && Math.abs(inPage.height - byApi.height) <= 1, `${label}: the same size`);
                    const diff = difference(inPage, byApi);
                    assert.ok(diff.mean < 1.5 && diff.far < 0.01, `${label}: the same picture (mean difference ${diff.mean.toFixed(2)}, ${(diff.far * 100).toFixed(2)} % of pixels far apart)`);
                    compared++;
                }
            } finally { await browser.close(); server.close(); }
        }

        const health = await (await fetch(`${gw.base}/api/health`)).json();
        assert.ok(health.run.picture_engines.completed >= MAKERS.length + 4, `the pictures lane drew them: ${JSON.stringify(health.run.picture_engines)}`);
        assert.strictEqual(health.run.picture_engines.size || 1, 1);
    } finally {
        await gw.kill('SIGTERM');
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log(`picture makers by API: ${MAKERS.length} makers, examples run, refusals say why${compared ? `, ${compared} pictures match their page's in Chrome` : ''}`);
})().catch((err) => { console.error(err); process.exit(1); });
