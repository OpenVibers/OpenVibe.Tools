'use strict';
// The real Node-side Badge maker draws the same engine as the page. Synthetic text only.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { ENGINES } = require('../server/pictures');

async function draw(extra) {
    const { data } = await ENGINES.badge({ text: 'NEW', shape: 'roundedRect', background: '#3498db', color: '#ffffff', ...extra });
    const image = await loadImage(Buffer.from(data.image, 'base64'));
    const canvas = createCanvas(image.width, image.height), ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { width: w, height: h } = canvas;
    const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    const digest = createHash('sha256').update(ctx.getImageData(0,0,w,h).data).digest('hex');
    return { w, h, digest, corners: [at(0,0), at(w-1,0), at(0,h-1), at(w-1,h-1)], middle: at(Math.floor(w/2), 0) };
}

(async () => {
    const omitted = await draw({});
    const sixteen = await draw({ radius: 16 });
    const positive = await draw({ radius: 32 });
    assert.deepEqual(omitted, sixteen, 'omitted radius retains the default');
    assert.deepEqual(sixteen.corners.map(p=>p[3]), [0,0,0,0], '16 keeps rounded corners');
    assert.deepEqual(positive.corners.map(p=>p[3]), [0,0,0,0], '32 keeps rounded corners');
    const zero = await draw({ radius: 0 });
    assert.deepEqual(zero.corners, Array(4).fill([52,152,219,255]), 'explicit zero fills all four square corners');
    assert.deepEqual(zero, await draw({ shape: 'rect', radius: 16 }), 'Rounded at zero has the same pixels as Square');
    assert.deepEqual([zero.w,zero.h,zero.middle], [sixteen.w,sixteen.h,sixteen.middle], 'only the corners change');
    console.log('badge-radius-zero: omitted, 16 and 32 rounded; explicit 0 square on the real maker');
})().catch(e=>{console.error(e);process.exit(1)});
