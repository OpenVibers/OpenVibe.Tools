'use strict';
// ═══════════════════════════════════════════════════════════════
// Logo.OpenVibe — the picture makers for the run API: logo, wordmark, title, badge and transparent, and the
// thumbnail and watermark makers, which draw over a picture of the caller's own (base64, measured before it is decoded).
//
// The same drawing as the pages: public/js/logo-engine.js (its render() and each page's fields → options,
// E.makers) on a Node canvas (@napi-rs/canvas, Skia as in Chrome). These run in the gateway's engine
// pool, in a lane of one worker (server/engines.js LANES): the run's timeoutMs stops it, the worker has
// a heap limit, and a picture bigger than MAX_SIDE a side or MAX_PIXELS is refused before it is drawn.
// Fonts are our own files only (apps/text/fonts: openvibe.design's woff2 files, the ones the pages
// load), so text is held to the Latin letters those files have. Nothing here touches the network.
// ═══════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const E = require('../public/js/logo-engine');
const { detect, pictureSize } = require('../../_shared/guard/sniff');

const FONTS_DIR = path.join(__dirname, '..', 'fonts');
const MAX_SIDE = 4096;
const MAX_PIXELS = 8 * 1024 * 1024;
const MAX_LINES = 6;
// What the latin font files hold: printable ASCII and Latin-1, and a line break.
const DRAWABLE = /^[\n\u0020-\u007e\u00a0-\u00ff]*$/;
const MIME = { png: 'image/png', webp: 'image/webp', jpeg: 'image/jpeg' };
// A picture of the caller's own (the thumbnail's background, the picture to watermark): base64 in the input.
const MAX_IMAGE_BYTES = 700 * 1024;
const MAX_IMAGE_CHARS = 960000;   // its base64, with a data: URL prefix and line breaks
const READS = ['image/png', 'image/jpeg', 'image/webp'];

class PictureError extends Error {
    constructor(message) { super(message); this.status = 422; this.code = 'tools.input.invalid'; }
}

let canvasLib = null;
const registered = new Set();

/**
 * The name one font file is registered under: "<family> <weight>", the weight the browser would pick from
 * the family's files (CSS matching: above 500 the next heavier first, else the next lighter). One name a
 * file, once a worker: given several files under one family name, the canvas draws the same one for every weight.
 */
function face(family, weight) {
    if (!canvasLib) canvasLib = require('@napi-rs/canvas');
    const dir = path.join(FONTS_DIR, family.toLowerCase().replace(/\s+/g, '-'));
    const have = fs.readdirSync(dir).map((n) => Number((/-(\d00)-normal\.woff2$/.exec(n) || [])[1])).filter(Boolean);
    const up = have.filter((w) => w > weight).sort((a, b) => a - b), down = have.filter((w) => w < weight).sort((a, b) => b - a);
    const w = have.includes(weight) ? weight : (weight > 500 ? [...up, ...down] : [...down, ...up])[0];
    const name = `${family} ${w}`;
    if (!registered.has(name)) {
        canvasLib.GlobalFonts.registerFromPath(path.join(dir, `${path.basename(dir)}-latin-${w}-normal.woff2`), name);
        registered.add(name);
    }
    return name;
}

function limit(width, height) {
    if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
        throw new PictureError(`The picture would be ${width} × ${height} pixels; the most is ${MAX_SIDE} a side and ${MAX_PIXELS / 1024 / 1024} million pixels. Use fewer letters a line or a smaller size.`);
    }
}

/**
 * The caller's picture, decoded only once it is known to be small enough: the base64's length first, then the
 * bytes, then the width and height from the file's header.
 */
async function ownPicture(image) {
    const s = String(image);
    if (s.length > MAX_IMAGE_CHARS) throw new PictureError(`The picture may be up to ${MAX_IMAGE_BYTES / 1024} KB.`);
    const buf = Buffer.from(s.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, ''), 'base64');
    if (buf.length > MAX_IMAGE_BYTES) throw new PictureError(`The picture is ${Math.round(buf.length / 1024)} KB; the most is ${MAX_IMAGE_BYTES / 1024} KB. Make it smaller.`);
    const kind = detect(buf);
    if (!kind || !READS.includes(kind.mime)) throw new PictureError('image is a PNG, JPEG or WebP picture as base64 (a data: URL is fine).');
    const size = pictureSize(buf, kind.mime);
    if (!size || !size.width || !size.height) throw new PictureError('The picture\'s size cannot be read: the file is cut short or damaged.');
    limit(size.width, size.height);
    if (!canvasLib) canvasLib = require('@napi-rs/canvas');
    try { return await canvasLib.loadImage(buf); } catch { throw new PictureError('That picture could not be opened.'); }
}

function answer(canvas, format, name) {
    const image = format === 'png' ? canvas.toBuffer(MIME.png) : canvas.toBuffer(MIME[format], 92);
    return { data: { image: image.toString('base64'), mime: MIME[format], width: canvas.width, height: canvas.height, name: `${name}.${format}` } };
}

function drawable(label, t) {
    const bad = [...t].find((c) => c === '\n' || !DRAWABLE.test(c));
    if (bad) throw new PictureError(bad === '\n' ? `${label} is one line.` : `“${bad}” cannot be drawn: the fonts have Latin letters, digits and common signs only.`);
}

const slug = (t, n) => t.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().slice(0, n);

/**
 * One maker: its defaults (the page's fields as it opens), the page's download name, and the fields a
 * choice sets on the page before the caller's own (the title's preset, the badge's shape).
 */
function maker(id, defaults, name, chosen = () => ({})) {
    return async (input) => {
        const f = { ...defaults, ...chosen({ ...defaults, ...input }), ...input };
        const text = f.text || defaults.text;
        const bad = [...text].find((c) => !DRAWABLE.test(c));
        if (bad) throw new PictureError(`“${bad}” cannot be drawn: the fonts have Latin letters, digits and common signs only.`);
        if (text.split('\n').length > MAX_LINES) throw new PictureError(`At most ${MAX_LINES} lines.`);
        if (f.fontWeight !== undefined) f.fontWeight = String(f.fontWeight);
        const opts = E.makers[id](f);
        const family = opts.font || 'Inter';
        const font = face(family, Number(opts.fontWeight || 700));
        const canvas = canvasLib.createCanvas(1, 1);
        await E.render(canvas, text, { ...opts, font, limit });
        const format = input.format || 'png';
        const image = format === 'webp' ? canvas.toBuffer(MIME.webp, 92) : canvas.toBuffer(MIME.png);
        return { data: { image: image.toString('base64'), mime: MIME[format], width: canvas.width, height: canvas.height, font: family, name: `${name(text, f)}.${format}` } };
    };
}

const ENGINES = {
    logo: maker('logo', { text: 'Logo.OpenVibe', preset: 'gold' }, () => 'openvibe-logo'),
    wordmark: maker('wordmark', { text: 'openvibe tools', font: 'Inter', fontWeight: 700, color: '#ffffff' },
        (t, f) => `${slug(t, 30)}-${f.font.replace(/\s+/g, '-').toLowerCase()}`),
    transparent: maker('transparent', { text: 'TRANSPARENT', font: 'Inter', fontSize: 96, fontWeight: 700, color: '#ffffff' }, (t) => `${slug(t, 30)}-transparent`),
    title: maker('title', {
        text: 'OPENVIBE TOOLS', preset: 'neon', font: 'Inter', fontSize: 72, fontWeight: 700, color: '#ffffff', background: 'transparent',
        strokeColor: '#000000', strokeWidth: 0, shadowColor: '#000000', shadowBlur: 0, padding: 40,
    }, (t) => slug(t, 40), (f) => E.presetFields(f.preset)),
    badge: maker('badge', {
        text: 'NEW', font: 'Inter', fontSize: 48, color: '#0b0c12', background: '#c0965c', shape: 'roundedRect', radius: 16, padding: 30,
        strokeColor: '#000000', strokeWidth: 0,
    }, (t) => `badge-${slug(t, 30)}`, (f) => ({ radius: { pill: 50, rect: 0 }[f.shape] ?? 16 })),
};

// The thumbnail: the page's fields (logo-engine.js thumbnail.defaults), over the caller's picture or a colour.
ENGINES.thumbnail = async (input) => {
    const f = { ...E.thumbnail.defaults, ...input };
    drawable('text', f.text); drawable('subtitle', f.subtitle);
    const image = input.image ? await ownPicture(input.image) : null;
    face('Inter', 700);   // registers the subtitle's face (and loads the canvas library)
    const canvas = canvasLib.createCanvas(1, 1);
    await E.renderThumbnail(canvas, image, f, { title: face(f.font, 900), subtitle: face('Inter', 700) });
    return answer(canvas, input.format || 'png', `thumbnail-${f.size}`);
};
// The watermark: the page's fields (logo-engine.js watermark.defaults) on the caller's picture, as big as it is.
ENGINES.watermark = async (input) => {
    const o = E.watermarkOptions(input);
    drawable('text', o.text);
    const image = await ownPicture(input.image);
    const canvas = canvasLib.createCanvas(1, 1);
    await E.renderWatermark(canvas, image, o.text, { ...o, face: face(o.font, 400) });
    return answer(canvas, input.format || 'png', 'watermarked');
};

const LANES = Object.fromEntries(Object.keys(ENGINES).map((id) => [id, 'pictures']));

module.exports = { ENGINES, LANES, MAX_SIDE, MAX_PIXELS, MAX_LINES, MAX_IMAGE_BYTES, MAX_IMAGE_CHARS, FONTS_DIR };
