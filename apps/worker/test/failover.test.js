'use strict';
// A node's failure tells why, and a failure that is not the person's fault goes to another node, then the host.
// Real hub on 127.0.0.1, fake workers speaking the signed protocol, the real router and placement.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const WebSocket = require('../../gateway/node_modules/ws');
const { hash, sign } = require('../server/protocol');
const { createRuntime, failure } = require('../server/runtime');
const { createHub } = require('../../gateway/server/workers/hub');
const { createRouter } = require('../../gateway/server/workers/router');
const { executePlaced } = require('../../_shared/jobs/placement');
const { ownerGuard } = require('../../gateway/server/workers/owner');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const E = (message, fields) => Object.assign(new Error(message), fields);
(async () => {
    // The node decides whose fault it is, as the host would.
    assert.deepEqual(failure(E('spawn qpdf ENOENT', { code: 'ENOENT' })), { error: 'worker.fault' }, 'missing program');
    assert.deepEqual(failure(E('no space left on device', { code: 'ENOSPC' })), { error: 'worker.fault' }, 'disk');
    assert.deepEqual(failure(E('The tool stopped unexpectedly while working on this file.', { status: 500, code: 'tools.job.failed' })), { error: 'worker.fault' }, 'crash');
    assert.deepEqual(failure(E('needs more memory', { status: 413, code: 'tools.input.too_large', expose: true, guardReason: 'memory' })), { error: 'worker.fault' }, 'the node\'s memory');
    assert.deepEqual(failure(E('result exceeds worker transfer limit', { code: 'worker.transfer_limit' })), { error: 'worker.transfer_limit' });
    assert.deepEqual(failure(E('Could not read /tmp/ov-tools-job-1/0.png\n', { status: 422, code: 'tools.input.unreadable' })), { error: 'worker.client', problem: { status: 422, code: 'tools.input.unreadable', detail: 'Could not read [file]' } });
    assert.deepEqual(failure(E('Pick at least two files.', { status: 422, expose: true })).problem, { status: 422, code: 'tools.job.failed', detail: 'Pick at least two files.' });
    assert.deepEqual(failure(E('cancelled', { status: 409, code: 'tools.job.cancelled' })), { error: 'worker.fault' });
    const slow = { minFiles: 1, maxFiles: 1, timeoutMs: 20, validate: () => null, run: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(E('Bad file', { status: 422, code: 'tools.input.unreadable' })))) };
    const runtime = createRuntime({ registry: { defs: new Map([['img.process', slow]]), close: async () => {} }, slots: 1 });
    const timedOut = await runtime.run({ id: crypto.randomBytes(16).toString('hex'), type: 'img.process', input: {}, files: [{ bytes: PNG.toString('base64') }] }).catch(e => e);
    assert.deepEqual(failure(timedOut), { error: 'worker.fault' }, 'the node\'s own time limit is never the person\'s fault');
    await runtime.close();

    // No default owner: unset, the owner routes stay closed even for the old account name.
    const saved = process.env.OWNER_USERNAME; delete process.env.OWNER_USERNAME;
    let status = 0, admitted = false;
    await ownerGuard({ verify: async () => ({ username: 'goosely' }), extractToken: () => 't', origin: 'https://openvibe.tools' })({ method: 'GET', headers: {} }, { set() {}, status(n) { status = n; return this; }, json() {} }, () => { admitted = true; });
    assert.equal(status, 403); assert.equal(admitted, false);
    if (saved !== undefined) process.env.OWNER_USERNAME = saved;

    const keys = new Map();
    const hub = createHub({ WebSocketServer: WebSocket.WebSocketServer, store: { lookup: async id => keys.has(id) ? { token_hash: keys.get(id), location: 'home', draining: false } : null } });
    const server = http.createServer();
    server.on('upgrade', (req, sock, head) => hub.upgrade(req, sock, head));
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const url = `ws://127.0.0.1:${server.address().port}/api/v1/workers/connect`;
    const seen = [], cancels = [], replies = new Map();
    async function worker(name) {
        const token = crypto.randomBytes(32).toString('base64url'), id = `wrk_${crypto.createHash('sha256').update(name).digest('hex').slice(0, 24)}`;
        keys.set(id, hash(token));
        const ws = new WebSocket(url, { headers: sign(token, id) });
        await once(ws, 'open');
        ws.on('message', raw => {
            const m = JSON.parse(String(raw));
            if (m.type === 'cancel') cancels.push(name);
            if (m.type !== 'job') return;
            seen.push(name);
            const reply = typeof replies.get(name) === 'function' ? replies.get(name)(name) : replies.get(name);
            if (reply) ws.send(JSON.stringify({ type: 'result', id: m.id, ...reply }));
        });
        ws.send(JSON.stringify({ type: 'status', tools: ['img.process:convert'], capabilities: ['img.process'], slots: 2, free: 2, load: 0 }));
        await once(ws, 'message'); // the hub's heartbeat answers the status
        return { id, ws };
    }
    const a = await worker('a'), b = await worker('b');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tools-failover-test-'));
    try {
        const file = path.join(dir, 'input.png'); await fs.writeFile(file, PNG);
        const row = { id: 'job', type: 'img.process', state: 'running', input_json: '{"tool":"convert"}', files_json: JSON.stringify([{ name: 'input.png', _path: file }]), execution_prefer: 'auto', attempts: 1 };
        const router = createRouter({ hub, store: { routing: async () => ({ enabled: true, worker_order: '["home","host"]' }) }, db: { prepare: () => ({ get: async () => row, run: async () => {} }) } });
        let hostRuns = 0;
        const def = { run: async () => { hostRuns++; return { files: [], data: { on: 'host' } }; } };
        const place = (signal = new AbortController().signal) => executePlaced({ row, def, receipt: {}, context: { signal, outDir: dir }, request: (id, s) => router.route(id, s) });
        const fault = { ok: false, error: 'worker.fault' }, client = { ok: false, error: 'worker.client', problem: { status: 422, code: 'tools.input.unreadable', detail: 'This image could not be read.' } };
        const reset = (ra, rb) => { seen.length = 0; hostRuns = 0; replies.set('a', ra); replies.set('b', rb); };

        // The person's fault: the tool's sentence and code, as the host says them; nobody else runs it.
        reset(client, client);
        const err = await place().catch(e => e);
        assert.equal(err.message, 'This image could not be read.'); assert.equal(err.code, 'tools.input.unreadable'); assert.equal(err.status, 422); assert.equal(err.expose, true);
        assert.equal(seen.length, 1); assert.equal(hostRuns, 0);

        // The node's fault (a missing program): the second node runs it.
        let calls = 0;
        const firstFails = name => calls++ === 0 ? fault : { ok: true, result: { files: [], data: { on: name } } };
        reset(firstFails, firstFails);
        const second = await place();
        assert.equal(seen.length, 2); assert.notEqual(seen[0], seen[1]); assert.equal(second.data.on, seen[1]); assert.equal(hostRuns, 0);
        assert.deepEqual(second.data.execution.attempts.map(x => x.state), ['failed', 'succeeded']);

        // Both nodes fail, one with an old worker's bare error, one with a broken problem: then the host.
        reset({ ok: false, error: 'worker job failed' }, { ok: false, error: 'worker.client', problem: { status: 500, code: 'tools.job.failed', detail: 'x' } });
        const hosted = await place();
        assert.equal(seen.length, 2); assert.equal(hostRuns, 1); assert.equal(hosted.data.on, 'host');
        assert.deepEqual(hosted.data.execution.attempts.map(x => [x.location, x.state]), [['home', 'failed'], ['home', 'failed'], ['host', 'succeeded']]);

        // Cancel while a node works: the node is told, and the job goes nowhere else.
        reset(null, null);
        const ctrl = new AbortController();
        const cancelled = place(ctrl.signal).catch(e => e);
        await new Promise(r => setTimeout(r, 50)); ctrl.abort();
        await cancelled; await new Promise(r => setTimeout(r, 20));
        assert.equal(seen.length, 1); assert.deepEqual(cancels, seen); assert.equal(hostRuns, 0);
        console.log('failover: reasons, second worker, host, old workers, cancel and a closed owner default passed');
    } finally {
        a.ws.terminate(); b.ws.terminate(); hub.close(); await new Promise(r => server.close(r));
        await fs.rm(dir, { recursive: true, force: true });
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
