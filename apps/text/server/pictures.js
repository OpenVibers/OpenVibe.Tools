'use strict';
// ═══════════════════════════════════════════════════════════════
// Logo.OpenVibe — the picture makers for the run API: logo, wordmark, title, badge and transparent.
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

const FONTS_DIR = path.join(__dirname, '..', 'fonts');
const MAX_SIDE = 4096;
const MAX_PIXELS = 8 * 1024 * 1024;
const MAX_LINES = 6;
// What the latin font files hold: printable ASCII and Latin-1, and a line break.
const DRAWABLE = /^[\n\u0020-\u007e\u00a0-\u00ff]*$/;
const MIME = { png: 'image/png', webp: 'image/webp' };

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

const LANES = Object.fromEntries(Object.keys(ENGINES).map((id) => [id, 'pictures']));

module.exports = { ENGINES, LANES, MAX_SIDE, MAX_PIXELS, MAX_LINES, FONTS_DIR };
