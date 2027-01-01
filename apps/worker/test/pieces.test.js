'use strict';
// Files over 16 MiB go to a node in checksummed pieces and come back the same way, only when that is faster.
// Real hub and router on 127.0.0.1, the real worker connection and runtime, the real placement on the satellite side.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const WebSocket = require('../../gateway/node_modules/ws');
const express = require('../../gateway/node_modules/express');
const { hash, sign } = require('../server/protocol');
const pieces = require('../server/pieces');
const { createRuntime } = require('../server/runtime');
const { serve } = require('../server/index');
const { createHub } = require('../../gateway/server/workers/hub');
const { createRouter } = require('../../gateway/server/workers/router');
const { createMeasure, decide } = require('../../gateway/server/workers/measure');
const { executePlaced } = require('../../_shared/jobs/placement');
const MiB = 1024 * 1024;
const tick = ms => new Promise(r => setTimeout(r, ms));
async function bigWav(file, mib) { // written a MiB at a time: the test itself never holds the file
    const fh = await fs.open(file, 'w'), h = crypto.createHash('sha256');
    for (let i = 0; i < mib; i++) {
        const b = crypto.randomBytes(MiB);
        if (i === 0) { b.write('RIFF', 0, 'latin1'); b.write('WAVE', 8, 'latin1'); }
        h.update(b); await fh.write(b);
    }
    await fh.close();
    return h.digest('hex');
}
// Live memory, not garbage waiting for a collection: this file runs itself again with --expose-gc.
if (!global.gc) process.exit(require('node:child_process').spawnSync(process.execPath, ['--expose-gc', __filename], { stdio: 'inherit' }).status ?? 1);
(async () => {
    // The choice between node and host, from made-up numbers.
    const base = { bytes: 90 * MiB, nodeMsPerMiB: 200, hostMsPerMiB: 200 };
    assert.equal(decide({ ...base, hostQueueMs: 600000 }).where, 'host', 'a line not measured keeps the file on the host');
    const fast = decide({ ...base, up: 50 * MiB, down: 20 * MiB, hostQueueMs: 60000 });
    assert.equal(fast.where, 'node'); // 1.8 s + 4.5 s moving + 18 s work < 60 s queue + 18 s work
    assert.deepEqual([fast.numbers.move_ms, fast.numbers.node_ms, fast.numbers.host_ms], [6300, 24300, 78000]);
    assert.equal(decide({ ...base, up: 50 * MiB, down: 20 * MiB, hostQueueMs: 0 }).where, 'host', 'an idle host is not beaten by a trip');
    assert.equal(decide({ ...base, up: 1 * MiB, down: 1 * MiB, hostQueueMs: 60000 }).where, 'host', 'a slow home line');
    assert.equal(decide({ ...base, up: 50 * MiB, down: 20 * MiB, nodeMsPerMiB: 50, hostMsPerMiB: 900 }).where, 'node', 'a faster node');
    const m = createMeasure();
    m.line('w', 'up', 512 * 1024, 1); assert.equal(m.lineOf('w').up, null, 'a small transfer does not measure the line');
    m.line('w', 'up', 10 * MiB, 1000); m.line('w', 'up', 10 * MiB, 500);
    assert.equal(Math.round(m.lineOf('w').up / MiB), 13, 'kept per worker, blended');

    // A piece with a wrong checksum and a lost piece are pulled again; only they, never the whole file.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tools-pieces-test-'));
    const src = path.join(dir, 'src.wav'), sha = await bigWav(src, 18), size = 18 * MiB;
    const asked = [];
    let trick = null;
    const link = pieces.createLink({ timeoutMs: 100, send: msg => {
        asked.push(msg.piece);
        pieces.read(src, msg.piece, size).then(data => {
            const f = pieces.frame('ab'.repeat(16), msg.side, msg.file, msg.piece, data);
            if (trick?.(msg.piece, f)) return;
            link.arrive(f);
        });
    } });
    const pull = n => link.pull('ab'.repeat(16), 0, 0, n);
    const seen = new Set();
    trick = (n, f) => { if (seen.has(n)) return false; seen.add(n); if (n === 3) { f[f.length - 1] ^= 1; link.arrive(f); return true; } return n === 7; };
    await pieces.receive({ pull, size, sha256: sha, file: path.join(dir, 'got'), signal: null });
    assert.equal(await pieces.digest(path.join(dir, 'got')), sha);
    assert.deepEqual(asked.filter(n => n === 3 || n === 7), [3, 3, 7, 7], 'the broken piece and the lost piece again');
    assert.equal(asked.length, 20, 'every other piece once');
    trick = (_n, f) => { f[f.length - 1] ^= 1; link.arrive(f); return true; };
    await assert.rejects(pieces.receive({ pull, size, sha256: sha, file: path.join(dir, 'bad'), signal: null }), e => e.code === 'worker.checksum', 'a piece wrong every time ends the transfer');
    trick = null;
    await assert.rejects(pieces.receive({ pull, size, sha256: '0'.repeat(64), file: path.join(dir, 'bad'), signal: null }), e => e.code === 'worker.checksum', 'a wrong whole file');

    // Gateway: the real hub and router, and the result route the satellite streams from.
    const keys = new Map();
    const hub = createHub({ WebSocketServer: WebSocket.WebSocketServer, store: { lookup: async id => keys.has(id) ? { token_hash: keys.get(id), location: 'home', draining: false } : null } });
    const measure = createMeasure();
    let row;
    const router = createRouter({ hub, measure, dir: path.join(dir, 'results'), hostNumbers: async () => ({ msPerMiB: 300, queueMs: 120000 }),
        store: { routing: async () => ({ enabled: true, worker_order: '["home","host"]' }) }, db: { prepare: () => ({ get: async () => row, run: async () => {} }) } });
    const app = express();
    app.get('/api/internal/workers/result/:ref', (req, res) => router.serve(req.params.ref, res));
    const server = http.createServer(app);
    server.on('upgrade', (req, sock, head) => hub.upgrade(req, sock, head));
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    process.env.TOOLS_GATEWAY_INTERNAL_PORT = String(server.address().port);
    const url = `ws://127.0.0.1:${server.address().port}/api/v1/workers/connect`;

    // Node: the real connection handler and runtime; the tool copies the file, so the result is as big as the input.
    let runs = 0, onSend = null;
    const copy = { minFiles: 1, maxFiles: 1, timeoutMs: 60000, validate: () => null, run: async ({ files, outDir }) => {
        runs++; const out = path.join(outDir, 'out.wav'); await fs.copyFile(files[0].path, out);
        return { files: [{ path: out, name: 'out.wav', mime: 'audio/wav' }], data: { copied: true } };
    } };
    const nodeRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tools-pieces-node-'));
    const runtime = createRuntime({ root: nodeRoot, slots: 1, registry: { defs: new Map([['audio.process', copy]]), limits: new Map([['audio.process', 100 * MiB]]), tools: ['audio.process:convert'], close: async () => {} } });
    async function node() {
        const token = crypto.randomBytes(32).toString('base64url'), id = `wrk_${crypto.randomBytes(12).toString('hex')}`;
        keys.set(id, hash(token));
        const ws = new WebSocket(url, { headers: sign(token, id), perMessageDeflate: false });
        const send = ws.send.bind(ws);
        ws.send = (data, ...rest) => { onSend?.(String(data).slice(0, 200), ws); return send(data, ...rest); };
        serve(ws, runtime);
        await once(ws, 'open');
        ws.send(JSON.stringify({ type: 'status', ...runtime.status() }));
        await once(ws, 'message');
        return { id, ws };
    }
    let worker = await node();
    measure.line(worker.id, 'up', 100 * MiB, 2000); measure.line(worker.id, 'down', 100 * MiB, 4000); // a line already seen

    let hostRuns = 0;
    const def = { run: async () => { hostRuns++; return { files: [], data: { on: 'host' } }; } };
    const made = {};
    async function input(mib) { const file = path.join(dir, `in-${mib}.wav`); made[mib] ??= await bigWav(file, mib); return { file, sha256: made[mib] }; }
    async function job(mib, signal = new AbortController().signal) {
        const { file, sha256 } = await input(mib);
        row = { id: `job_${mib}`, type: 'audio.process', state: 'running', input_json: '{"tool":"convert"}', files_json: JSON.stringify([{ name: 'in.wav', _path: file, sha256 }]), execution_prefer: 'auto', attempts: 1 };
        const outDir = await fs.mkdtemp(path.join(dir, 'out-'));
        const receipt = {};
        const out = await executePlaced({ row, def, receipt, context: { signal, outDir }, request: (id, s) => router.route(id, s) });
        return { out, receipt, sha256 };
    }

    // 90 MiB there and back; memory stays flat on both sides (they share this process).
    await input(90);
    global.gc(); const before = process.memoryUsage();
    let peak = 0;
    const sampler = setInterval(() => { global.gc(); const u = process.memoryUsage(); peak = Math.max(peak, u.heapUsed + u.arrayBuffers - before.heapUsed - before.arrayBuffers); }, 25);
    const big = await job(90);
    clearInterval(sampler);
    assert.equal(big.receipt.worker, worker.id); assert.equal(hostRuns, 0); assert.equal(runs, 1);
    assert.equal(await pieces.digest(big.out.files[0].path), big.sha256, 'the result arrived whole');
    assert(peak < 48 * MiB, `memory grew ${Math.round(peak / MiB)} MiB for a 90 MiB file`);
    const receipt = measure.snapshot().decisions[0];
    assert.equal(receipt.where, 'node'); assert.equal(receipt.mib, 90); assert(receipt.node_ms < receipt.host_ms);
    assert(measure.lineOf(worker.id).down > 0 && measure.snapshot().node_ms_per_mib['audio.process:convert'] >= 0, 'this transfer was measured');
    assert.deepEqual(await fs.readdir(nodeRoot), [], 'the node let the result go');
    assert.deepEqual(await fs.readdir(path.join(dir, 'results')), [], 'the gateway streamed it once and let it go');

    // Cancel in the middle of the pieces: the node stops, keeps nothing, and nobody runs the job.
    runs = 0;
    const ctrl = new AbortController();
    let pulls = 0;
    onSend = data => { if (data.includes('"pull"') && ++pulls === 6) ctrl.abort(); };
    await assert.rejects(job(20, ctrl.signal));
    onSend = null;
    await tick(100);
    assert.equal(runs, 0); assert.equal(hostRuns, 0);
    assert.equal(runtime.status().free, 1); assert.deepEqual(await fs.readdir(nodeRoot), []);

    // The worker goes away in the middle: the host finishes the job.
    pulls = 0;
    onSend = (data, ws) => { if (data.includes('"pull"') && ++pulls === 6) setImmediate(() => ws.terminate()); };
    const gone = await job(20);
    onSend = null;
    assert.equal(hostRuns, 1); assert.equal(runs, 0);
    assert.deepEqual(gone.receipt.attempts.map(a => a.state), ['disconnected', 'succeeded']);
    await tick(100); assert.deepEqual(await fs.readdir(nodeRoot), []);

    // A slow line keeps the next big file on the host, and the owner's receipt says why.
    worker = await node();
    measure.line(worker.id, 'up', 10 * MiB, 60000); measure.line(worker.id, 'down', 10 * MiB, 60000);
    hostRuns = 0;
    await job(17);
    assert.equal(hostRuns, 1); assert.equal(runs, 0);
    assert.equal(measure.snapshot().decisions[0].where, 'host'); assert.equal(measure.snapshot().decisions[0].reason, 'host is faster');

    worker.ws.terminate(); hub.close(); router.close(); await runtime.close();
    await new Promise(r => server.close(r));
    await fs.rm(dir, { recursive: true, force: true }); await fs.rm(nodeRoot, { recursive: true, force: true });
    console.log(`pieces: checksums, a broken piece again, cancel, a lost worker, flat memory at 90 MiB (peak +${Math.round(peak / MiB)} MiB) and the node/host choice passed`);
})().catch(e => { console.error(e); process.exit(1); });
