'use strict';
// The ZIP from draw.js reserves every name it generates, so no two entries ever share a name and extracting
// the ZIP cannot overwrite one code with another: values SKU, SKU, SKU-2 must not yield two sku-2.png files.

const assert = require('assert');
const D = require('../public/js/codes/draw.js');

/** The entries of a stored ZIP → [{ name, data }] in order. */
function unzip(buf) {
    const out = [];
    for (let o = 0; buf.readUInt32LE(o) === 0x04034b50;) {
        const size = buf.readUInt32LE(o + 18), nameLen = buf.readUInt16LE(o + 26), extra = buf.readUInt16LE(o + 28);
        const name = buf.toString('utf8', o + 30, o + 30 + nameLen);
        const at = o + 30 + nameLen + extra;
        out.push({ name, data: buf.toString('utf8', at, at + size) });
        o = at + size;
    }
    return out;
}

/** File names for values the way the bulk page and API make them: `${slug(value)}.png`. */
const filesFor = (values) => values.map((value, i) => ({ name: `${D.slug(value)}.png`, data: `code-${i + 1}` }));
const namesOf = (values) => unzip(Buffer.from(D.zip(filesFor(values)))).map((f) => f.name);

// The reported order: the second SKU generates sku-2.png, so the literal SKU-2 must be reserved against it.
assert.deepStrictEqual(namesOf(['SKU', 'SKU', 'SKU-2']), ['sku.png', 'sku-2.png', 'sku-2-2.png'], 'SKU, SKU, SKU-2: no two sku-2.png entries');
assert.deepStrictEqual(unzip(Buffer.from(D.zip(filesFor(['SKU', 'SKU', 'SKU-2'])))).map((f) => f.data), ['code-1', 'code-2', 'code-3'], 'each entry keeps its own code');

// The other order: SKU-2 comes first, so the second SKU must skip the name it already holds.
assert.deepStrictEqual(namesOf(['SKU', 'SKU-2', 'SKU']), ['sku.png', 'sku-2.png', 'sku-3.png'], 'SKU, SKU-2, SKU: the duplicate skips the taken name');

// Plain repeats keep the names they have always had.
assert.deepStrictEqual(namesOf(['SKU', 'SKU', 'SKU']), ['sku.png', 'sku-2.png', 'sku-3.png'], 'SKU three times: -2, -3 as before');

// A name with no extension gets the same treatment.
assert.deepStrictEqual(
    unzip(Buffer.from(D.zip([{ name: 'SKU', data: 'code-1' }, { name: 'SKU', data: 'code-2' }, { name: 'SKU-2', data: 'code-3' }]))).map((f) => f.name),
    ['SKU', 'SKU-2', 'SKU-2-2'], 'no extension: a later literal SKU-2 does not collide either');

// Names are reserved without regard to case.
const mixed = unzip(Buffer.from(D.zip([
    { name: 'SKU.PNG', data: 'code-1' },
    { name: 'SKU-2.PNG', data: 'code-2' },
    { name: 'sku.png', data: 'code-3' },
])));
assert.deepStrictEqual(mixed.map((f) => f.name), ['SKU.PNG', 'SKU-2.PNG', 'sku-3.png'], 'mixed case: the duplicate skips SKU-2.PNG');

for (const entries of [namesOf(['SKU', 'SKU', 'SKU-2']), namesOf(['SKU', 'SKU-2', 'SKU'])]) {
    assert.strictEqual(new Set(entries.map((n) => n.toLowerCase())).size, entries.length, `every name distinct: ${entries.join(', ')}`);
}

console.log('codes ZIP: generated names are reserved, in both orders and without regard to case: all checks passed');
