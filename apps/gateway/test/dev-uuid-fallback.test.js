'use strict';
// 12-11 (the owner: "any other browser compatibility issues"): crypto.randomUUID is missing on older Safari and
// WebViews, and the UUID tool called it bare. It makes the same v4 ids from getRandomValues there.
const assert = require('assert');
const E = require('../public/js/dev-engine.js');

const ids = E.uuids(5).split('\n');
assert.strictEqual(ids.length, 5);
assert.ok(ids.every(E.isUuid), 'v4 ids with randomUUID');
const had = globalThis.crypto.randomUUID;
globalThis.crypto.randomUUID = undefined;
try {
    const old = E.uuids(20).split('\n');
    assert.ok(old.every(E.isUuid), `v4 ids without randomUUID: ${old[0]}`);
    assert.strictEqual(new Set(old).size, 20, 'all different');
} finally { globalThis.crypto.randomUUID = had; }
console.log('dev-uuid-fallback: the UUID tool works without crypto.randomUUID');
