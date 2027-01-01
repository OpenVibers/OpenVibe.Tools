'use strict';
/**
 * The drawn text stands in the middle of its picture, in every font the makers have: as much space over the capitals as
 * under them, letters with a tail or an accent not cut off, and a pill with round ends. (Seen on the badge, 12-31: the
 * text hung from the top of its line.)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ENGINES, FONTS_DIR } = require('../server/pictures');

async function pixels(data) {
    const img = await loadImage(Buffer.from(data.image, 'base64')), c = createCanvas(img.width, img.height), ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, at: ctx.getImageData(0, 0, img.width, img.height).data };
}
/** The first and the last row with something drawn. */
function rows({ w, h, at }) {
    const inked = (y) => { for (let x = 0; x < w; x++) if (at[(y * w + x) * 4 + 3] > 60) return true; return false; };
    let top = 0, bottom = h - 1;
    while (top < h && !inked(top)) top++;
    while (bottom > top && !inked(bottom)) bottom--;
    return { over: top, under: h - 1 - bottom };
}

(async () => {
    const fonts = fs.readdirSync(FONTS_DIR).filter((d) => fs.statSync(path.join(FONTS_DIR, d)).isDirectory());
    assert.ok(fonts.length > 20, `the makers' fonts (${fonts.length})`);
    const off = [];
    for (const font of fonts) {
        const one = rows(await pixels((await ENGINES.transparent({ text: 'HEH', font, fontSize: 96 })).data));
        if (Math.abs(one.over - one.under) > 3) off.push(`${font}: ${one.over} over, ${one.under} under`);
        const two = rows(await pixels((await ENGINES.transparent({ text: 'HEH\nHEH', font, fontSize: 60 })).data));
        if (Math.abs(two.over - two.under) > 3) off.push(`${font}, two lines: ${two.over} over, ${two.under} under`);
        const tails = rows(await pixels((await ENGINES.title({ text: 'ÉgjpqyÇ', font, preset: 'minimal', padding: 10, shadowBlur: 0 })).data));
        if (tails.over < 1 || tails.under < 1) off.push(`${font}: cut off (${tails.over} over, ${tails.under} under)`);
    }
    assert.deepStrictEqual(off, [], 'in the middle in every font');
    console.log(`  ✓ ${fonts.length} fonts: one line and two stand in the middle, tails and accents whole`);

    const pill = await pixels((await ENGINES.badge({ text: 'NEW', shape: 'pill', background: '#3498db', color: '#ffffff' })).data);
    const first = (y) => { for (let x = 0; x < pill.w; x++) if (pill.at[(y * pill.w + x) * 4 + 3] > 128) return x; return pill.w; };
    const r = pill.h / 2, want = (y) => r - Math.sqrt(r * r - (r - y) * (r - y));
    for (const y of [4, 12, 24, Math.round(r)]) assert.ok(Math.abs(first(y) - want(y)) <= 3, `a pill's end is half a circle (row ${y}: ${first(y)}, ${want(y).toFixed(1)} wanted)`);
    console.log('  ✓ a pill has round ends');

    const ring = await pixels((await ENGINES.badge({ text: 'A WIDE WORD', shape: 'circle', background: '#8e44ad', color: '#ffffff' })).data);
    const solid = (x, y) => ring.at[(y * ring.w + x) * 4 + 3] > 128, half = Math.floor(ring.w / 2);
    assert.strictEqual(ring.w, ring.h, 'a circle stands in a square');
    assert.ok(solid(half, 1) && solid(half, ring.h - 2) && solid(1, half) && solid(ring.w - 2, half), 'it reaches all four sides');
    assert.ok(!solid(Math.round(ring.w * 0.1), 2) && !solid(Math.round(ring.w * 0.25), 2), 'and is not cut off at the top');
    console.log('  ✓ a circle is a whole circle');
})().catch((e) => { console.error(e); process.exit(1); });
