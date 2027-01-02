'use strict';
// While the usage database is down, each home/twin hit used to retry the query, because only successes
// were memoised. A failed read is now memoised for the same minute as a success: repeated hits in that
// minute cost no query and still say the uses are unavailable, and the next minute tries again.
const assert = require('assert');
const express = require('express');
const { createDiscovery } = require('../server/registry/discovery');

(async () => {
    let at = Date.parse('2026-11-09T10:30:00Z');
    let calls = 0;
    let down = true;
    const db = {
        many: async () => {
            calls += 1;
            if (down) throw new Error('usage db down');
            return [];
        },
    };
    const registry = { get: () => ({ tools: [], updated: 1 }) };
    const discovery = createDiscovery({ db, registry, now: () => at });

    for (let i = 0; i < 3; i++) await assert.rejects(discovery.snapshot(), /usage db down/, 'each hit still fails while the usage db is down');
    assert.strictEqual(calls, 1, 'a failed usage read is memoised, not retried on every hit');

    const app = express();
    app.use(discovery.router());
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => srv.once('listening', resolve));
    try {
        for (let i = 0; i < 2; i++) {
            const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/v1/tools/popular`);
            assert.strictEqual(res.status, 503, 'a memoised failure still answers unavailable');
            assert.strictEqual(res.headers.get('cache-control'), 'no-store');
            assert.deepStrictEqual(await res.json(), { error: 'Tool usage is temporarily unavailable.' });
        }
        assert.strictEqual(calls, 1, 'router hits in the same minute cost no further query');
    } finally { srv.close(); }

    at += 60001;
    await assert.rejects(discovery.snapshot(), /usage db down/);
    assert.strictEqual(calls, 2, 'the failed read is retried after its minute, not stuck forever');

    down = false;
    at += 60001;
    assert.strictEqual((await discovery.snapshot()).available, true, 'a recovered usage db is read again');
    assert.strictEqual(calls, 3);
    await discovery.snapshot();
    assert.strictEqual(calls, 3, 'a success after recovery is memoised as before');

    console.log('discovery failures: one query per minute while the usage db is down, retried after, recovered when it returns passed');
})().catch((e) => { console.error(e); process.exit(1); });
